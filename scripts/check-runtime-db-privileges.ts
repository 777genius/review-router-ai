// Maintained source for the self-contained check-runtime-db-privileges.mjs transport.
// Required source contract: PostgreSQL 17+ and adopted migrations
// 000169, 000170, 000171 and 000175.
import { pathToFileURL } from "node:url";
import pg from "pg";

export type RuntimeRole =
  | "reviewrouter_api"
  | "reviewrouter_web"
  | "reviewrouter_worker"
  | "reviewrouter";
type Capability = Readonly<{
  kind:
    | "schema"
    | "table"
    | "column"
    | "sequence"
    | "function"
    | "function_owner"
    | "role";
  name: string;
  privilege:
    | "SELECT"
    | "INSERT"
    | "UPDATE"
    | "DELETE"
    | "USAGE"
    | "EXECUTE"
    | "MEMBER";
  column?: string;
  tableLevel?: true;
  forbidden?: true;
}>;
type CapabilityFailure = {
  code: "missing_capability" | "permission_missing" | "unexpected_authority";
  capability: string;
  privilege: Capability["privilege"];
};
type HistoricalFailure = { type: string; count: number; latest: string };
type CheckFailure =
  | "database_url_required"
  | "connection_failed"
  | "role_mismatch"
  | "unknown_role"
  | "query_failed"
  | "acl_change_in_progress"
  | "cleanup_failed";
export type PrivilegeReport = {
  contract: "review-runtime-acl-v1";
  role: RuntimeRole | null;
  currentPrivileges: {
    status: "pass" | "fail" | "not_checked";
    checked: number;
    failures: CapabilityFailure[];
  };
  historicalPermissionFailures: {
    status: "clear" | "unresolved" | "not_checked";
    groups: HistoricalFailure[];
  };
  failure?: CheckFailure;
};
type Client = Pick<pg.Client, "connect" | "query" | "end" | "on">;

const schema: Capability = {
  kind: "schema",
  name: "public",
  privilege: "USAGE",
};
const inventory: Capability = {
  kind: "function",
  name: "public.rr_installation_inventory_advance(text,text,bigint)",
  privilege: "EXECUTE",
};
const gitlabInventory: Capability = {
  kind: "function",
  name: "public.rr_gitlab_inventory_apply(text,text,text,timestamp without time zone,jsonb,jsonb)",
  privilege: "EXECUTE",
};
const gitlabReviewEvidence: Capability = {
  kind: "function",
  name: "public.rr_gitlab_review_evidence(text,text[])",
  privilege: "EXECUTE",
};
const gitlabReviewEvidenceV2: Capability = {
  kind: "function",
  name: "public.rr_gitlab_review_evidence_v2(text,text[])",
  privilege: "EXECUTE",
};
const gitlabSavedObservationRead: Capability = {
  kind: "function",
  name: "public.rr_gitlab_saved_observation_read(text,text,text,text)",
  privilege: "EXECUTE",
};
const scmIdentityReads: Capability = {
  kind: "table",
  name: 'public."ScmRepositoryIdentity"',
  privilege: "SELECT",
  tableLevel: true,
};
const repositoryBindingReads: Capability = {
  kind: "table",
  name: 'public."RepositoryConnection"',
  privilege: "SELECT",
  tableLevel: true,
};
const resolution: Capability = {
  kind: "function",
  name: "public.rr_review_resolution_repository_lock(text,text)",
  privilege: "EXECUTE",
};
const removal: Capability = {
  kind: "function",
  name: "public.rr_removed_installation_unselect_repositories(text)",
  privilege: "EXECUTE",
};
const repositoryWebhook: Capability = {
  kind: "function",
  name: "public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)",
  privilege: "EXECUTE",
};
const helperOwnerPrivileges = [
  inventory,
  gitlabInventory,
  resolution,
  removal,
  repositoryWebhook,
].map<Capability>((helper) => ({
  kind: "function_owner",
  name: helper.name,
  privilege: "USAGE",
  forbidden: true,
}));

function repositoryColumns(
  privilege: "SELECT" | "INSERT" | "UPDATE",
  columns: readonly string[],
): Capability[] {
  return columns.map<Capability>((column) => ({
    kind: "column",
    name: 'public."RepositoryConnection"',
    column,
    privilege,
  }));
}

