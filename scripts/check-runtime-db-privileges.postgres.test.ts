import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  checkRuntimePrivileges,
  reportPassed,
} from "./check-runtime-db-privileges";

// Explicit mandatory invocation: REVIEW_ROUTER_RUNTIME_PRIVILEGE_PG=1 pnpm exec vitest run <this file>.
// Ordinary database-enabled CI also runs it. No provided database is mutated:
// role names are cluster-global, so this suite owns a disposable PG17 cluster.
const enabled =
  process.env.REVIEW_ROUTER_RUNTIME_PRIVILEGE_PG === "1" ||
  Boolean(
    process.env.REVIEW_ROUTER_TEST_DATABASE_URL ||
    process.env.TEST_DATABASE_URL,
  );
const name = "rr-privilege-" + randomUUID();
let started = false;
let port = "";
let admin: pg.Client | undefined;
const repositoryWebhook =
  "public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)";
const canonicalWorkerGrants = readFileSync(
  new URL(
    "../deploy/hetzner/db-grants/worker-repository-sync.sql",
    import.meta.url,
  ),
  "utf8",
);
// Derive the independent fixture contract from the deployed SQL, not the checker.
const workerRepositoryWriteGrants = (["INSERT", "UPDATE"] as const).map(
  (privilege) => {
    const grant = new RegExp(
      `^GRANT ${privilege} \\(([^\\n]+)\\)\\s+ON TABLE public\\."RepositoryConnection" TO reviewrouter_worker;$`,
      "m",
    ).exec(canonicalWorkerGrants);
    if (!grant?.[0] || !grant[1])
      throw new Error("privilege_postgres_fixture_grant_missing");
    const columns = grant[1].split(",").map((entry) => {
      const column = /^"([A-Za-z][A-Za-z0-9]*)"$/.exec(entry.trim())?.[1];
      if (!column)
        throw new Error("privilege_postgres_fixture_column_invalid");
      return column;
    });
    if (
      columns.length !== (privilege === "INSERT" ? 22 : 17) ||
      new Set(columns).size !== columns.length
    )
      throw new Error("privilege_postgres_fixture_grant_changed");
    return { privilege, statement: grant[0], columns };
  },
);
const workerRepositoryColumnCases = workerRepositoryWriteGrants.flatMap(
  ({ privilege, columns }) =>
    columns.map((column) => [privilege, column] as const),
);
function docker(...args: string[]): string {
  const run = spawnSync("docker", args, { encoding: "utf8", timeout: 60_000 });
  if (run.error || run.status !== 0)
    throw new Error("privilege_postgres_fixture_command_failed");
  return run.stdout.trim();
}
function connection(role: string): pg.Client {
  return new pg.Client({
    host: "127.0.0.1",
    port: Number(port),
    database: "postgres",
    user: role,
    password: "fixture-only",
    connectionTimeoutMillis: 1_000,
  });
}
async function run(role: string, expectedRole?: string) {
  return checkRuntimePrivileges(connection(role), expectedRole);
}

async function waitForPrivilegeLock(
  sql: string,
  values: unknown[] = [],
): Promise<number> {
  const deadline = Date.now() + 5_000;
  do {
    // The history blocker transaction must not retain an older activity snapshot.
    await admin!.query("SELECT pg_catalog.pg_stat_clear_snapshot()");
    const result = await admin!.query<{ pid: number }>(sql, values);
    const pid = result.rows[0]?.pid;
    if (
      result.rows.length === 1 &&
      typeof pid === "number" &&
      Number.isSafeInteger(pid)
    )
      return pid;
    await new Promise((resolve) => setTimeout(resolve, 20));
  } while (Date.now() < deadline);
  throw new Error("privilege_fixture_expected_lock_not_observed");
}

