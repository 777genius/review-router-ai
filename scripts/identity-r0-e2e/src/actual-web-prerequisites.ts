import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Pool } from "pg";
import { identitySource } from "./config.ts";
import { command } from "./process.ts";
import type { ReviewedWebSource } from "./actual-web-source.ts";

export function processEnvironment(root: string): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "test",
    PATH: [join(root, "node_modules/.bin"), process.env.PATH ?? ""].join(":"),
    HOME: process.env.HOME,
    LANG: process.env.LANG ?? "C.UTF-8",
    TMPDIR: process.env.TMPDIR,
    CI: "true",
    NEXT_TELEMETRY_DISABLED: "1",
  };
}

async function packageVersion(
  root: string,
  name: string,
  expected: string,
): Promise<void> {
  const value: unknown = JSON.parse(
    await readFile(join(root, "node_modules", name, "package.json"), "utf8"),
  );
  assert.ok(value !== null && typeof value === "object" && "version" in value);
  assert.equal(value.version, expected);
}

export async function verifyActualWebPrerequisites(input: {
  readonly root: string;
  readonly fixture: string;
  readonly producer: string;
  readonly keycloak: string;
  readonly javaHome: string;
  readonly logs: string;
  readonly signal: AbortSignal;
}) {
  // The real Web and worker owners load dotenv files. Refuse every owning
  // location, including the worker's root-cwd ../../ paths, before startup.
  for (const directory of [
    input.root,
    join(input.root, "apps/web"),
    join(input.root, "apps/worker"),
    resolve(input.root, "../.."),
  ]) {
    for (const name of [
      ".env",
      ".env.local",
      ".env.test",
      ".env.test.local",
      ".env.development",
      ".env.development.local",
      ".env.production",
      ".env.production.local",
    ]) {
      const absent = await lstat(join(directory, name)).then(
        () => false,
        (error: unknown) => {
          assert.ok(
            error !== null &&
              typeof error === "object" &&
              "code" in error &&
              error.code === "ENOENT",
          );
          return true;
        },
      );
      assert.equal(absent, true, "actual_web_refuses_dotenv");
    }
  }
  assert.equal(process.platform, "linux");
  assert.equal(process.version, "v26.11.1");
  const environment = processEnvironment(input.root);
  assert.equal(
    (
      await command(
        "pnpm",
        ["--version"],
        input.root,
        join(input.logs, "pnpm-version.log"),
        environment,
        10_000,
        input.signal,
      )
    ).trim(),
    "11.28.7",
  );
  assert.equal(
    (
      await command(
        "git",
        ["rev-parse", "HEAD"],
        input.producer,
        join(input.logs, "producer-head.log"),
        environment,
        10_000,
        input.signal,
      )
    ).trim(),
    identitySource,
  );
  assert.equal(
    (
      await command(
        "git",
        ["status", "--porcelain", "--untracked-files=no"],
        input.producer,
        join(input.logs, "producer-status.log"),
        environment,
        10_000,
        input.signal,
      )
    ).trim(),
    "",
  );
  for (const [root, name, version] of [
    [input.root, "next", "16.4.6"],
    [join(input.root, "apps/web"), "next-auth", "4.24.15"],
    [input.fixture, "typescript", "7.0.2"],
    [input.fixture, "playwright-core", "1.64.1"],
    [input.fixture, "@nats-io/transport-node", "3.5.0"],
    [input.fixture, "@nats-io/jetstream", "3.5.0"],
  ] as const)
    await packageVersion(root, name, version);
  const output = join(input.root, "tmp/identity-r0");
  const provenance: unknown = JSON.parse(
    await readFile(join(output, "contracts-provenance.json"), "utf8"),
  );
  assert.ok(
    provenance !== null &&
      typeof provenance === "object" &&
      "identityCommit" in provenance &&
      "sha256" in provenance,
  );
  assert.equal(provenance.identityCommit, identitySource);
  assert.equal(
    provenance.sha256,
    createHash("sha256")
      .update(await readFile(join(output, "identity-contracts.tgz")))
      .digest("hex"),
  );
  for (const path of [
    "index.js",
    "features/protocol/contracts/consumer-status.js",
    "features/protocol/contracts/gen/identity/v1/identity_pb.js",
  ])
    assert.deepEqual(
      await readFile(
        join(
          input.fixture,
          "node_modules/@agent-teams/identity-contracts/dist",
          path,
        ),
      ),
      await readFile(join(input.producer, "packages/contracts/dist", path)),
    );
  const runtime: unknown = JSON.parse(
    await readFile(
      join(input.producer, "deploy/keycloak/runtime.json"),
      "utf8",
    ),
  );
  assert.ok(
    runtime !== null &&
      typeof runtime === "object" &&
      "java" in runtime &&
      "keycloak" in runtime &&
      "postgresql" in runtime,
  );
  const java = runtime.java;
  const keycloak = runtime.keycloak;
  const postgresql = runtime.postgresql;
  assert.ok(java !== null && typeof java === "object" && "version" in java);
  assert.ok(
    keycloak !== null && typeof keycloak === "object" && "version" in keycloak,
  );
  assert.ok(
    postgresql !== null &&
      typeof postgresql === "object" &&
      "versionNumber" in postgresql,
  );
  assert.ok(
    (
      await command(
        join(input.javaHome, "bin/java"),
        ["-version"],
        input.producer,
        join(input.logs, "java-version.log"),
        environment,
        10_000,
        input.signal,
      )
    ).includes('version "' + String(java.version) + '"'),
  );
  assert.ok(
    (
      await command(
        join(input.keycloak, "bin/kc.sh"),
        ["--version"],
        input.producer,
        join(input.logs, "keycloak-version.log"),
        { ...environment, JAVA_HOME: input.javaHome },
        30_000,
        input.signal,
      )
    ).includes("Keycloak " + String(keycloak.version)),
  );
  assert.match(String(postgresql.versionNumber), /^[1-9][0-9]{5}$/u);
  return { authorityPostgresVersion: String(postgresql.versionNumber) };
}

export async function migrateActualWeb(input: {
  readonly reviewed: ReviewedWebSource;
  readonly database: Pool;
  readonly environment: NodeJS.ProcessEnv;
  readonly log: string;
  readonly signal: AbortSignal;
}) {
  const migrations = input.reviewed.manifest.files.filter((file) =>
    /^packages\/platform\/db\/prisma\/migrations\/[0-9]{6}_[a-z0-9_]+\/migration\.sql$/u.test(
      file.path,
    ),
  );
  assert.ok(migrations.length >= 179);
  await command(
    process.execPath,
    ["scripts/migrate-deploy.mjs"],
    join(input.reviewed.root, "packages/platform/db"),
    input.log,
    input.environment,
    180_000,
    input.signal,
  );
  const rows = await input.database.query<{
    migration_name: string;
    checksum: string;
    finished: boolean;
    rolled_back: boolean;
  }>(
    "SELECT migration_name,checksum,finished_at IS NOT NULL AS finished," +
      'rolled_back_at IS NOT NULL AS rolled_back FROM "_prisma_migrations" ORDER BY migration_name',
  );
  assert.deepEqual(
    rows.rows,
    migrations
      .map((file) => ({
        migration_name: file.path.split("/").at(-2),
        checksum: file.sha256,
        finished: true,
        rolled_back: false,
      }))
      .sort((a, b) =>
        String(a.migration_name).localeCompare(String(b.migration_name)),
      ),
  );
  return {
    passed: true,
    count: migrations.length,
    names: rows.rows.map((row) => row.migration_name),
  };
}