const repositoryWebhookReads: readonly Capability[] = [
  ...repositoryColumns("SELECT", [
    "githubRepositoryId",
    "id",
    "workspaceId",
    "installationId",
    "defaultBranch",
    "fullName",
    "lastSyncedAt",
    "selected",
    "scmRepositoryIdentityId",
  ]),
  {
    kind: "column",
    name: 'public."GitHubInstallation"',
    column: "id",
    privilege: "SELECT",
  },
  {
    kind: "column",
    name: 'public."GitHubInstallation"',
    column: "githubInstallationId",
    privilege: "SELECT",
  },
];

const worker: readonly Capability[] = [
  schema,
  { kind: "table", name: 'public."RepositoryConnection"', privilege: "INSERT" },
  { kind: "table", name: 'public."RepositoryConnection"', privilege: "UPDATE" },
  ...repositoryColumns("INSERT", [
    "id",
    "workspaceId",
    "provider",
    "sourceBaseUrl",
    "externalRepositoryId",
    "installationId",
    "githubRepositoryId",
    "owner",
    "name",
    "fullName",
    "defaultBranch",
    "visibility",
    "selected",
    "archived",
    "stargazersCount",
    "setupStatus",
    "inventoryGeneration",
    "lifecycleResolutionMode",
    "lifecycleResolutionActivationVersion",
    "lastSyncedAt",
    "createdAt",
    "updatedAt",
  ]),
  ...repositoryColumns("UPDATE", [
    "workspaceId",
    "provider",
    "sourceBaseUrl",
    "externalRepositoryId",
    "installationId",
    "owner",
    "name",
    "fullName",
    "defaultBranch",
    "visibility",
    "archived",
    "stargazersCount",
    "selected",
    "lastSyncedAt",
    "inventoryGeneration",
    "updatedAt",
    "scmRepositoryIdentityId",
  ]),
  {
    kind: "sequence",
    name: 'public."RepositoryInventoryGeneration"',
    privilege: "USAGE",
  },
  { kind: "table", name: 'public."OutboxEvent"', privilege: "UPDATE" },
  {
    kind: "table",
    name: 'public."ReviewStatisticsReviewFact"',
    privilege: "INSERT",
  },
  {
    kind: "table",
    name: 'public."ReviewStatisticsIssueFact"',
    privilege: "INSERT",
  },
  inventory,
];
export const requiredPrivileges: Readonly<
  Record<RuntimeRole, readonly Capability[]>
> = Object.freeze({
  reviewrouter_web: [
    schema,
    repositoryBindingReads,
    scmIdentityReads,
    ...["GitHubInstallation", "GitLabInstallation"].map<Capability>(
      (table) => ({
        kind: "table",
        name: `public."${table}"`,
        privilege: "SELECT",
        tableLevel: true,
      }),
    ),
    gitlabReviewEvidence,
    gitlabReviewEvidenceV2,
    gitlabSavedObservationRead,
    gitlabInventory,
    ...helperOwnerPrivileges,
    ...(["INSERT", "UPDATE", "DELETE"] as const).map<Capability>(
      (privilege) => ({
        kind: "table",
        name: 'public."RepositoryConnection"',
        privilege,
        ...(privilege === "DELETE" && { tableLevel: true }),
        forbidden: true,
      }),
    ),
  ],
  reviewrouter_worker: [
    ...worker,
    repositoryBindingReads,
    scmIdentityReads,
    { ...gitlabReviewEvidence, forbidden: true },
    { ...gitlabReviewEvidenceV2, forbidden: true },
    { ...gitlabSavedObservationRead, forbidden: true },
    ...(["INSERT", "UPDATE", "DELETE"] as const).map<Capability>(
      (privilege) => ({
        kind: "table",
        name: 'public."RepositoryConnection"',
        privilege,
        tableLevel: true,
        forbidden: true,
      }),
    ),
    ...helperOwnerPrivileges,
    { ...gitlabInventory, forbidden: true },
    {
      kind: "role",
      name: "reviewrouter_api",
      privilege: "MEMBER",
      forbidden: true,
    },
    resolution,
    { ...removal, forbidden: true },
    { ...repositoryWebhook, forbidden: true },
    {
      kind: "table",
      name: 'public."GitHubInstallation"',
      privilege: "UPDATE",
      forbidden: true,
    },
  ],
  reviewrouter_api: [
    schema,
    { ...gitlabReviewEvidence, forbidden: true },
    { ...gitlabReviewEvidenceV2, forbidden: true },
    { ...gitlabSavedObservationRead, forbidden: true },
    ...repositoryWebhookReads,
    ...helperOwnerPrivileges,
    { ...gitlabInventory, forbidden: true },
    {
      kind: "role",
      name: "reviewrouter_worker",
      privilege: "MEMBER",
      forbidden: true,
    },
    resolution,
    removal,
    repositoryWebhook,
    { ...inventory, forbidden: true },
    {
      kind: "table",
      name: 'public."RepositoryConnection"',
      privilege: "UPDATE",
      forbidden: true,
    },
  ],
  // A standalone owner legitimately retains direct writes. All application paths
  // still need the adopted helper signatures and effective EXECUTE.
  reviewrouter: [
    ...worker,
    gitlabInventory,
    ...repositoryWebhookReads,
    resolution,
    removal,
    repositoryWebhook,
  ],
});

