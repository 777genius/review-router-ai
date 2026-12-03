#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { runProviderScopeConcurrencyOperation } from "../manage-review-provider-scope-concurrency.mjs";
import {
  disposableBefore87HandoffSql,
  disposableFreshDatabasePreflightSql,
  disposableFullChainVerificationSql,
  disposableProvider79HandoffSql,
  disposableProvider79VerificationSql,
  disposableReleaseMigrationRoleSql,
  disposableReleasePairPreflightSql,
  writeDisposableMigrationCatalog,
} from "../self-hosted-e2e/disposable-release-role-fixture.mjs";

// A new local test cluster is required. Never retrofit the baseline-closed
// migration, modify its guard, or erase an existing database to make it pass.
const root = fileURLToPath(new URL("../../", import.meta.url));
const databaseUrl = new URL(process.env.REVIEW_ROUTER_TEST_DATABASE_URL ?? "");
const database = databaseUrl.pathname.slice(1);
if (
  !["postgres:", "postgresql:"].includes(databaseUrl.protocol) ||
  !["127.0.0.1", "localhost", "[::1]"].includes(databaseUrl.hostname) ||
  !/^review_router_relay_(?:ci_)?test$/u.test(database) ||
  databaseUrl.search ||
  databaseUrl.hash ||
  (process.env.DATABASE_URL &&
    new URL(process.env.DATABASE_URL).href !== databaseUrl.href)
)
  throw new Error("relay_setup_requires_the_local_disposable_test_database");

const adminUrl = new URL(databaseUrl);
adminUrl.pathname = "/postgres";
const bootstrapUrl = new URL(databaseUrl);
bootstrapUrl.pathname = `/${database}_roles`;
const reportDirectory = join(root, "tmp/review-relay-scalability");
mkdirSync(reportDirectory, { recursive: true });
const catalogs = [];
async function query(url, sql) {
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  try {
    return await client.query(sql);
  } finally {
    await client.end();
  }
}
function migrate(url, config) {
  const env = { ...process.env, DATABASE_URL: url.href };
  delete env.REVIEW_ROUTER_DATABASE_URL_FILE;
  const args = config
    ? [
        "--dir",
        "packages/platform/db",
        "exec",
        "prisma",
        "migrate",
        "deploy",
        "--config",
        config,
      ]
    : ["--dir", "packages/platform/db", "db:migrate:deploy"];
  const result = spawnSync("pnpm", args, { cwd: root, env, stdio: "inherit" });
  if (result.error || result.status !== 0)
    throw new Error("relay_disposable_database_migration_failed");
}

try {
  const fresh = await query(
    databaseUrl,
    `SELECT
    current_user = session_user AND EXISTS (
      SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper
    ) AS admin,
    current_setting('server_version_num')::integer AS version,
    NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n
      ON n.oid=c.relnamespace WHERE n.nspname='public') AS empty,
    NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN
      ('reviewrouter_release_schema_owner','reviewrouter_release_migration')) AS no_release_pair`,
  );
  const state = fresh.rows[0];
  if (
    !state?.admin ||
    !state.empty ||
    !state.no_release_pair ||
    state.version < 170000 ||
    state.version >= 180000
  )
    throw new Error("relay_setup_requires_a_fresh_disposable_pg17_cluster");

  // Reuse the established CI construction: one baseline database creates the
  // canonical cluster roles; the load database sees the complete release pair
  // before its first stock migration.
  await query(adminUrl, `CREATE DATABASE "${database}_roles"`);
  migrate(bootstrapUrl);
  const releasePassword = randomBytes(32).toString("hex");
  await query(adminUrl, disposableReleaseMigrationRoleSql(releasePassword));
  await query(databaseUrl, disposableFreshDatabasePreflightSql);
  await query(databaseUrl, disposableReleasePairPreflightSql);

  const through79 = writeDisposableMigrationCatalog(
    "through79",
    reportDirectory,
  );
  catalogs.push(dirname(through79));
  migrate(databaseUrl, through79);
  await query(databaseUrl, disposableProvider79HandoffSql);
  await query(databaseUrl, disposableProvider79VerificationSql);
  // Finish the provider relation handoff with least authority before the
  // existing before87 guard hands off the schema itself.
  await query(
    databaseUrl,
    "REVOKE CREATE ON SCHEMA public FROM reviewrouter_release_schema_owner",
  );
  const before87 = writeDisposableMigrationCatalog("before87", reportDirectory);
  catalogs.push(dirname(before87));
  migrate(databaseUrl, before87);
  await query(databaseUrl, disposableBefore87HandoffSql);
  migrate(databaseUrl);
  await query(databaseUrl, disposableFullChainVerificationSql);

  // This new database has never served a request, so there are no old replicas
  // to drain. Use the same restricted LOGIN and operator routine as rollout.
  const releaseUrl = new URL(databaseUrl);
  releaseUrl.username = "reviewrouter_release_migration";
  releaseUrl.password = releasePassword;
  const { status } = await runProviderScopeConcurrencyOperation({
    operation: "activate",
    databaseUrl: releaseUrl.href,
  });
  if (status.activated !== true || status.legacyProviderVoteIndex !== null)
    throw new Error("relay_setup_scoped_concurrency_not_activated");
  await query(databaseUrl, disposableFullChainVerificationSql);
  const ledger = await query(
    databaseUrl,
    "SELECT count(*)::integer AS migrations FROM public._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL",
  );
  writeFileSync(
    join(reportDirectory, "database-setup.json"),
    JSON.stringify(
      {
        schemaVersion: "reviewrouter.relay-scalability-database.v1",
        postgresVersionNum: state.version,
        migrations: ledger.rows[0].migrations,
        scopedProviderConcurrency: status,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    "Disposable PG17 schema ready with restricted scoped-concurrency activation.",
  );
} finally {
  for (const catalog of catalogs)
    rmSync(catalog, { recursive: true, force: true });
}
