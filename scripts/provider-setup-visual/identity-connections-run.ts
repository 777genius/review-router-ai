import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  access,
  lstat,
  mkdir,
  readFile,
  readlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import pg from "pg";
import { createPrismaClient } from "../../packages/platform/db/src/index.js";
import { ready, start } from "../identity-r0-e2e/src/process.ts";
import { qualifyConnectionsUi } from "./identity-connections-browser.js";
import { uiAppSlug, uiClientId } from "./identity-connections-fixture.js";
import { readStaleDisconnectFailure } from "./identity-connections-journey.js";

const execute = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const observedOutput = process.env.IDENTITY_CONNECTIONS_UI_OUTPUT;
assert.ok(observedOutput && isAbsolute(observedOutput));
const output = resolve(observedOutput);
assert.match(basename(output), /^rr-r4-ui-[a-z0-9-]{1,64}$/u);
const sourceSha = process.env.IDENTITY_CONNECTIONS_UI_SOURCE_SHA;
assert.match(sourceSha ?? "", /^[0-9a-f]{40}$/u);
const databaseName = "rr_r4_ui_" + randomBytes(12).toString("hex");

async function main(): Promise<void> {
  await mkdir(output, { mode: 0o700 });
  await mkdir(join(output, "private"), { mode: 0o700 });
  const cleanups: {
    readonly name: string;
    readonly close: () => Promise<void>;
  }[] = [];
  const cleanupFailures: string[] = [];
  const completedPhases: string[] = [];
  let stage = "source-custody";
  let failure: unknown;
  let passed: boolean;
  let qualified: Awaited<ReturnType<typeof qualifyConnectionsUi>> | undefined;
  let before: Awaited<ReturnType<typeof census>> = [];
  let after: Awaited<ReturnType<typeof census>> = [];
  try {
    assert.equal(
      (
        await execute("git", ["rev-parse", "HEAD"], { cwd: root })
      ).stdout.trim(),
      sourceSha,
    );
    await refuseDotenv();
    before = await census();
    completedPhases.push(stage);
    stage = "owned-database";
    const adminUrl = new URL(
      required("IDENTITY_CONNECTIONS_UI_POSTGRES_ADMIN_URL"),
    );
    assert.ok(["postgres:", "postgresql:"].includes(adminUrl.protocol));
    assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(adminUrl.hostname));
    assert.equal(adminUrl.pathname, "/postgres");
    assert.equal(adminUrl.search + adminUrl.hash, "");
    const admin = new pg.Pool({
      connectionString: adminUrl.href,
      max: 2,
      connectionTimeoutMillis: 5_000,
      query_timeout: 10_000,
      statement_timeout: 10_000,
      application_name: "rr-identity-ui-owner",
    });
    cleanups.push({ name: "admin-pool", close: () => admin.end() });
    const server = await admin.query<{ name: string; version: number }>(
      "SELECT current_database() AS name, current_setting('server_version_num')::int AS version",
    );
    assert.equal(server.rows[0]?.name, "postgres");
    assert.ok(server.rows[0]!.version >= 170_000);
    await admin.query('CREATE DATABASE "' + databaseName + '"');
    cleanups.push({
      name: "owned-database",
      async close() {
        await admin.query('DROP DATABASE "' + databaseName + '" WITH (FORCE)');
        const remaining = await admin.query(
          "SELECT 1 FROM pg_database WHERE datname=$1",
          [databaseName],
        );
        assert.equal(remaining.rowCount, 0);
      },
    });
    const database = new URL(adminUrl);
    database.pathname = "/" + databaseName;
    const environment = baseEnvironment();
    stage = "owning-migrations";
    const migration = await start(
      process.execPath,
      ["scripts/migrate-deploy.mjs"],
      join(root, "packages/platform/db"),
      join(output, "private/migrations.log"),
      { ...environment, DATABASE_URL: database.href },
    );
    try {
      if (
        migration.child.exitCode === null &&
        migration.child.signalCode === null
      )
        await once(migration.child, "close", {
          signal: AbortSignal.timeout(180_000),
        });
      assert.equal(migration.child.exitCode, 0);
      assert.equal(migration.child.signalCode, null);
    } finally {
      await migration.stop();
    }
    completedPhases.push(stage);
    const prisma = createPrismaClient({
      databaseUrl: database.href,
      poolMax: 4,
    });
    cleanups.push({ name: "prisma", close: () => prisma.$disconnect() });
    const sql = new pg.Pool({
      connectionString: database.href,
      max: 2,
      connectionTimeoutMillis: 5_000,
      query_timeout: 10_000,
      statement_timeout: 10_000,
      application_name: "rr-identity-ui-observer",
    });
    cleanups.push({ name: "observer-pool", close: () => sql.end() });
    assert.equal(
      (await sql.query("SELECT current_database() AS name")).rows[0].name,
      databaseName,
    );
    assert.equal(await prisma.user.count(), 0);

    const port = await freePort();
    const origin = "http://127.0.0.1:" + port;
    const authSecret = randomBytes(32).toString("base64url");
    const encryptionKey = randomBytes(32).toString("base64url");
    const networkLog = join(output, "private/network.jsonl");
    await writeFile(networkLog, "", { mode: 0o600 });
    stage = "actual-web-process";
    const app = await start(
      process.execPath,
      [
        "--max-old-space-size=2048",
        "--import",
        join(
          root,
          "scripts/provider-setup-visual/identity-connections-network.ts",
        ),
        join(root, "node_modules/next/dist/bin/next"),
        "dev",
        "--webpack",
        "--disable-source-maps",
        "-H",
        "127.0.0.1",
        "-p",
        String(port),
      ],
      join(root, "apps/web"),
      join(output, "private/next.log"),
      {
        ...environment,
        NODE_ENV: "development",
        NODE_OPTIONS: "--max-old-space-size=2048",
        CI: "1",
        NEXT_TELEMETRY_DISABLED: "1",
        RAYON_NUM_THREADS: "1",
        DATABASE_URL: database.href,
        AUTH_SECRET: authSecret,
        NEXTAUTH_SECRET: authSecret,
        AUTH_TRUST_HOST: "true",
        NEXTAUTH_URL: origin,
        REVIEW_ROUTER_WEB_URL: origin,
        REVIEW_ROUTER_PUBLIC_WEB_URL: origin,
        REVIEW_ROUTER_ENABLE_DASHBOARD_MUTATIONS: "1",
        REVIEW_ROUTER_DATABASE_RECOVERY_WITNESS:
          randomBytes(32).toString("base64url"),
        REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: encryptionKey,
        GITHUB_APP_SLUG: uiAppSlug,
        GITHUB_APP_CLIENT_ID: uiClientId,
        GITHUB_APP_CLIENT_SECRET: randomBytes(32).toString("base64url"),
        IDENTITY_CONNECTIONS_UI_NETWORK_LOG: networkLog,
      },
      "next",
    );
    cleanups.push({ name: "next-process-group", close: () => app.stop() });
    await ready(origin + "/api/health", app, undefined, 180_000);
    // Compile the POST-only route before any browser can have a pending form.
    // Next's automatic OPTIONS response does not invoke the mutation handler.
    const readiness = await fetch(
      origin + "/api/connections/github/disconnect",
      {
        method: "OPTIONS",
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      },
    );
    try {
      assert.equal(readiness.status, 204);
      assert.equal(readiness.headers.get("allow"), "OPTIONS, POST");
      assert.equal(await readiness.text(), "");
    } finally {
      if (!readiness.bodyUsed) await readiness.body?.cancel();
    }
    completedPhases.push(stage);
    stage = "actual-browser-matrix";
    qualified = await qualifyConnectionsUi({
      root,
      origin,
      output,
      prisma,
      sql,
      authSecret,
      encryptionKey,
      ...(process.env.IDENTITY_CONNECTIONS_UI_CHROMIUM
        ? { executablePath: process.env.IDENTITY_CONNECTIONS_UI_CHROMIUM }
        : {}),
    });
    completedPhases.push(stage);
    stage = "server-network-observation";
    const records = (await readFile(networkLog, "utf8"))
      .split("\n")
      .filter(Boolean);
    for (const line of records) {
      const value: unknown = JSON.parse(line);
      assert.ok(
        value !== null &&
          typeof value === "object" &&
          "kind" in value &&
          value.kind === "next-development-probe",
      );
    }
    completedPhases.push(stage);
  } catch (error) {
    failure = error;
  } finally {
    for (const cleanup of cleanups.reverse()) {
      try {
        await cleanup.close();
      } catch {
        cleanupFailures.push(cleanup.name);
      }
    }
    try {
      after = await census();
      const ownNextOutput = "apps/web/next-env.d.ts";
      assert.deepEqual(
        after.filter((file) => file.path !== ownNextOutput),
        before.filter((file) => file.path !== ownNextOutput),
      );
      await writeFile(
        join(output, "next-env.d.ts"),
        await readFile(join(root, ownNextOutput)),
        { mode: 0o600 },
      );
    } catch (error) {
      if (failure === undefined) {
        failure = error;
        stage = "source-after-cleanup";
      }
    }
    passed =
      failure === undefined &&
      cleanupFailures.length === 0 &&
      qualified !== undefined;
    await writeFile(
      join(output, "source-before.json"),
      JSON.stringify(before, null, 2) + "\n",
      { mode: 0o600 },
    );
    await writeFile(
      join(output, "source-after.json"),
      JSON.stringify(after, null, 2) + "\n",
      { mode: 0o600 },
    );
    await writeFile(
      join(output, "manifest.json"),
      JSON.stringify(
        {
          schema: "reviewrouter-identity-connections-ui/v1",
          sourceSha,
          automatedInteractionPassed: passed,
          visualInspection: "pending-review-of-actual-screenshots",
          synthetic: [
            "NextAuth JWT session",
            "initial SCM grant",
            "GitHub decline page",
            "first signout HTTP 503",
            "source-pinned home poster fulfilled with local SVG",
          ],
          real: [
            "unchanged apps/web",
            "PostgreSQL migrations and consent transactions",
            "Chromium",
            "NextAuth CSRF and successful signout",
          ],
          externalGitHubQualified: false,
          externalGitLabQualified: false,
          centralLoginCompatibilityQualified: false,
          nativeProviderQualified: false,
          deploymentQualified: false,
          observed: qualified ?? null,
          completedPhases,
          owningFullMigration: completedPhases.includes("owning-migrations")
            ? "passed"
            : "not-completed",
          cleanupFailures,
          failure: failure === undefined ? null : safeFailure(stage, failure),
          sourceCustody: {
            beforeCount: before.length,
            afterCount: after.length,
            declaredNativeOutput: "apps/web/next-env.d.ts",
            beforeSha256: sha(JSON.stringify(before)),
            afterSha256: sha(JSON.stringify(after)),
          },
        },
        null,
        2,
      ) + "\n",
      { mode: 0o600 },
    );
  }
  if (!passed) throw new Error("identity_connections_ui_qualification_failed");
}

