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
const gitlabInventory =
  "public.rr_gitlab_inventory_apply(text,text,text,timestamp without time zone,jsonb,jsonb)";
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
      if (!column) throw new Error("privilege_postgres_fixture_column_invalid");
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
const apiBindingReadTables = [
  {
    table: "RepositoryConnection",
    columns: [
      "githubRepositoryId",
      "id",
      "workspaceId",
      "installationId",
      "defaultBranch",
      "fullName",
      "lastSyncedAt",
      "selected",
      "scmRepositoryIdentityId",
    ],
  },
  { table: "GitHubInstallation", columns: ["id", "githubInstallationId"] },
] as const;
const apiBindingReadCases = apiBindingReadTables.flatMap(({ table, columns }) =>
  columns.map((column) => [table, column] as const),
);
const apiBindingLookupSql = `SELECT r.id, r."workspaceId", r."installationId",
  r."defaultBranch", r."fullName", r."lastSyncedAt", r.selected,
  r."scmRepositoryIdentityId", i."githubInstallationId" AS "installationGithubId"
  FROM public."RepositoryConnection" r
  LEFT JOIN public."GitHubInstallation" i ON i.id = r."installationId"
  WHERE r."githubRepositoryId" = $1::bigint`;

async function configureApiBindingReads(columnScoped: boolean) {
  for (const { table, columns } of apiBindingReadTables) {
    const names = columns.map((column) => `"${column}"`).join(", ");
    await admin!.query(
      `REVOKE SELECT ON TABLE public."${table}" FROM reviewrouter_api`,
    );
    await admin!.query(
      `REVOKE SELECT (${names}) ON TABLE public."${table}" FROM reviewrouter_api`,
    );
    await admin!.query(
      columnScoped
        ? `GRANT SELECT (${names}) ON TABLE public."${table}" TO reviewrouter_api`
        : `GRANT SELECT ON TABLE public."${table}" TO reviewrouter_api`,
    );
  }
}