// Historical evidence stays red even after a later processed sync. Only fixed
// event categories are projected; arbitrary persisted type/message text is not.
export const permissionDeadLetterQuery = `select
  case when type in ('installation.sync_requested',
    'github.pull_request.review_request_ingress', 'conflict_review.detection_requested')
    then type else 'other' end as type,
  count(*)::int as count,
  to_char(max("deadLetteredAt"), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as latest
  from public."OutboxEvent"
  where status = 'dead_letter'
    and "deadLetteredAt" > (now() at time zone 'UTC') - interval '7 days'
    and ("lastErrorCode" = 'db_permission_denied'
      or "safeLastErrorSummary" ilike '%permission denied%'
      or "safeLastErrorSummary" ilike '%42501%')
  group by 1 order by 1`;

function emptyReport(): PrivilegeReport {
  return {
    contract: "review-runtime-acl-v1",
    role: null,
    currentPrivileges: { status: "not_checked", checked: 0, failures: [] },
    historicalPermissionFailures: { status: "not_checked", groups: [] },
  };
}

async function probe(
  client: Client,
  item: Capability,
): Promise<CapabilityFailure | null> {
  // SQL fragments come only from the fixed capability kind, never caller data.
  const resolver =
    item.kind === "schema"
      ? "to_regnamespace"
      : item.kind === "function" || item.kind === "function_owner"
        ? "to_regprocedure"
        : item.kind === "role"
          ? "to_regrole"
          : "to_regclass";
  const predicate =
    item.kind === "schema"
      ? "has_schema_privilege"
      : item.kind === "function"
        ? "has_function_privilege"
        : item.kind === "sequence"
          ? "has_sequence_privilege"
          : item.kind === "role"
            ? "pg_has_role"
            : item.kind === "table" && item.tableLevel
              ? "has_table_privilege"
              : "has_any_column_privilege";
  const result =
    item.kind === "column"
      ? await client.query<{ present: boolean; allowed: boolean }>(
          `
      select a.attnum is not null as present,
        case when a.attnum is null then false
          else pg_catalog.has_column_privilege(current_user, a.attrelid, a.attnum, $3) end as allowed
      from (select pg_catalog.to_regclass($1) as target) p
      left join pg_catalog.pg_attribute a on a.attrelid = p.target
        and a.attname = $2 and a.attnum > 0 and not a.attisdropped`,
          [item.name, item.column, item.privilege],
        )
      : item.kind === "function_owner"
        ? await client.query<{ present: boolean; allowed: boolean }>(
            `
      select owner.oid is not null as present,
        case when owner.oid is null then false else exists (
          select 1 from pg_catalog.pg_roles reachable
          where pg_catalog.pg_has_role(session_user, reachable.oid, 'SET')
            and pg_catalog.pg_has_role(reachable.oid, owner.proowner, $2)
        ) end as allowed
      from (select pg_catalog.to_regprocedure($1) as target) p
      left join pg_catalog.pg_proc owner on owner.oid = p.target`,
            [item.name, item.privilege],
          )
        : await client.query<{ present: boolean; allowed: boolean }>(
            `
      select target is not null as present,
        case when target is null then false
          else pg_catalog.${predicate}(${item.kind === "role" ? "session_user" : "current_user"}, target, $2) end as allowed
      from (select pg_catalog.${resolver}($1) as target) p`,
            [item.name, item.privilege],
          );
  const row = result.rows[0];
  if (
    !row ||
    typeof row.present !== "boolean" ||
    typeof row.allowed !== "boolean"
  )
    throw new Error("invalid_probe");
  const code = !row.present
    ? "missing_capability"
    : item.forbidden
      ? row.allowed
        ? "unexpected_authority"
        : null
      : row.allowed
        ? null
        : "permission_missing";
  return code
    ? {
        code,
        capability:
          item.name +
          (item.kind === "function_owner"
            ? ".owner"
            : item.column
              ? "." + item.column
              : ""),
        privilege: item.privilege,
      }
    : null;
}