describe.skipIf(!enabled)(
  "runtime capabilities on disposable PostgreSQL 17 with actual LOGIN roles",
  () => {
    beforeAll(async () => {
      // Source-owned migrations, not alternate test implementations. Missing SQL is
      // a failed enabled qualification, never an optional capability or silent skip.
      const migrations = [
        "000165_webhook_effect_fence",
        "000169_review_resolution_repository_lock",
        "000170_installation_runtime_authority",
        "000171_repository_webhook_mutation_authority",
      ].map((migration) =>
        readFileSync(
          new URL(
            "../packages/platform/db/prisma/migrations/" +
              migration +
              "/migration.sql",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      started = true;
      docker(
        "run",
        "-d",
        "--rm",
        "--name",
        name,
        "-e",
        "POSTGRES_PASSWORD=fixture-only",
        "-p",
        "127.0.0.1::5432",
        "postgres:17.5-bookworm@sha256:fbcea1bd13b6a882cd6caa6b58db3ae5c102efe50ec625b3e2a5cbc50db5bfe4",
      );
      const mapping = /^127\.0\.0\.1:(\d+)$/.exec(
        docker("port", name, "5432/tcp"),
      );
      if (!mapping?.[1])
        throw new Error("privilege_postgres_fixture_port_invalid");
      port = mapping[1];
      for (let attempt = 0; attempt < 60; attempt++) {
        const candidate = connection("postgres");
        try {
          await candidate.connect();
          admin = candidate;
          break;
        } catch {
          await candidate.end().catch(() => undefined);
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
      }
      if (!admin) throw new Error("privilege_postgres_fixture_unavailable");
      await admin.query(`
      CREATE ROLE reviewrouter LOGIN PASSWORD 'fixture-only';
      CREATE ROLE reviewrouter_api LOGIN PASSWORD 'fixture-only';
      CREATE ROLE reviewrouter_worker LOGIN PASSWORD 'fixture-only';
      CREATE ROLE unknown_privilege_test LOGIN PASSWORD 'fixture-only';
      REVOKE USAGE ON SCHEMA public FROM PUBLIC;
      GRANT USAGE ON SCHEMA public TO reviewrouter, reviewrouter_api, reviewrouter_worker;
      GRANT CREATE ON SCHEMA public TO reviewrouter;
      SET ROLE reviewrouter;
      CREATE SEQUENCE public."RepositoryInventoryGeneration" AS bigint;
      CREATE TYPE public."RepositoryVisibility" AS ENUM ('public', 'private', 'internal');
      CREATE TABLE public."GitHubInstallation" (
        id text PRIMARY KEY, "workspaceId" text NOT NULL, "inventoryGeneration" bigint NOT NULL DEFAULT 0,
        "githubInstallationId" bigint NOT NULL DEFAULT 0,
        status text NOT NULL DEFAULT 'active', "updatedAt" timestamp(3) NOT NULL DEFAULT now());
      CREATE TABLE public."RepositoryConnection" (
        id text PRIMARY KEY, "workspaceId" text NOT NULL, "installationId" text,
        provider text NOT NULL DEFAULT 'github', "sourceBaseUrl" text NOT NULL DEFAULT 'https://github.com',
        "externalRepositoryId" text NOT NULL DEFAULT 'fixture',
        "setupStatus" text NOT NULL DEFAULT 'not_configured', "inventoryGeneration" bigint NOT NULL DEFAULT 0,
        "createdAt" timestamp(3) NOT NULL DEFAULT now(),
        "githubRepositoryId" bigint NOT NULL DEFAULT 0,
        owner text NOT NULL DEFAULT 'fixture', name text NOT NULL DEFAULT 'fixture',
        "fullName" text NOT NULL DEFAULT 'fixture/repo', "defaultBranch" text NOT NULL DEFAULT 'main',
        visibility public."RepositoryVisibility" NOT NULL DEFAULT 'private', archived boolean NOT NULL DEFAULT false,
        "stargazersCount" integer NOT NULL DEFAULT 0, "lastSyncedAt" timestamp(3),
        "scmRepositoryIdentityId" text, "lifecycleResolutionMode" text NOT NULL DEFAULT 'legacy_open',
        "lifecycleResolutionActivatedAt" timestamp(3), "lifecycleResolutionActivationVersion" integer NOT NULL DEFAULT 0,
        "lifecycleResolutionWriterDigest" text, "lifecycleResolutionBootstrapJson" jsonb,
        selected boolean NOT NULL DEFAULT true, "updatedAt" timestamp(3) NOT NULL DEFAULT now());
      CREATE TABLE public."OutboxEvent" (
        id text PRIMARY KEY, type text NOT NULL, status text NOT NULL, "aggregateId" text,
        "deadLetteredAt" timestamp(3), "lastErrorCode" text, "safeLastErrorSummary" text);
      CREATE TABLE public."ReviewStatisticsReviewFact" (id text PRIMARY KEY);
      CREATE TABLE public."ReviewStatisticsIssueFact" (id text PRIMARY KEY);
      CREATE TABLE public."GitHubWebhookDelivery" (
        id text PRIMARY KEY, "deliveryId" text NOT NULL UNIQUE,
        "eventName" text NOT NULL, action text, "installationId" bigint,
        "payloadHash" text, "normalizedEvent" jsonb, "receivedAt" timestamp(3) NOT NULL DEFAULT now(),
        status text NOT NULL DEFAULT 'processing');
    `);
      for (const migration of migrations) await admin.query(migration);
      await admin.query(`
      RESET ROLE;
      GRANT SELECT ON ALL TABLES IN SCHEMA public TO reviewrouter_api, reviewrouter_worker;
      ${workerRepositoryWriteGrants.map(({ statement }) => statement).join("\n")}
      GRANT USAGE ON SEQUENCE public."RepositoryInventoryGeneration" TO reviewrouter_worker;
      GRANT UPDATE (status) ON public."OutboxEvent" TO reviewrouter_worker;
      GRANT INSERT (id) ON public."ReviewStatisticsReviewFact", public."ReviewStatisticsIssueFact" TO reviewrouter_worker;
      GRANT EXECUTE ON FUNCTION public.rr_installation_inventory_advance(text,text,bigint) TO reviewrouter_worker;
      GRANT EXECUTE ON FUNCTION public.rr_review_resolution_repository_lock(text,text) TO reviewrouter_worker;
      GRANT EXECUTE ON FUNCTION public.rr_review_resolution_repository_lock(text,text),
        public.rr_removed_installation_unselect_repositories(text) TO reviewrouter_api;
      GRANT EXECUTE ON FUNCTION ${repositoryWebhook} TO reviewrouter_api;
    `);
    }, 120_000);
    afterAll(async () => {
      try {
        await admin?.end();
      } finally {
        if (started) docker("rm", "-f", name);
      }
    }, 65_000);

    it.each(["reviewrouter_api", "reviewrouter_worker", "reviewrouter"])(
      "qualifies %s using its real login, including standalone ownership",
      async (role) => {
        const report = await run(role, role);
        expect(report.role).toBe(role);
        expect(reportPassed(report), JSON.stringify(report)).toBe(true);
      },
    );

    it.each(["reviewrouter_api", "reviewrouter_worker", "reviewrouter"])(
      "rejects missing schema USAGE for %s even while helper EXECUTE remains granted",
      async (role) => {
        const signature =
          role === "reviewrouter_worker"
            ? "public.rr_installation_inventory_advance(text,text,bigint)"
            : "public.rr_review_resolution_repository_lock(text,text)";
        const invocation =
          role === "reviewrouter_worker"
            ? "SELECT public.rr_installation_inventory_advance('fixture','fixture',1)"
            : "SELECT public.rr_review_resolution_repository_lock('fixture','fixture')";
        await admin!.query(`REVOKE USAGE ON SCHEMA public FROM ${role}`);
        const client = connection(role);
        try {
          const granted = await admin!.query<{ allowed: boolean }>(
            "SELECT has_function_privilege($1, $2, 'EXECUTE') AS allowed",
            [role, signature],
          );
          expect(granted.rows[0]?.allowed).toBe(true);
          await client.connect();
          await expect(client.query(invocation)).rejects.toMatchObject({
            code: "42501",
          });
          const report = await run(role);
          expect(report.currentPrivileges).toEqual({
            status: "fail",
            checked: 1,
            failures: [
              {
                code: "permission_missing",
                capability: "public",
                privilege: "USAGE",
              },
            ],
          });
          expect(report.historicalPermissionFailures.status).toBe(
            "not_checked",
          );
          expect(reportPassed(report)).toBe(false);
        } finally {
          try {
            await client.end();
          } finally {
            await admin!.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
          }
        }
      },
    );

    it.each(["reviewrouter_api", "reviewrouter_worker"])(
      "rejects a missing adopted helper separately from missing EXECUTE for %s",
      async (role) => {
        await admin!.query(
          "ALTER FUNCTION public.rr_review_resolution_repository_lock(text,text) RENAME TO fixture_hidden_resolution_lock",
        );
        try {
          const report = await run(role);
          expect(report.currentPrivileges.failures).toEqual([
            expect.objectContaining({ code: "missing_capability" }),
          ]);
        } finally {
          await admin!.query(
            "ALTER FUNCTION public.fixture_hidden_resolution_lock(text,text) RENAME TO rr_review_resolution_repository_lock",
          );
        }
        await admin!.query(
          `REVOKE EXECUTE ON FUNCTION public.rr_review_resolution_repository_lock(text,text) FROM ${role}`,
        );
        try {
          const report = await run(role);
          expect(report.currentPrivileges.failures).toEqual([
            expect.objectContaining({ code: "permission_missing" }),
          ]);
        } finally {
          await admin!.query(
            `GRANT EXECUTE ON FUNCTION public.rr_review_resolution_repository_lock(text,text) TO ${role}`,
          );
        }
      },
    );

    it.each([
      [
        "reviewrouter_api",
        "public.rr_installation_inventory_advance(text,text,bigint)",
      ],
      [
        "reviewrouter_worker",
        "public.rr_removed_installation_unselect_repositories(text)",
      ],
      ["reviewrouter_worker", repositoryWebhook],
    ])("rejects unintended EXECUTE by %s of %s", async (role, signature) => {
      await admin!.query(`GRANT EXECUTE ON FUNCTION ${signature} TO ${role}`);
      try {
        const report = await run(role);
        expect(report.currentPrivileges.failures).toEqual([
          expect.objectContaining({ code: "unexpected_authority" }),
        ]);
      } finally {
        await admin!.query(
          `REVOKE EXECUTE ON FUNCTION ${signature} FROM ${role}`,
        );
      }
    });

    it("requires the adopted fenced repository helper and its API EXECUTE grant", async () => {
      const hidden = repositoryWebhook.replace(
        "rr_repository_webhook_apply",
        "fixture_hidden_repository_webhook_apply",
      );
      await admin!.query(
        `ALTER FUNCTION ${repositoryWebhook} RENAME TO fixture_hidden_repository_webhook_apply`,
      );
      try {
        const report = await run("reviewrouter_api");
        expect(report.currentPrivileges.failures).toEqual([
          {
            code: "missing_capability",
            capability: repositoryWebhook,
            privilege: "EXECUTE",
          },
        ]);
      } finally {
        await admin!.query(
          `ALTER FUNCTION ${hidden} RENAME TO rr_repository_webhook_apply`,
        );
      }
      await admin!.query(
        `REVOKE EXECUTE ON FUNCTION ${repositoryWebhook} FROM reviewrouter_api`,
      );
      try {
        const report = await run("reviewrouter_api");
        expect(report.currentPrivileges.failures).toEqual([
          {
            code: "permission_missing",
            capability: repositoryWebhook,
            privilege: "EXECUTE",
          },
        ]);
      } finally {
        await admin!.query(
          `GRANT EXECUTE ON FUNCTION ${repositoryWebhook} TO reviewrouter_api`,
        );
      }
    });

    it.each(workerRepositoryColumnCases)(
      "rejects missing worker %s on RepositoryConnection.%s while other column grants remain",
      async (privilege, column) => {
        await admin!.query(
          `REVOKE ${privilege} ("${column}") ON public."RepositoryConnection" FROM reviewrouter_worker`,
        );
        try {
          const effective = await admin!.query<{
            table_allowed: boolean;
            any_allowed: boolean;
            column_allowed: boolean;
          }>(
            `SELECT
              pg_catalog.has_table_privilege($1::name, $2::text, $3::text) AS table_allowed,
              pg_catalog.has_any_column_privilege($1::name, $2::text, $3::text) AS any_allowed,
              pg_catalog.has_column_privilege($1::name, $2::text, $4::text, $3::text) AS column_allowed`,
            [
              "reviewrouter_worker",
              'public."RepositoryConnection"',
              privilege,
              column,
            ],
          );
          expect(effective.rows).toEqual([
            { table_allowed: false, any_allowed: true, column_allowed: false },
          ]);
          const report = await run("reviewrouter_worker", "reviewrouter_worker");
          expect(report.currentPrivileges.status).toBe("fail");
          expect(report.currentPrivileges.failures).toEqual([
            {
              code: "permission_missing",
              capability: 'public."RepositoryConnection".' + column,
              privilege,
            },
          ]);
          expect(reportPassed(report)).toBe(false);
        } finally {
          await admin!.query(
            `GRANT ${privilege} ("${column}") ON public."RepositoryConnection" TO reviewrouter_worker`,
          );
        }
      },
    );
    it("detects effective column UPDATE inherited by API without a table-level grant", async () => {
      await admin!.query(`CREATE ROLE fixture_writer;
      GRANT UPDATE (id) ON public."RepositoryConnection" TO fixture_writer;
      GRANT fixture_writer TO reviewrouter_api;`);
      try {
        const report = await run("reviewrouter_api");
        expect(report.currentPrivileges.failures).toEqual([
          expect.objectContaining({ code: "unexpected_authority" }),
        ]);
        const table = await admin!.query(
          `SELECT has_table_privilege('reviewrouter_api', 'public."RepositoryConnection"', 'UPDATE') AS allowed`,
        );
        expect(table.rows[0]?.allowed).toBe(false);
      } finally {
        await admin!.query("REVOKE fixture_writer FROM reviewrouter_api");
      }
    });

    it("detects unintended worker inventory-column mutation authority", async () => {
      await admin!.query(
        `GRANT UPDATE ("inventoryGeneration") ON public."GitHubInstallation" TO reviewrouter_worker`,
      );
      try {
        const report = await run("reviewrouter_worker");
        expect(report.currentPrivileges.failures).toEqual([
          expect.objectContaining({ code: "unexpected_authority" }),
        ]);
      } finally {
        await admin!.query(
          `REVOKE UPDATE ("inventoryGeneration") ON public."GitHubInstallation" FROM reviewrouter_worker`,
        );
      }
    });

    it("keeps old permission failures unresolved after a newer processed sync", async () => {
      await admin!
        .query(`INSERT INTO public."OutboxEvent" (id,type,status,"aggregateId","deadLetteredAt","lastErrorCode")
      VALUES ('old','installation.sync_requested','dead_letter','installation:fixture',now() at time zone 'UTC','db_permission_denied'),
        ('expired','installation.sync_requested','dead_letter','installation:fixture',(now() at time zone 'UTC') - interval '8 days','db_permission_denied'),
        ('new','installation.sync_requested','processed','installation:fixture',NULL,NULL)`);
      try {
        const report = await run("reviewrouter_worker");
        expect(report.currentPrivileges.status).toBe("pass");
        expect(report.historicalPermissionFailures).toMatchObject({
          status: "unresolved",
          groups: [{ type: "installation.sync_requested", count: 1 }],
        });
        expect(reportPassed(report)).toBe(false);
        expect(
          (
            await admin!.query(
              'SELECT count(*)::int AS count FROM public."OutboxEvent"',
            )
          ).rows[0]?.count,
        ).toBe(3);
      } finally {
        await admin!.query('DELETE FROM public."OutboxEvent"');
      }
    });

    it("reads public historical evidence even when search_path contains an empty shadow table", async () => {
      await admin!.query(`
        CREATE SCHEMA fixture_history_shadow;
        CREATE TABLE fixture_history_shadow."OutboxEvent" (LIKE public."OutboxEvent");
        GRANT USAGE ON SCHEMA fixture_history_shadow TO reviewrouter_worker;
        GRANT SELECT ON fixture_history_shadow."OutboxEvent" TO reviewrouter_worker;
        ALTER ROLE reviewrouter_worker SET search_path = fixture_history_shadow, public;
        INSERT INTO public."OutboxEvent" (id,type,status,"deadLetteredAt","lastErrorCode")
          VALUES ('shadow-evidence','installation.sync_requested','dead_letter',now() at time zone 'UTC','db_permission_denied');
      `);
      try {
        const report = await run("reviewrouter_worker");
        expect(report.currentPrivileges.status).toBe("pass");
        expect(report.historicalPermissionFailures).toMatchObject({
          status: "unresolved",
          groups: [{ type: "installation.sync_requested", count: 1 }],
        });
        expect(reportPassed(report)).toBe(false);
      } finally {
        await admin!.query(`
          ALTER ROLE reviewrouter_worker RESET search_path;
          DROP SCHEMA fixture_history_shadow CASCADE;
          DELETE FROM public."OutboxEvent" WHERE id = 'shadow-evidence';
        `);
      }
    });

    it("does not report a PASS when the historical evidence is unreadable", async () => {
      await admin!.query(
        `REVOKE SELECT ON public."OutboxEvent" FROM reviewrouter_api`,
      );
      try {
        const report = await run("reviewrouter_api");
        expect(report.currentPrivileges.status).toBe("pass");
        expect(report.historicalPermissionFailures.status).toBe("not_checked");
        expect(report.failure).toBe("query_failed");
        expect(reportPassed(report)).toBe(false);
        const released = await admin!.query<{ acquired: boolean }>(
          "SELECT pg_catalog.pg_try_advisory_xact_lock(1381126735, 1129271120) AS acquired",
        );
        expect(released.rows[0]?.acquired).toBe(true);
      } finally {
        await admin!.query(
          `GRANT SELECT ON public."OutboxEvent" TO reviewrouter_api`,
        );
      }
    });

    it("holds the shared ACL fence through historical reads and releases it before managed grants", async () => {
      const writer = connection("postgres");
      let checking: ReturnType<typeof run> | undefined;
      let writerLock: Promise<pg.QueryResult> | undefined;
      await writer.connect();
      try {
        const writerPid = (
          await writer.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")
        ).rows[0]?.pid;
        expect(typeof writerPid).toBe("number");
        await admin!.query(
          'BEGIN; LOCK TABLE public."OutboxEvent" IN ACCESS EXCLUSIVE MODE',
        );
        checking = run("reviewrouter_api");
        // A real relation lock pauses the history query after all ACL probes.
        const readerPid = await waitForPrivilegeLock(
          `SELECT locks.pid FROM pg_catalog.pg_locks locks
           JOIN pg_catalog.pg_stat_activity activity ON activity.pid = locks.pid
           WHERE locks.locktype = 'relation'
             AND locks.relation = 'public."OutboxEvent"'::regclass
             AND locks.mode = 'AccessShareLock' AND NOT locks.granted
             AND activity.usename = 'reviewrouter_api'`,
        );
        const held = await admin!.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM pg_catalog.pg_locks
           WHERE pid = $1 AND locktype = 'advisory'
             AND classid = 1381126735::oid AND objid = 1129271120::oid
             AND objsubid = 2 AND mode = 'ShareLock' AND granted`,
          [readerPid],
        );
        expect(held.rows[0]?.count).toBe(1);
        await writer.query("BEGIN; SET LOCAL lock_timeout = '5s'");
        writerLock = writer.query(
          "SELECT pg_catalog.pg_advisory_xact_lock(1381126735, 1129271120)",
        );
        // Attach immediately while pg_locks is observed; await the real result below.
        void writerLock.catch(() => undefined);
        await waitForPrivilegeLock(
          `SELECT pid FROM pg_catalog.pg_locks
           WHERE pid = $1 AND locktype = 'advisory'
             AND classid = 1381126735::oid AND objid = 1129271120::oid
             AND objsubid = 2 AND mode = 'ExclusiveLock' AND NOT granted`,
          [writerPid],
        );
        await admin!.query("ROLLBACK");
        const report = await checking;
        expect(reportPassed(report), JSON.stringify(report)).toBe(true);
        await writerLock;
        await writer.query(
          `REVOKE EXECUTE ON FUNCTION
           public.rr_removed_installation_unselect_repositories(text)
           FROM reviewrouter_api; COMMIT`,
        );
        const after = await run("reviewrouter_api");
        expect(reportPassed(after)).toBe(false);
        expect(after.currentPrivileges.failures).toEqual([
          {
            code: "permission_missing",
            capability:
              "public.rr_removed_installation_unselect_repositories(text)",
            privilege: "EXECUTE",
          },
        ]);
      } finally {
        const cleanupErrors: unknown[] = [];
        const cleanup = async (operation: () => Promise<unknown>) => {
          try {
            await operation();
          } catch (error) {
            cleanupErrors.push(error);
          }
        };
        await cleanup(() => admin!.query("ROLLBACK"));
        if (checking) await cleanup(async () => await checking);
        if (writerLock) await cleanup(async () => await writerLock);
        await cleanup(() => writer.query("ROLLBACK"));
        await cleanup(() =>
          admin!.query(
            `GRANT EXECUTE ON FUNCTION
             public.rr_removed_installation_unselect_repositories(text)
             TO reviewrouter_api`,
          ),
        );
        await cleanup(() => writer.end());
        if (cleanupErrors.length)
          throw new AggregateError(
            cleanupErrors,
            "privilege_concurrency_fixture_cleanup_failed",
          );
      }
    }, 20_000);

    it.each(["transaction", "session"] as const)(
      "returns a bounded non-PASS while a managed %s ACL writer holds the fence",
      async (scope) => {
        const writer = connection("postgres");
        await writer.connect();
        try {
          await writer.query("BEGIN");
          await writer.query(
            scope === "session"
              ? "SELECT pg_catalog.pg_advisory_lock(1381126735, 1129271120)"
              : "SELECT pg_catalog.pg_advisory_xact_lock(1381126735, 1129271120)",
          );
          // The post-ACL writer keeps its session fence across durable commits.
          if (scope === "session") await writer.query("COMMIT");
          const blocked = await run("reviewrouter_api");
          expect(blocked.failure).toBe("acl_change_in_progress");
          expect(blocked.currentPrivileges).toEqual({
            status: "not_checked",
            checked: 0,
            failures: [],
          });
          expect(blocked.historicalPermissionFailures.status).toBe(
            "not_checked",
          );
          expect(reportPassed(blocked)).toBe(false);
          if (scope === "session") {
            const released = await writer.query<{ released: boolean }>(
              "SELECT pg_catalog.pg_advisory_unlock(1381126735, 1129271120) AS released",
            );
            expect(released.rows[0]?.released).toBe(true);
          } else {
            await writer.query("ROLLBACK");
          }
          const recovered = await run("reviewrouter_api");
          expect(reportPassed(recovered), JSON.stringify(recovered)).toBe(true);
        } finally {
          try {
            await writer.query("ROLLBACK");
          } finally {
            await writer.end();
          }
        }
      },
    );

    it("rejects unexpected role identity and never treats unknown LOGIN as standalone", async () => {
      expect(
        (await run("reviewrouter_api", "reviewrouter_worker")).failure,
      ).toBe("role_mismatch");
      expect((await run("unknown_privilege_test")).failure).toBe(
        "unknown_role",
      );
    });
  },
);
