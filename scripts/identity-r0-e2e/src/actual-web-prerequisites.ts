import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { lstat, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { Pool } from "pg";
import {
  disposableBefore87HandoffSql,
  disposableFreshDatabasePreflightSql,
  disposableFullChainVerificationSql,
  disposableReleaseMigrationRoleSql,
  disposableReleasePairPreflightSql,
  writeDisposableMigrationCatalog,
} from "../../self-hosted-e2e/disposable-release-role-fixture.mjs";
import { identitySource, required } from "./config.ts";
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
    "11.28.12",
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

interface ActualWebReleaseRoleReceipt {
  readonly sourceCommit: string;
  readonly roleOid: string;
  readonly schemaOwnerOid: string;
}

export async function readActualWebReleaseRoleReceipt(
  path: string,
  sourceCommit: string,
): Promise<ActualWebReleaseRoleReceipt> {
  assert.equal(resolve(path), path);
  assert.equal(await realpath(path), path);
  const metadata = await lstat(path);
  assert.ok(metadata.isFile() && metadata.size > 0 && metadata.size <= 1_024);
  assert.equal(metadata.mode & 0o777, 0o600);
  const value: unknown = JSON.parse(await readFile(path, "utf8"));
  assert.ok(value !== null && typeof value === "object");
  assert.deepEqual(Object.keys(value).sort(), [
    "roleOid",
    "schemaOwnerOid",
    "sourceCommit",
  ]);
  assert.ok(
    "sourceCommit" in value &&
      value.sourceCommit === sourceCommit &&
      "roleOid" in value &&
      typeof value.roleOid === "string" &&
      "schemaOwnerOid" in value &&
      typeof value.schemaOwnerOid === "string",
  );
  assert.match(value.roleOid, /^[1-9][0-9]*$/u);
  assert.match(value.schemaOwnerOid, /^[1-9][0-9]*$/u);
  return {
    sourceCommit,
    roleOid: value.roleOid,
    schemaOwnerOid: value.schemaOwnerOid,
  };
}

async function prepareActualWebReleaseRole(input: {
  readonly reviewed: ReviewedWebSource;
  readonly database: Pool;
  readonly reuseReleaseRole: boolean;
}): Promise<ActualWebReleaseRoleReceipt> {
  await input.database.query(disposableFreshDatabasePreflightSql);
  // This module also belongs to the pre-install CI bootstrap. Load pg only
  // when the real environment is already installed and ready for migration.
  const { Client } = await import("pg");
  const admin = new Client({
    connectionString: required("AUTH_TEST_POSTGRES_ADMIN_URL"),
    application_name: "actual-web-release-role-owner",
    connectionTimeoutMillis: 2_000,
    query_timeout: 5_000,
  });
  const path = required("RR_R0_RELEASE_ROLE_RECEIPT");
  const sourceCommit = input.reviewed.manifest.commit;
  let receipt: ActualWebReleaseRoleReceipt | undefined;
  let primary: { error: unknown } | undefined;
  try {
    await admin.connect();
    if (input.reuseReleaseRole) {
      receipt = await readActualWebReleaseRoleReceipt(path, sourceCommit);
    } else {
      await admin.query("BEGIN");
      await admin.query(
        disposableReleaseMigrationRoleSql(
          randomBytes(36).toString("base64url"),
        ),
      );
    }
    const roles = await admin.query<{
      roleOid: string;
      schemaOwnerOid: string;
    }>(
      'SELECT migration.oid::text AS "roleOid", ' +
        'owner.oid::text AS "schemaOwnerOid" ' +
        "FROM pg_roles migration CROSS JOIN pg_roles owner " +
        "WHERE migration.rolname='reviewrouter_release_migration' " +
        "AND owner.rolname='reviewrouter_release_schema_owner'",
    );
    assert.equal(roles.rowCount, 1);
    const role = roles.rows[0];
    assert.ok(role !== undefined);
    const observed = { sourceCommit, ...role };
    if (input.reuseReleaseRole) {
      assert.deepEqual(observed, receipt);
    } else {
      // Persist the exact OIDs before committing role creation. A failed
      // write rolls the role back; an uncertain commit retains its receipt.
      await writeFile(path, JSON.stringify(observed) + "\n", {
        flag: "wx",
        mode: 0o600,
      });
      await admin.query("COMMIT");
      receipt = await readActualWebReleaseRoleReceipt(path, sourceCommit);
    }
    await input.database.query(disposableReleasePairPreflightSql);
  } catch (error) {
    primary = { error };
    if (!input.reuseReleaseRole)
      await Promise.allSettled([admin.query("ROLLBACK")]);
  } finally {
    const closed = await Promise.allSettled([admin.end()]);
    const result = closed[0];
    if (primary === undefined && result?.status === "rejected")
      primary = { error: result.reason };
  }
  if (primary !== undefined) throw primary.error;
  assert.ok(receipt !== undefined);
  return receipt;
}

export async function migrateActualWeb(input: {
  readonly reviewed: ReviewedWebSource;
  readonly database: Pool;
  readonly reuseReleaseRole: boolean;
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
  const releaseRole = await prepareActualWebReleaseRole(input);
  const catalog = writeDisposableMigrationCatalog("before87");
  let primary: { error: unknown } | undefined;
  try {
    await command(
      "prisma",
      ["migrate", "deploy", "--config", catalog],
      join(input.reviewed.root, "packages/platform/db"),
      input.log + ".before87",
      input.environment,
      180_000,
      input.signal,
    );
    await input.database.query(disposableBefore87HandoffSql);
    await command(
      process.execPath,
      ["scripts/migrate-deploy.mjs"],
      join(input.reviewed.root, "packages/platform/db"),
      input.log,
      input.environment,
      180_000,
      input.signal,
    );
    await input.database.query(disposableFullChainVerificationSql);
  } catch (error) {
    primary = { error };
  } finally {
    const removed = await Promise.allSettled([
      rm(dirname(catalog), { recursive: true, force: true }),
    ]);
    const result = removed[0];
    if (primary === undefined && result?.status === "rejected")
      primary = { error: result.reason };
  }
  if (primary !== undefined) throw primary.error;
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
    releaseRole,
  };
}
