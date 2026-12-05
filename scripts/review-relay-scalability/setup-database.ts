#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { requireRelayDatabaseUrl } from "./database-safety.ts";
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
const databaseUrl = requireRelayDatabaseUrl(
  process.env.REVIEW_ROUTER_TEST_DATABASE_URL ?? "",
);
const database = databaseUrl.pathname.slice(1);

const adminUrl = new URL(databaseUrl);
adminUrl.pathname = "/postgres";
const bootstrapUrl = new URL(databaseUrl);
bootstrapUrl.pathname = `/${database}_roles`;
const reportDirectory = join(root, "tmp/review-relay-scalability");
mkdirSync(reportDirectory, { recursive: true });
type FreshDatabaseState = {
  admin: boolean;
  version: number;
  empty: boolean;
  fresh_authority: boolean;
  no_release_pair: boolean;
};
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isFreshDatabaseState(value: unknown): value is FreshDatabaseState {
  return (
    isRecord(value) &&
    typeof value.admin === "boolean" &&
    typeof value.version === "number" &&
    Number.isSafeInteger(value.version) &&
    typeof value.empty === "boolean" &&
    typeof value.fresh_authority === "boolean" &&
    typeof value.no_release_pair === "boolean"
  );
}
const catalogs: string[] = [];
async function query(
  url: URL,
  sql: string,
): Promise<pg.QueryResult<Record<string, unknown>>> {
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  try {
    return await client.query<Record<string, unknown>>(sql);
  } finally {
    await client.end();
  }
}
function migrate(url: URL, config?: string): void {
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: url.href };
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
      ON n.oid=c.relnamespace WHERE n.nspname='public')
      AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n
        ON n.oid=p.pronamespace WHERE n.nspname='public')
      AND NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n
        ON n.oid=t.typnamespace WHERE n.nspname='public')
      AND NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname NOT IN
        ('public','pg_catalog','information_schema','pg_toast'))
      AND NOT EXISTS (SELECT 1 FROM pg_default_acl) AS empty,
    (SELECT pg_get_userbyid(datdba)=current_user AND datacl IS NULL
      FROM pg_database WHERE datname=current_database())
      AND (SELECT pg_get_userbyid(nspowner)='pg_database_owner'
        FROM pg_namespace WHERE nspname='public')
      AND has_schema_privilege(current_user,'public','CREATE')
      AND (SELECT count(*) FROM pg_namespace n,
        LATERAL aclexplode(n.nspacl) acl WHERE n.nspname='public')=3
      AND NOT EXISTS (SELECT 1 FROM pg_namespace n,
        LATERAL aclexplode(n.nspacl) acl WHERE n.nspname='public'
        AND (NOT ((acl.grantee='pg_database_owner'::regrole
          AND acl.privilege_type IN ('CREATE','USAGE'))
          OR (acl.grantee=0 AND acl.privilege_type='USAGE'))
          OR acl.grantor<>n.nspowner OR acl.is_grantable))
      AND NOT EXISTS (SELECT 1 FROM pg_roles r
        WHERE NOT r.rolsuper AND r.rolname<>'pg_database_owner'
          AND (has_schema_privilege(r.oid,'public','CREATE')
            OR has_database_privilege(r.oid,current_database(),'CREATE'))) AS fresh_authority,
    NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN
      ('reviewrouter_release_schema_owner','reviewrouter_release_migration')) AS no_release_pair`,
  );
  const state = fresh.rows[0];
  if (
    !isFreshDatabaseState(state) ||
    !state.admin ||
    !state.empty ||
    !state.fresh_authority ||
    !state.no_release_pair ||
    state.version < 170000 ||
    state.version >= 180000
  )
    throw new Error("relay_setup_requires_a_fresh_disposable_pg17_cluster");

  // All role-independent catalog/ACL checks precede cluster writes. The full
  // release-pair checks below require roles created by the stock bootstrap.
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
  if (
    !isRecord(status) ||
    status.activated !== true ||
    status.legacyProviderVoteIndex !== null
  )
    throw new Error("relay_setup_scoped_concurrency_not_activated");
  await query(databaseUrl, disposableFullChainVerificationSql);
  const ledger = await query(
    databaseUrl,
    "SELECT count(*)::integer AS migrations FROM public._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL",
  );
  const migrations = ledger.rows[0]?.migrations;
  if (
    typeof migrations !== "number" ||
    !Number.isSafeInteger(migrations) ||
    migrations < 0
  )
    throw new Error("relay_setup_invalid_migration_ledger");
  writeFileSync(
    join(reportDirectory, "database-setup.json"),
    JSON.stringify(
      {
        schemaVersion: "reviewrouter.relay-scalability-database.v1",
        postgresVersionNum: state.version,
        migrations,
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