async function withApiBindingReads(
  operation: (client: pg.Client) => Promise<void>,
) {
  const client = connection("reviewrouter_api");
  const errors: unknown[] = [];
  try {
    await configureApiBindingReads(true);
    await client.connect();
    const identity = await client.query(
      "SELECT session_user AS login, current_user AS role",
    );
    expect(identity.rows).toEqual([
      { login: "reviewrouter_api", role: "reviewrouter_api" },
    ]);
    await operation(client);
  } catch (error) {
    errors.push(error);
  }
  for (const cleanup of [
    () => client.end(),
    () => configureApiBindingReads(false),
  ]) {
    try {
      await cleanup();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1)
    throw new AggregateError(errors, "privilege_binding_read_fixture_failed");
}

function docker(...args: string[]): string {
  const run = spawnSync("docker", args, { encoding: "utf8", timeout: 60_000 });
  if (run.error || run.status !== 0)
    throw new Error("privilege_postgres_fixture_command_failed");
  return run.stdout.trim();
}
function connection(role: string, options = ""): pg.Client {
  return new pg.Client({
    host: "127.0.0.1",
    port: Number(port),
    database: "postgres",
    user: role,
    password: "fixture-only",
    connectionTimeoutMillis: 1_000,
    options,
  });
}
async function run(role: string, expectedRole?: string) {
  return checkRuntimePrivileges(connection(role), expectedRole);
}

type RolePathMode = "set" | "inherit" | "mixed" | "dormant";
type DedicatedLogin = "reviewrouter_api" | "reviewrouter_worker";
type ProtectedOwner = "reviewrouter" | "reviewrouter_release_schema_owner";
const rolePathModes: readonly RolePathMode[] = [
  "set",
  "inherit",
  "mixed",
  "dormant",
];
const helperOwnerCases = (
  ["reviewrouter", "reviewrouter_release_schema_owner"] as const
).flatMap((owner) =>
  (["reviewrouter_api", "reviewrouter_worker"] as const).flatMap((role) =>
    rolePathModes.map((mode) => [role, owner, mode] as const),
  ),
);
const peerRoleCases = (
  [
    ["reviewrouter_api", "reviewrouter_worker"],
    ["reviewrouter_worker", "reviewrouter_api"],
  ] as const
).flatMap(([role, peer]) =>
  rolePathModes.map((mode) => [role, peer, mode] as const),
);

async function withRolePath(
  role: DedicatedLogin,
  target: DedicatedLogin | ProtectedOwner,
  mode: RolePathMode,
  operation: (client: pg.Client) => Promise<void>,
  helperOwner?: ProtectedOwner,
) {
  const client = connection(role);
  const errors: unknown[] = [];
  try {
    if (helperOwner)
      await admin!.query(
        `ALTER FUNCTION ${repositoryWebhook} OWNER TO ${helperOwner}`,
      );
    if (mode === "mixed") {
      await admin!.query(`
        GRANT ${target} TO fixture_privilege_bridge
          WITH ADMIN FALSE, INHERIT TRUE, SET FALSE;
        GRANT fixture_privilege_bridge TO ${role}
          WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;
      `);
    } else {
      await admin!.query(
        `GRANT ${target} TO ${role} WITH ADMIN FALSE,
          INHERIT ${mode === "inherit" ? "TRUE" : "FALSE"},
          SET ${mode === "set" ? "TRUE" : "FALSE"}`,
      );
    }
    await client.connect();
    const before = await client.query(
      `SELECT session_user AS login, current_user AS role,
        pg_catalog.pg_has_role(current_user, $1, 'MEMBER') AS member,
        pg_catalog.pg_has_role(current_user, $1, 'SET') AS can_set,
        pg_catalog.pg_has_role(current_user, $1, 'USAGE') AS can_use`,
      [target],
    );
    expect(before.rows).toEqual([
      {
        login: role,
        role,
        member: true,
        can_set: mode === "set",
        can_use: mode === "inherit",
      },
    ]);
    if (mode === "set" || mode === "mixed")
      await client.query(
        `SET ROLE ${mode === "mixed" ? "fixture_privilege_bridge" : target}`,
      );
    const effective = await client.query(
      "SELECT pg_catalog.pg_has_role(current_user, $1, 'USAGE') AS allowed",
      [target],
    );
    expect(effective.rows[0]?.allowed).toBe(mode !== "dormant");
    await operation(client);
  } catch (error) {
    errors.push(error);
  }
  for (const cleanup of [
    () => client.end(),
    () =>
      admin!.query(`
        REVOKE ${target} FROM ${role};
        REVOKE ${target} FROM fixture_privilege_bridge;
        REVOKE fixture_privilege_bridge FROM ${role};
      `),
    async () => {
      if (helperOwner)
        await admin!.query(
          `ALTER FUNCTION ${repositoryWebhook} OWNER TO reviewrouter`,
        );
    },
  ]) {
    try {
      await cleanup();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1)
    throw new AggregateError(errors, "privilege_role_path_fixture_failed");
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
        "000175_gitlab_inventory_apply",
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
      CREATE ROLE reviewrouter_web LOGIN PASSWORD 'fixture-only';
      CREATE ROLE reviewrouter_api LOGIN PASSWORD 'fixture-only';
      CREATE ROLE reviewrouter_worker LOGIN PASSWORD 'fixture-only';
      CREATE ROLE unknown_privilege_test LOGIN PASSWORD 'fixture-only';
      REVOKE USAGE ON SCHEMA public FROM PUBLIC;
      GRANT USAGE ON SCHEMA public TO reviewrouter, reviewrouter_web, reviewrouter_api, reviewrouter_worker;
      GRANT CREATE ON SCHEMA public TO reviewrouter;
      SET ROLE reviewrouter;
      CREATE SEQUENCE public."RepositoryInventoryGeneration" AS bigint;
      CREATE TYPE public."RepositoryVisibility" AS ENUM ('public', 'private', 'internal');
      CREATE TYPE public."ScmProvider" AS ENUM ('github', 'gitlab');
      CREATE TYPE public."RepositorySetupStatus" AS ENUM ('not_configured', 'configured');
      CREATE TABLE public."GitLabInstallation" (id text PRIMARY KEY);
      CREATE TABLE public."ScmRepositoryIdentity" (
        "scmRepositoryIdentityId" text PRIMARY KEY, provider text, "normalizedSourceBaseUrl" text,
        "externalRepositoryId" text, version integer, "currentWorkspaceId" text,
        "currentRepositoryConnectionId" text, "createdAt" timestamp, "boundAt" timestamp, "unboundAt" timestamp);
      CREATE FUNCTION public.rr_gitlab_review_evidence(text,text[]) RETURNS integer
        LANGUAGE sql AS 'SELECT 1';
      REVOKE ALL ON FUNCTION public.rr_gitlab_review_evidence(text,text[]) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.rr_gitlab_review_evidence(text,text[]) TO reviewrouter_web;
      CREATE FUNCTION public.rr_gitlab_review_evidence_v2(text,text[]) RETURNS integer
        LANGUAGE sql AS 'SELECT 1';
      REVOKE ALL ON FUNCTION public.rr_gitlab_review_evidence_v2(text,text[]) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.rr_gitlab_review_evidence_v2(text,text[]) TO reviewrouter_web;
      CREATE FUNCTION public.rr_gitlab_saved_observation_read(text,text,text,text) RETURNS integer
        LANGUAGE sql AS 'SELECT 1';
      REVOKE ALL ON FUNCTION public.rr_gitlab_saved_observation_read(text,text,text,text) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.rr_gitlab_saved_observation_read(text,text,text,text) TO reviewrouter_web;
      CREATE TABLE public."GitHubInstallation" (
        id text PRIMARY KEY, "workspaceId" text NOT NULL, "inventoryGeneration" bigint NOT NULL DEFAULT 0,
        "githubInstallationId" bigint NOT NULL DEFAULT 0,
        status text NOT NULL DEFAULT 'active', "updatedAt" timestamp(3) NOT NULL DEFAULT now());
      CREATE TABLE public."RepositoryConnection" (
        id text PRIMARY KEY, "workspaceId" text NOT NULL, "installationId" text, "gitlabInstallationId" text,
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
      GRANT EXECUTE ON FUNCTION ${gitlabInventory} TO reviewrouter_web;
      GRANT SELECT ON public."OutboxEvent", public."RepositoryConnection", public."ScmRepositoryIdentity", public."GitHubInstallation", public."GitLabInstallation" TO reviewrouter_web;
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
      CREATE ROLE reviewrouter_release_schema_owner NOLOGIN;
      CREATE ROLE fixture_privilege_bridge NOLOGIN;
      GRANT USAGE ON SCHEMA public TO reviewrouter_release_schema_owner, fixture_privilege_bridge;
      GRANT SELECT ON public."RepositoryConnection", public."GitHubInstallation",
        public."GitHubWebhookDelivery", public."GitHubWebhookFence"
        TO reviewrouter_release_schema_owner;
      GRANT UPDATE (owner,name,"fullName","defaultBranch",visibility,archived,
        "stargazersCount",selected,"lastSyncedAt","updatedAt")
        ON public."RepositoryConnection"
        TO reviewrouter_release_schema_owner;
      INSERT INTO public."GitHubInstallation" (id,"workspaceId","githubInstallationId")
        VALUES ('fixture-api-binding-installation','fixture-api-binding-workspace',101);
      INSERT INTO public."RepositoryConnection" (id,"workspaceId","installationId","githubRepositoryId")
        VALUES ('fixture-api-binding-repository','fixture-api-binding-workspace','fixture-api-binding-installation',1701);
    `);
    }, 120_000);
    afterAll(async () => {
      try {
        await admin?.end();
      } finally {
        if (started) docker("rm", "-f", name);
      }
    }, 65_000);

    it.each(["reviewrouter_web", "reviewrouter_worker"])(
      "executes the current SCM identity projection under %s LOGIN and rejects loss of SELECT",
      async (role) => {
        const client = connection(role);
        try {
          await client.connect();
          await client.query(
            `SELECT "scmRepositoryIdentityId", provider, "normalizedSourceBaseUrl", "externalRepositoryId", version,
          "currentWorkspaceId", "currentRepositoryConnectionId", "createdAt", "boundAt", "unboundAt"
          FROM public."ScmRepositoryIdentity" WHERE "scmRepositoryIdentityId"=$1`,
            ["fixture"],
          );
          await admin!.query(
            `REVOKE SELECT ON public."ScmRepositoryIdentity" FROM ${role}`,
          );
          await expect(
            client.query('SELECT * FROM public."ScmRepositoryIdentity"'),
          ).rejects.toMatchObject({ code: "42501" });
          const report = await run(role);
          expect(report.currentPrivileges.failures).toContainEqual({
            code: "permission_missing",
            capability: 'public."ScmRepositoryIdentity"',
            privilege: "SELECT",
          });
        } finally {
          await admin!.query(
            `GRANT SELECT ON public."ScmRepositoryIdentity" TO ${role}`,
          );
          await client.end();
        }
      },
    );

    it.each([
      "reviewrouter_api",
      "reviewrouter_worker",
      "reviewrouter_web",
      "reviewrouter",
    ])(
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
            {
              code: "missing_capability",
              capability:
                "public.rr_review_resolution_repository_lock(text,text).owner",
              privilege: "USAGE",
            },
            {
              code: "missing_capability",
              capability:
                "public.rr_review_resolution_repository_lock(text,text)",
              privilege: "EXECUTE",
            },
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
      ["reviewrouter_worker", gitlabInventory],
      ["reviewrouter_api", gitlabInventory],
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
            capability: repositoryWebhook + ".owner",
            privilege: "USAGE",
          },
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

    it.each(helperOwnerCases)(
      "checks %s access to actual helper owner %s through a %s path",
      async (role, owner, mode) => {
        await withRolePath(
          role,
          owner,
          mode,
          async (client) => {
            const actual = await client.query(
              `SELECT pg_catalog.pg_get_userbyid(proowner) AS owner
                FROM pg_catalog.pg_proc
                WHERE oid = pg_catalog.to_regprocedure($1)`,
              [repositoryWebhook],
            );
            expect(actual.rows[0]?.owner).toBe(owner);
            const report = await run(role, role);
            const ownerFailures = report.currentPrivileges.failures.filter(
              (failure) => failure.capability === repositoryWebhook + ".owner",
            );
            expect(ownerFailures).toEqual(
              mode === "dormant"
                ? []
                : [
                    {
                      code: "unexpected_authority",
                      capability: repositoryWebhook + ".owner",
                      privilege: "USAGE",
                    },
                  ],
            );
            expect(reportPassed(report), JSON.stringify(report)).toBe(
              mode === "dormant",
            );
          },
          owner,
        );
      },
    );

    it.each(peerRoleCases)(
      "rejects %s membership in peer %s through a %s path",
      async (role, peer, mode) => {
        await withRolePath(role, peer, mode, async () => {
          const report = await run(role, role);
          expect(
            report.currentPrivileges.failures.filter(
              (failure) => failure.capability === peer,
            ),
          ).toEqual([
            {
              code: "unexpected_authority",
              capability: peer,
              privilege: "MEMBER",
            },
          ]);
          expect(reportPassed(report)).toBe(false);
        });
      },
    );

    it.each(["reviewrouter_api", "reviewrouter_worker"] as const)(
      "refuses %s initialized as the standalone owner without an expected role",
      async (role) => {
        await withRolePath(role, "reviewrouter", "set", async () => {
          const report = await checkRuntimePrivileges(
            connection(role, "-c role=reviewrouter"),
          );
          expect(report.failure).toBe("role_mismatch");
          expect(report.currentPrivileges).toEqual({
            status: "not_checked",
            checked: 0,
            failures: [],
          });
          expect(report.historicalPermissionFailures.status).toBe(
            "not_checked",
          );
          expect(reportPassed(report)).toBe(false);
        });
      },
    );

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
          const report = await run(
            "reviewrouter_worker",
            "reviewrouter_worker",
          );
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
    it.each(["INSERT", "UPDATE", "DELETE"] as const)(
      "rejects forbidden worker table-level %s while retaining its column grants",
      async (privilege) => {
        const errors: unknown[] = [];
        try {
          await admin!.query(
            `GRANT ${privilege} ON public."RepositoryConnection" TO reviewrouter_worker`,
          );
          const effective = await admin!.query<{ allowed: boolean }>(
            `SELECT pg_catalog.has_table_privilege(
              'reviewrouter_worker', 'public."RepositoryConnection"', $1::text
            ) AS allowed`,
            [privilege],
          );
          expect(effective.rows[0]?.allowed).toBe(true);
          const report = await run(
            "reviewrouter_worker",
            "reviewrouter_worker",
          );
          expect(report.currentPrivileges.failures).toEqual([
            {
              code: "unexpected_authority",
              capability: 'public."RepositoryConnection"',
              privilege,
            },
          ]);
          expect(reportPassed(report)).toBe(false);
        } catch (error) {
          errors.push(error);
        }
        try {
          await admin!.query(
            `REVOKE ${privilege} ON public."RepositoryConnection" FROM reviewrouter_worker`,
          );
          // A table REVOKE also removes the matching column grants.
          await admin!.query(
            workerRepositoryWriteGrants
              .map(({ statement }) => statement)
              .join("\n"),
          );
          const restored = await run(
            "reviewrouter_worker",
            "reviewrouter_worker",
          );
          expect(reportPassed(restored), JSON.stringify(restored)).toBe(true);
        } catch (error) {
          errors.push(error);
        }
        if (errors.length === 1) throw errors[0];
        if (errors.length > 1)
          throw new AggregateError(
            errors,
            "privilege_table_grant_fixture_failed",
          );
      },
    );

    it("accepts the API binding lookup with only its required SELECT columns", async () => {
      await withApiBindingReads(async (client) => {
        for (const { table } of apiBindingReadTables) {
          const effective = await client.query<{ allowed: boolean }>(
            "SELECT pg_catalog.has_table_privilege(current_user, $1::text, 'SELECT') AS allowed",
            ['public."' + table + '"'],
          );
          expect(effective.rows[0]?.allowed).toBe(false);
        }
        const binding = await client.query(apiBindingLookupSql, [1701]);
        expect(binding.rows).toEqual([
          expect.objectContaining({
            id: "fixture-api-binding-repository",
            installationGithubId: "101",
          }),
        ]);
        const report = await run("reviewrouter_api", "reviewrouter_api");
        expect(reportPassed(report), JSON.stringify(report)).toBe(true);
      });
    });

    it.each(apiBindingReadCases)(
      "rejects missing API SELECT on %s.%s before the binding lookup",
      async (table, column) => {
        await withApiBindingReads(async (client) => {
          await admin!.query(
            `REVOKE SELECT ("${column}") ON public."${table}" FROM reviewrouter_api`,
          );
          await expect(
            client.query(apiBindingLookupSql, [1701]),
          ).rejects.toMatchObject({ code: "42501" });
          const report = await run("reviewrouter_api", "reviewrouter_api");
          expect(report.currentPrivileges.status).toBe("fail");
          expect(report.currentPrivileges.failures).toEqual([
            {
              code: "permission_missing",
              capability: 'public."' + table + '".' + column,
              privilege: "SELECT",
            },
          ]);
          expect(reportPassed(report)).toBe(false);
        });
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

    it.each(["released", "deadline"] as const)(
      "releases the shared ACL fence within the writer budget after %s history",
      async (history) => {
        const writer = connection("postgres");
        const errors: unknown[] = [];
        let checking: ReturnType<typeof run> | undefined;
        let writerLock: Promise<pg.QueryResult> | undefined;
        await writer.connect();
        try {
          const writerPid = (
            await writer.query<{ pid: number }>(
              "SELECT pg_backend_pid() AS pid",
            )
          ).rows[0]?.pid;
          expect(typeof writerPid).toBe("number");
          await admin!.query(
            'BEGIN; LOCK TABLE public."OutboxEvent" IN ACCESS EXCLUSIVE MODE',
          );
          // Prove the verifier replaces a longer active server transaction timer.
          checking = checkRuntimePrivileges(
            connection(
              "reviewrouter_api",
              history === "deadline" ? "-c transaction_timeout=10000" : "",
            ),
          );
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
          if (history === "released") await admin!.query("ROLLBACK");
          // A failed deadline must surface the writer's real five-second timeout,
          // rather than leaving this test awaiting the still-blocked reader.
          const [report] = await Promise.all([checking, writerLock]);
          if (history === "released") {
            expect(reportPassed(report), JSON.stringify(report)).toBe(true);
          } else {
            expect(report.failure).toBe("query_failed");
            expect(report.currentPrivileges.status).toBe("pass");
            expect(report.historicalPermissionFailures.status).toBe(
              "not_checked",
            );
            expect(reportPassed(report)).toBe(false);
            const blocker = await admin!.query<{ count: number }>(
              `SELECT count(*)::int AS count FROM pg_catalog.pg_locks
               WHERE pid = pg_backend_pid() AND locktype = 'relation'
                 AND relation = 'public."OutboxEvent"'::regclass
                 AND mode = 'AccessExclusiveLock' AND granted`,
            );
            expect(blocker.rows[0]?.count).toBe(1);
            await admin!.query("ROLLBACK");
          }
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
        } catch (error) {
          errors.push(error);
        } finally {
          const cleanup = async (operation: () => Promise<unknown>) => {
            try {
              await operation();
            } catch (error) {
              errors.push(error);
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
        }
        if (errors.length === 1) throw errors[0];
        if (errors.length > 1)
          throw new AggregateError(
            errors,
            "privilege_concurrency_fixture_failed",
          );
      },
      20_000,
    );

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