function required(name: string): string {
  const value = process.env[name];
  assert.ok(value);
  return value;
}

function baseEnvironment(): NodeJS.ProcessEnv {
  return {
    PATH: [
      dirname(process.execPath),
      join(root, "node_modules/.bin"),
      process.env.PATH ?? "",
    ].join(":"),
    HOME: process.env.HOME,
    LANG: process.env.LANG ?? "C.UTF-8",
    TMPDIR: process.env.TMPDIR,
    NODE_ENV: "test",
  };
}

async function refuseDotenv(): Promise<void> {
  for (const directory of [root, join(root, "apps/web")])
    for (const name of [
      ".env",
      ".env.local",
      ".env.development",
      ".env.development.local",
    ])
      assert.equal(
        await access(join(directory, name)).then(
          () => true,
          () => false,
        ),
        false,
        "The UI fixture refuses local environment files",
      );
}

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close((error) => {
        if (error) reject(error);
        else if (address && typeof address === "object")
          resolvePort(address.port);
        else reject(new Error("identity_connections_ui_port_unavailable"));
      });
    });
  });
}

async function census(): Promise<
  { path: string; kind: string; mode: number; sha256: string }[]
> {
  const paths = (
    await execute(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
      { cwd: root, maxBuffer: 8_388_608 },
    )
  ).stdout
    .split("\0")
    .filter(Boolean)
    .sort();
  assert.equal(new Set(paths).size, paths.length);
  assert.ok(paths.length > 5000 && paths.length < 7000);
  const result = [];
  for (const path of paths) {
    assert.ok(!isAbsolute(path) && !path.split("/").includes(".."));
    const full = join(root, path);
    const info = await lstat(full);
    assert.ok(info.isFile() || info.isSymbolicLink());
    result.push({
      path,
      kind: info.isSymbolicLink() ? "symlink" : "file",
      mode: info.mode & 0o777,
      sha256: sha(
        info.isSymbolicLink() ? await readlink(full) : await readFile(full),
      ),
    });
  }
  return result;
}