export function reportPassed(report: PrivilegeReport): boolean {
  return (
    !report.failure &&
    report.currentPrivileges.status === "pass" &&
    report.historicalPermissionFailures.status === "clear"
  );
}

export async function checkRuntimePrivileges(
  client: Client,
  expectedRole?: string,
): Promise<PrivilegeReport> {
  const report = emptyReport();
  let phase: CheckFailure = "connection_failed";
  let transactionOpen = false;
  try {
    // Socket errors can be emitted before a pending query rejects. Never inspect
    // the driver event argument, and retain this listener through client.end().
    client.on("error", () => {
      report.failure ??= phase;
    });
    await client.connect();
    phase = "query_failed";
    const identity = (
      await client.query<{ role: string; login: string }>(
        "select current_user as role, session_user as login",
      )
    ).rows[0];
    const current = identity?.role;
    if (
      typeof current !== "string" ||
      !Object.hasOwn(requiredPrivileges, current)
    ) {
      report.failure ??= "unknown_role";
      return report;
    }
    report.role = current as RuntimeRole;
    if (
      identity?.login !== current ||
      (expectedRole && current !== expectedRole)
    ) {
      report.failure ??= "role_mismatch";
      return report;
    }
    // Join the mutex held by cooperating canonical grant and post-ACL writers.
    // Catalog ACL checks do not use a REPEATABLE READ transaction snapshot.
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY");
    transactionOpen = true;
    // Bound the whole PostgreSQL 17+ critical section below the writer's
    // five-second budget. Restart a longer timer active at transaction start.
    await client.query(
      "SET LOCAL transaction_timeout = 0; SET LOCAL transaction_timeout = '3000ms'",
    );
    const aclLock = await client.query<{ acquired: boolean }>(
      "select pg_catalog.pg_try_advisory_xact_lock_shared(1381126735, 1129271120) as acquired",
    );
    const acquired = aclLock.rows[0]?.acquired;
    if (typeof acquired !== "boolean") throw new Error("invalid_acl_lock");
    if (!acquired) {
      report.failure ??= "acl_change_in_progress";
      return report;
    }
    for (const requirement of requiredPrivileges[report.role]) {
      const failure = await probe(client, requirement);
      report.currentPrivileges.checked++;
      if (failure) report.currentPrivileges.failures.push(failure);
      // EXECUTE alone cannot authorize a call without schema USAGE. Avoid
      // resolving inaccessible objects or claiming their history was checked.
      if (failure && requirement.kind === "schema") {
        report.currentPrivileges.status = "fail";
        return report;
      }
    }
    report.currentPrivileges.status = report.currentPrivileges.failures.length
      ? "fail"
      : "pass";
    const historical = await client.query<HistoricalFailure>(
      permissionDeadLetterQuery,
    );
    for (const row of historical.rows) {
      if (
        ![
          "installation.sync_requested",
          "github.pull_request.review_request_ingress",
          "conflict_review.detection_requested",
          "other",
        ].includes(row.type) ||
        !Number.isSafeInteger(row.count) ||
        row.count < 1 ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(row.latest)
      )
        throw new Error("invalid_history");
    }
    report.historicalPermissionFailures = {
      status: historical.rows.length ? "unresolved" : "clear",
      groups: historical.rows.map(({ type, count, latest }) => ({
        type,
        count,
        latest,
      })),
    };
  } catch {
    // pg messages can contain connection details, SQL and server/private text.
    report.failure ??= phase;
  } finally {
    phase = "cleanup_failed";
    if (transactionOpen) {
      try {
        await client.query("ROLLBACK");
      } catch {
        report.failure ??= "cleanup_failed";
      }
    }
    try {
      await client.end();
    } catch {
      report.failure ??= "cleanup_failed";
    }
  }
  return report;
}

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error(
      JSON.stringify({ ...emptyReport(), failure: "database_url_required" }),
    );
    process.exitCode = 2;
    return;
  }
  let report: PrivilegeReport;
  try {
    const client = new pg.Client({
      connectionString,
      connectionTimeoutMillis: 10_000,
      query_timeout: 15_000,
    });
    report = await checkRuntimePrivileges(
      client,
      process.env.REVIEW_ROUTER_EXPECT_DB_ROLE,
    );
  } catch {
    report = { ...emptyReport(), failure: "connection_failed" };
  }
  console.log(JSON.stringify(report));
  process.exitCode = reportPassed(report) ? 0 : 1;
}

if (
  process.argv[1] === "-" ||
  (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
)
  await main();
