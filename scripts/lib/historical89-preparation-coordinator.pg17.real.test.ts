import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createPrismaClient } from "../../packages/platform/db/src/index";
import { createMigratedTestDatabase } from "../../packages/platform/db/src/postgres-test-fixture";
import {
  captureHistorical89RetainedBackup,
  createHistorical89Journal,
  verifyHistorical89RetainedBackup,
} from "./historical89-preparation-coordinator.mjs";

const adminUrl = process.env.RELIABILITY_TEST_POSTGRES_ADMIN_URL;
const requiredInCi =
  process.env.CI === "true" || process.env.GITHUB_ACTIONS === "true";

function commandOutput(command: string, args: readonly string[]): string {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 10_000,
    maxBuffer: 64 * 1024,
  });
  if (result.error || result.status !== 0) {
    throw new Error("historical89_archive_test_command_failed:" + command, {
      cause: result.error,
    });
  }
  return result.stdout;
}

function argumentAfter(
  args: readonly string[] | undefined,
  flag: string,
): string {
  const index = args?.indexOf(flag) ?? -1;
  const value = index < 0 ? undefined : args?.[index + 1];
  if (!value) throw new Error("historical89_archive_test_argument_missing");
  return value;
}

describe.skipIf(!adminUrl && !requiredInCi)(
  "historical89 canonical retained archive on disposable PG17",
  () => {
    it("captures and verifies a real encrypted custom archive with canonical UTC child options", async () => {
      if (!adminUrl)
        throw new Error("historical89_archive_test_database_required");
      const errors: unknown[] = [];
      let fixture:
        | Awaited<ReturnType<typeof createMigratedTestDatabase>>
        | undefined;
      let connection: ReturnType<typeof createPrismaClient> | undefined;
      let root: string | undefined;
      let gpgHome: string | undefined;
      let gpgconfReady = false;
      try {
        fixture = await createMigratedTestDatabase(adminUrl);
        connection = createPrismaClient({
          databaseUrl: fixture.databaseUrl,
          poolMax: 1,
        });
        const versions = await connection.$queryRawUnsafe<
          readonly { version: number }[]
        >("SELECT current_setting('server_version_num')::integer AS version");
        expect(
          versions.map(({ version }) => Math.floor(version / 10_000)),
        ).toEqual([17]);
        await connection.$executeRawUnsafe(
          "CREATE TABLE public.rr_historical89_archive_probe (id integer PRIMARY KEY, captured_at timestamp with time zone NOT NULL)",
        );
        await connection.$executeRawUnsafe(
          "INSERT INTO public.rr_historical89_archive_probe VALUES (1, TIMESTAMPTZ '2026-11-29 06:15:00+03')",
        );
        await connection.$disconnect();
        connection = undefined;

        root = mkdtempSync(join(tmpdir(), "rr-h89-pg17-"));
        const retained = join(root, "retained");
        const scratch = join(root, "scratch");
        const credentials = join(root, "credentials");
        gpgHome = join(root, "gnupg");
        for (const directory of [retained, scratch, credentials, gpgHome])
          mkdirSync(directory, { mode: 0o700 });
        vi.stubEnv("RUNNER_TEMP", scratch);
        vi.stubEnv("TMPDIR", credentials);
        vi.stubEnv("GNUPGHOME", gpgHome);
        vi.stubEnv("PGTZ", "Pacific/Honolulu");
        vi.stubEnv("PGOPTIONS", "-c timezone=America/New_York");

        for (const client of ["psql", "pg_dump", "pg_restore"]) {
          expect(commandOutput(client, ["--version"])).toMatch(
            /\(PostgreSQL\) 17(?:\.| )/u,
          );
        }
        expect(commandOutput("gpg", ["--version"])).toMatch(/^gpg \(GnuPG\) /u);
        expect(commandOutput("gpgconf", ["--version"])).toMatch(
          /^gpgconf \(GnuPG\) /u,
        );
        gpgconfReady = true;

        const journal = createHistorical89Journal(join(retained, "journal"));
        const operationId = randomUUID();
        const retentionKey = randomBytes(32).toString("hex");
        journal.put("identity", { operationId });
        // This spy calls the real implementation with unchanged arguments and
        // options; no dump, encryption result or archive listing is synthesized.
        const execute = vi.fn(spawnSync);
        const metadata = await captureHistorical89RetainedBackup({
          databaseUrl: fixture.databaseUrl,
          journal,
          operationId,
          retentionKey,
          execute,
        });

        expect(execute.mock.calls.map(([command]) => command)).toEqual([
          "pg_dump",
          "gpg",
          "gpg",
          "pg_restore",
        ]);
        expect(execute.mock.results.map(({ type }) => type)).toEqual([
          "return",
          "return",
          "return",
          "return",
        ]);
        const results = execute.mock.results.map((result) => {
          if (result.type !== "return")
            throw new Error("historical89_archive_test_command_did_not_return");
          return result.value;
        });
        expect(results.map(({ status }) => status)).toEqual([0, 0, 0, 0]);
        expect(results.map(({ error }) => error !== undefined)).toEqual([
          false,
          false,
          false,
          false,
        ]);
        const [dump, encrypt, decrypt, list] = execute.mock.calls;
        if (!dump || !encrypt || !decrypt || !list)
          throw new Error("historical89_archive_test_command_chain_missing");
        expect(dump[2]?.env?.PGTZ).toBe("UTC");
        expect(dump[2]?.env?.PGOPTIONS).toBeUndefined();
        expect(dump[1]).toContain("--format=custom");
        expect(dump[1]).toContain("--no-password");
        expect(dump[1]?.some((arg) => /^postgres(?:ql)?:\/\//u.test(arg))).toBe(
          false,
        );
        expect(
          [dump, encrypt, decrypt, list].map((call) => call[2]?.timeout),
        ).toEqual([600_000, 600_000, 600_000, 120_000]);
        expect(encrypt[1]).toContain("--symmetric");
        expect(decrypt[1]?.at(-1)).toBe("/proc/self/fd/3");
        expect(list[1]).toEqual(["--list"]);
        const listing = String(results[3]?.stdout ?? "");
        expect(listing).toContain(
          " TABLE public rr_historical89_archive_probe ",
        );
        expect(listing).toContain(
          " TABLE DATA public rr_historical89_archive_probe ",
        );

        const ciphertext = join(
          retained,
          "historical89-" + operationId + ".dump.gpg",
        );
        const bytes = readFileSync(ciphertext);
        expect(bytes.length).toBeGreaterThan(0);
        expect(metadata).toEqual({
          format: "postgresql-custom-gpg",
          bytes: bytes.length,
          sha256: "sha256:" + createHash("sha256").update(bytes).digest("hex"),
          capturedAt: statSync(ciphertext).mtime.toISOString(),
        });
        expect(journal.get("recovery")).toEqual(metadata);
        expect(
          await verifyHistorical89RetainedBackup(journal, metadata),
        ).toEqual(metadata);

        const passfile = dump[2]?.env?.PGPASSFILE;
        const plain = encrypt[1]?.at(-1);
        if (typeof passfile !== "string" || !plain)
          throw new Error("historical89_archive_test_temporary_path_missing");
        const pending = argumentAfter(encrypt[1], "--output");
        const verified = argumentAfter(decrypt[1], "--output");
        expect(dirname(dirname(passfile))).toBe(credentials);
        expect(dirname(dirname(plain))).toBe(scratch);
        expect(dirname(verified)).toBe(dirname(plain));
        expect(dirname(pending)).toBe(retained);
        expect(basename(plain)).toBe("database.dump");
        expect(basename(verified)).toBe("verified.dump");
        for (const path of [
          passfile,
          dirname(passfile),
          plain,
          verified,
          dirname(plain),
          pending,
        ])
          expect(existsSync(path)).toBe(false);
        expect(readdirSync(credentials)).toEqual([]);
        expect(readdirSync(scratch)).toEqual([]);
        expect(readdirSync(retained).sort()).toEqual(
          [basename(ciphertext), "journal"].sort(),
        );
        expect(journal.keys("")).toEqual(["identity", "recovery"]);
      } catch (error) {
        errors.push(error);
      } finally {
        try {
          vi.unstubAllEnvs();
        } catch (error) {
          errors.push(error);
        }
        if (gpgconfReady && gpgHome) {
          try {
            commandOutput("gpgconf", [
              "--homedir",
              gpgHome,
              "--kill",
              "gpg-agent",
            ]);
          } catch (error) {
            errors.push(error);
          }
        }
        if (connection) {
          try {
            await connection.$disconnect();
          } catch (error) {
            errors.push(error);
          }
        }
        if (fixture) {
          try {
            await fixture.cleanup();
          } catch (error) {
            errors.push(error);
          }
        }
        if (root) {
          try {
            rmSync(root, { recursive: true, force: true });
            expect(existsSync(root)).toBe(false);
          } catch (error) {
            errors.push(error);
          }
        }
      }
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1)
        throw new AggregateError(
          errors,
          "historical89_archive_test_and_cleanup_failed",
          { cause: errors[0] },
        );
    }, 120_000);
  },
);