function sha(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function safeFailure(stage: string, error: unknown) {
  const knownClasses = new Set([
    "Error",
    "AssertionError",
    "TypeError",
    "TimeoutError",
    "AbortError",
  ]);
  const errorClass =
    error instanceof Error && knownClasses.has(error.name)
      ? error.name
      : "UnknownError";
  const stack = error instanceof Error ? (error.stack ?? "") : "";
  const allowed = new Set([
    "identity-connections-run.ts",
    "identity-connections-browser.ts",
    "identity-connections-fixture.ts",
    "identity-connections-journey.ts",
    "identity-connections-network.ts",
  ]);
  const frames: { file: string; line: number; column: number }[] = [];
  const seen = new Set<string>();
  for (const frame of stack.slice(0, 16_384).split("\n").slice(0, 32)) {
    if (!/^\s+at\s/u.test(frame)) continue;
    const location = /\/([^/():\s]+):([0-9]{1,7}):([0-9]{1,7})\)?$/u.exec(
      frame,
    );
    if (!location || !allowed.has(location[1]!)) continue;
    const line = Number(location[2]);
    const column = Number(location[3]);
    if (line < 1 || column < 1) continue;
    const key = location[1] + ":" + line + ":" + column;
    if (seen.has(key)) continue;
    seen.add(key);
    frames.push({ file: location[1]!, line, column });
    if (frames.length === 4) break;
  }
  const first = frames[0];
  const staleDisconnect = readStaleDisconnectFailure(error);
  const observation = staleDisconnect ? { staleDisconnect } : {};
  return first
    ? { stage, errorClass, ...first, frames, ...observation }
    : { stage, errorClass, ...observation };
}

void main().catch(() => {
  process.stderr.write("identity_connections_ui_qualification_failed\n");
  process.exitCode = 1;
});
