#!/usr/bin/env node
// Run: RR_ACCOUNTS_DISPOSABLE_CLUSTER=1 node --import tsx scripts/check-accounts-web-role-pg17.mjs
// Isolated PG17 account inventory check. This creates and removes its own container.
import { randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import {
  disposableBefore87HandoffSql,
  disposableFreshDatabasePreflightSql,
  disposableFullChainVerificationSql,
  writeDisposableMigrationCatalog,
} from "./self-hosted-e2e/disposable-release-role-fixture.mjs";
import { runtimeGrantStatements } from "./run-codex-rotating-release-migration.mjs";
import { withAccountsFixtureCleanup } from "./lib/accounts-pg17-fixture-lifecycle.mjs";

if (process.env.RR_ACCOUNTS_DISPOSABLE_CLUSTER !== "1")
  throw new Error("accounts_disposable_cluster_opt_in_required");
if (process.platform !== "linux")
  throw new Error("accounts_disposable_cluster_linux_required");
const root = resolve(import.meta.dirname, "..");
let directory;
const container = `rr-accounts-pg17-${randomUUID()}`;
const database = `rr_accounts_test_${randomUUID().replaceAll("-", "")}`;
let port;
let ownerUrl;
let webUrl;
let started = false;
function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    ...options,
  });
  if (result.status !== 0) {
    process.stderr.write(
      result.stderr || result.stdout || `${command} failed\n`,
    );
    throw new Error(`accounts_fixture_command_failed:${command}`);
  }
  return result.stdout;
}
function sql(text, db = database) {
  return run(
    "docker",
    [
      "exec",
      "-i",
      container,
      "psql",
      "-Xq",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "postgres",
      "-p",
      String(port),
      "-d",
      db,
    ],
    { input: text },
  );
}
function migrate(config) {
  run(
    resolve(root, "node_modules/.bin/prisma"),
    ["migrate", "deploy", "--config", config],
    {
      env: { ...process.env, DATABASE_URL: ownerUrl },
    },
  );
}
await withAccountsFixtureCleanup(async () => {
  directory = mkdtempSync(join(tmpdir(), "rr-accounts-pg17-"));
  chmodSync(directory, 0o755);
  const server = createServer();
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  port = server.address().port;
  await new Promise((resolveClose) => server.close(resolveClose));
  ownerUrl = `postgresql://postgres@127.0.0.1:${port}/${database}`;
  webUrl = `postgresql://reviewrouter_web@127.0.0.1:${port}/${database}`;
  started = true;
  run("docker", [
    "run",
    "-d",
    "--name",
    container,
    "--network",
    "host",
    "--tmpfs",
    "/var/lib/postgresql/data:rw,size=512m",
    "-e",
    "POSTGRES_HOST_AUTH_METHOD=trust",
    "postgres:17.10@sha256:7958605b474b3d264a969cb3a123d6aa00ad1e1fe9da8a69984dabb704d93317",
    "-c",
    `port=${port}`,
    "-c",
    "listen_addresses=127.0.0.1",
  ]);
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    const status = spawnSync(
      "docker",
      [
        "exec",
        container,
        "pg_isready",
        "-h",
        "127.0.0.1",
        "-p",
        String(port),
        "-U",
        "postgres",
      ],
      { stdio: "ignore" },
    );
    if (status.status === 0) {
      ready = true;
      break;
    }
    await new Promise((done) => setTimeout(done, 200));
  }
  if (!ready) throw new Error("accounts_fixture_postgres_not_ready");
  sql(
    `CREATE ROLE reviewrouter_release_schema_owner NOLOGIN;
CREATE ROLE reviewrouter_release_migration LOGIN NOINHERIT;
CREATE ROLE reviewrouter_certified_fork_owner NOLOGIN NOINHERIT;
CREATE ROLE reviewrouter_certified_fork_fact_owner NOLOGIN NOINHERIT;
CREATE ROLE reviewrouter_certified_fork_writer NOLOGIN NOINHERIT;
CREATE ROLE reviewrouter_certified_fork_reader NOLOGIN NOINHERIT;
CREATE DATABASE ${database};`,
    "postgres",
  );
  sql(disposableFreshDatabasePreflightSql);
  migrate(writeDisposableMigrationCatalog("before87", directory));
  sql(disposableBefore87HandoffSql);
  migrate(resolve(root, "packages/platform/db/prisma.config.ts"));
  sql(disposableFullChainVerificationSql);
  sql(`CREATE ROLE reviewrouter NOLOGIN;
CREATE ROLE reviewrouter_web LOGIN;
CREATE ROLE reviewrouter_api LOGIN;
CREATE ROLE reviewrouter_worker LOGIN;
CREATE ROLE reviewrouter_comment_token_custody LOGIN;
CREATE ROLE reviewrouter_codex_effect_authority LOGIN;
DO $$ DECLARE x record; BEGIN
  FOR x IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e') LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO reviewrouter_release_schema_owner', x.signature);
  END LOOP;
  FOR x IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO reviewrouter_release_schema_owner', x.relname);
  END LOOP;
END $$;`);
  sql(
    runtimeGrantStatements({
      roles: [
        { role: "web", username: "reviewrouter_web" },
        { role: "api", username: "reviewrouter_api" },
        { role: "worker", username: "reviewrouter_worker" },
        {
          role: "comment-token-custody",
          username: "reviewrouter_comment_token_custody",
        },
        {
          role: "effect-authority",
          username: "reviewrouter_codex_effect_authority",
        },
      ],
    }),
  );
  const result = run(
    resolve(root, "node_modules/.bin/vitest"),
    [
      "run",
      "apps/web/src/features/account-gateway/adapters/server/accounts-overview.web-role.postgres.test.ts",
    ],
    {
      env: {
        ...process.env,
        RR_ACCOUNTS_DISPOSABLE: "1",
        RR_ACCOUNTS_OWNER_PG_URL: ownerUrl,
        RR_ACCOUNTS_WEB_ROLE_PG_URL: webUrl,
      },
    },
  );
  process.stdout.write(result);
}, [
  () => {
    if (!started) return;
    const removed = spawnSync("docker", ["rm", "-f", container], {
      stdio: "ignore",
    });
    if (removed.status !== 0)
      throw new Error("accounts_fixture_container_cleanup_failed");
  },
  () => {
    if (directory !== undefined)
      rmSync(directory, { recursive: true, force: true });
  },
]);
