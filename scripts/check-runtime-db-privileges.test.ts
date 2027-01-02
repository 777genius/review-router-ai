import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  OutboxHandlerError,
  safeOutboxErrorSummary,
} from "../packages/features/outbox/src/domain/outbox-event";
import {
  permissionDeadLetterQuery,
  reportPassed,
  type PrivilegeReport,
} from "./check-runtime-db-privileges";

const root = fileURLToPath(new URL("../", import.meta.url));
mkdirSync(join(root, "tmp"), { recursive: true });
const scratch = mkdtempSync(join(root, "tmp/privilege-stdin-"));
const preload = join(scratch, "preload.mjs");
const canary = "PRIVATE_PG_CREDENTIAL_AND_QUERY";
writeFileSync(
  preload,
  `import pg from "pg";
import { EventEmitter } from "node:events";
const f = JSON.parse(process.env.RR_PRIVILEGE_FIXTURE);
let probes = 0, historyReads = 0, closed = false;
const secret = "PRIVATE_PG_CREDENTIAL_AND_QUERY";
pg.Client = class extends EventEmitter {
  constructor() { super(); if (f.constructorFailure) throw new Error(secret); }
  async emitAt(phase) {
    if (this.emitted || f.emitErrorPhase !== phase) return;
    this.emitted = true;
    await new Promise((resolve) => setImmediate(() => {
      this.emit("error", new Error(secret));
      resolve();
    }));
  }
  async connect() {
    await this.emitAt("connect");
    if (f.connectFailure) throw new Error(secret);
  }
  async query(sql, parameters) {
    if (sql === "ROLLBACK") {
      await this.emitAt("rollback");
      if (f.rollbackFailure) throw new Error(secret);
      return { rows: [] };
    }
    await this.emitAt("query");
    if (sql.startsWith("BEGIN ") || sql === "SET LOCAL transaction_timeout = 0; SET LOCAL transaction_timeout = '3000ms'") return { rows: [] };
    if (sql.includes("pg_try_advisory_xact_lock_shared")) {
      return { rows: [{ acquired: f.invalidAclLock ? null : !f.aclBusy }] };
    }
    if (sql === "select current_user as role, session_user as login") return { rows: [{ role: f.role, login: f.login ?? f.role }] };
    if (sql.includes('from public."OutboxEvent"')) {
      historyReads++;
      if (f.unreadableOutbox) throw new Error(secret);
      return { rows: f.history || [] };
    }
    if (sql.includes("as present")) {
      probes++;
      const name = parameters[0];
      const privilege = parameters.at(-1);
      const owner = sql.includes("from pg_catalog.pg_roles reachable");
      const peer = sql.includes("pg_catalog.to_regrole");
      const wholeTable = sql.includes("pg_catalog.has_table_privilege(");
      let allowed;
      if (owner) allowed = f.reachableHelperOwner === name;
      else if (peer) allowed = f.peerMembership === name;
      else if (wholeTable) allowed = privilege === "SELECT" ? f.missingPermission !== name : f.tableAuthority === privilege;
      else {
        allowed = !((["reviewrouter_api", "reviewrouter_worker"].includes(f.role) && (name.includes("rr_gitlab_inventory_apply") || name.includes("rr_gitlab_review_evidence") || name.includes("rr_gitlab_saved_observation_read"))) ||
          (f.role === "reviewrouter_web" && name === 'public."RepositoryConnection"') ||
          (f.role === "reviewrouter_api" && ((name === 'public."RepositoryConnection"' && privilege === "UPDATE") || name.includes("rr_installation_inventory_advance"))) ||
          (f.role === "reviewrouter_worker" && ((name === 'public."GitHubInstallation"' && privilege === "UPDATE") || name.includes("rr_removed_installation_unselect_repositories") || name.includes("rr_repository_webhook_apply"))));
        if (f.missingPermission === name || f.missingReadColumn === name + "." + parameters[1]) allowed = false;
        if (f.excessAuthority === name) allowed = true;
      }
      return { rows: [{ present: f.missingCapability !== name, allowed }] };
    }
    throw new Error(secret);
  }
  async end() {
    closed = true;
    await this.emitAt("end");
    if (f.closeFailure) throw new Error(secret);
  }
};
process.on("exit", () => console.log("FIXTURE:" + JSON.stringify({ probes, historyReads, closed })));
`,
);
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Fixture = {
  role?: string;
  login?: string;
  expectedRole?: string;
  databaseUrl?: string;
  missingCapability?: string;
  missingPermission?: string;
  excessAuthority?: string;
  reachableHelperOwner?: string;
  peerMembership?: string;
  tableAuthority?: "INSERT" | "UPDATE" | "DELETE";
  missingReadColumn?: string;
  constructorFailure?: boolean;
  connectFailure?: boolean;
  closeFailure?: boolean;
  rollbackFailure?: boolean;
  aclBusy?: boolean;
  invalidAclLock?: boolean;
  emitErrorPhase?: "connect" | "query" | "rollback" | "end";
  unreadableOutbox?: boolean;
  history?: Array<{
    type: string;
    count: number;
    latest: string;
    private?: string;
  }>;
};
function runCheck(input: Fixture = {}, transport: "stdin" | "file" = "stdin") {
  const artifact = readFileSync(
    join(root, "scripts/check-runtime-db-privileges.mjs"),
    "utf8",
  );
  const standalone = join(scratch, "verifier with spaces.mjs");
  if (transport === "file") writeFileSync(standalone, artifact);
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      preload,
      ...(transport === "file" ? [standalone] : ["--input-type=module", "-"]),
    ],
    {
      cwd: scratch,
      // Exactly the legacy release transport: only the generated file's bytes.
      input: transport === "stdin" ? artifact : "",
      encoding: "utf8",
      timeout: 10_000,
      env: {
        ...process.env,
        DATABASE_URL:
          input.databaseUrl ?? "postgresql://fixture@localhost/fixture",
        REVIEW_ROUTER_EXPECT_DB_ROLE: input.expectedRole ?? "",
        RR_PRIVILEGE_FIXTURE: JSON.stringify({
          role: "reviewrouter_worker",
          ...input,
        }),
      },
    },
  );
  const lines = (result.stdout + "\n" + result.stderr).split("\n");
  const report = JSON.parse(
    lines.find((line) => line.startsWith('{"contract":')) ?? "null",
  ) as PrivilegeReport | null;
  const state = JSON.parse(
    lines.find((line) => line.startsWith("FIXTURE:"))?.slice(8) ?? "null",
  ) as { probes: number; historyReads: number; closed: boolean } | null;
  return { ...result, report, state };
}

describe("runtime capability verifier stdin contract", () => {
  it("runs the standalone artifact from a path requiring URL encoding", () => {
    const result = runCheck({}, "file");
    expect(result.status, result.stderr).toBe(0);
    expect(result.report?.currentPrivileges.status).toBe("pass");
    expect(result.state).toEqual({ probes: 66, historyReads: 1, closed: true });
  });

  it.each(["reviewrouter_web", "reviewrouter_worker"] as const)(
    "requires the existing SCM identity SELECT for %s",
    (role) => {
      const result = runCheck({
        role,
        missingPermission: 'public."ScmRepositoryIdentity"',
      });
      expect(result.report?.currentPrivileges.status).toBe("fail");
      expect(result.report?.currentPrivileges.failures).toContainEqual({
        code: "permission_missing",
        capability: 'public."ScmRepositoryIdentity"',
        privilege: "SELECT",
      });
    },
  );

  it("matches the artifact emitted by the pinned TypeScript compiler", () => {
    const result = spawnSync(
      process.execPath,
      ["scripts/check-runtime-db-privileges.generate.ts", "--check"],
      { cwd: root, encoding: "utf8", timeout: 60_000 },
    );
    expect(result.status, result.stderr + result.stdout).toBe(0);
  }, 65_000);

  it.each([
    ["reviewrouter_web", 17],
    ["reviewrouter_worker", 66],
    ["reviewrouter_api", 27],
    ["reviewrouter", 62],
  ] as const)(
    "accepts the adopted capabilities for %s from another working directory",
    (role, checked) => {
      const result = runCheck({ role });
      expect(result.status, result.stderr).toBe(0);
      expect(result.report?.role).toBe(role);
      expect(result.report?.currentPrivileges).toMatchObject({
        status: "pass",
        checked,
        failures: [],
      });
      expect(result.report?.historicalPermissionFailures).toEqual({
        status: "clear",
        groups: [],
      });
      expect(result.state).toEqual({
        probes: checked,
        historyReads: 1,
        closed: true,
      });
    },
  );

  it.each(["reviewrouter_worker", "reviewrouter_api", "reviewrouter"])(
    "requires public schema USAGE before object/history probes for %s",
    (role) => {
      const result = runCheck({ role, missingPermission: "public" });
      expect(result.status).toBe(1);
      expect(result.report?.currentPrivileges).toEqual({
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
      expect(result.report?.historicalPermissionFailures.status).toBe(
        "not_checked",
      );
      expect(result.state).toEqual({
        probes: 1,
        historyReads: 0,
        closed: true,
      });
    },
  );

  const inventory =
    "public.rr_installation_inventory_advance(text,text,bigint)";
  const repositoryWebhook =
    "public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)";
  it.each([
    [
      {
        role: "reviewrouter_web",
        missingPermission:
          "public.rr_gitlab_saved_observation_read(text,text,text,text)",
      },
      "permission_missing",
    ],
    [
      {
        role: "reviewrouter_api",
        excessAuthority:
          "public.rr_gitlab_saved_observation_read(text,text,text,text)",
      },
      "unexpected_authority",
    ],
    [
      {
        role: "reviewrouter_worker",
        excessAuthority:
          "public.rr_gitlab_saved_observation_read(text,text,text,text)",
      },
      "unexpected_authority",
    ],
    [
      {
        role: "reviewrouter_web",
        missingPermission: "public.rr_gitlab_review_evidence_v2(text,text[])",
      },
      "permission_missing",
    ],
    [
      {
        role: "reviewrouter_api",
        excessAuthority: "public.rr_gitlab_review_evidence_v2(text,text[])",
      },
      "unexpected_authority",
    ],
    [
      {
        role: "reviewrouter_worker",
        excessAuthority: "public.rr_gitlab_review_evidence_v2(text,text[])",
      },
      "unexpected_authority",
    ],
    [{ missingCapability: inventory }, "missing_capability"],
    [{ missingPermission: inventory }, "permission_missing"],
    [
      { role: "reviewrouter_api", missingCapability: repositoryWebhook },
      "missing_capability",
    ],
    [
      { role: "reviewrouter_api", missingPermission: repositoryWebhook },
      "permission_missing",
    ],
    [{ excessAuthority: repositoryWebhook }, "unexpected_authority"],
    [
      {
        missingPermission:
          "public.rr_review_resolution_repository_lock(text,text)",
      },
      "permission_missing",
    ],
    [
      {
        role: "reviewrouter_api",
        excessAuthority: 'public."RepositoryConnection"',
      },
      "unexpected_authority",
    ],
    [
      { excessAuthority: 'public."GitHubInstallation"' },
      "unexpected_authority",
    ],
    [
      { role: "reviewrouter_api", excessAuthority: inventory },
      "unexpected_authority",
    ],
    [
      {
        excessAuthority:
          "public.rr_removed_installation_unselect_repositories(text)",
      },
      "unexpected_authority",
    ],
  ] as const)("distinguishes a failed runtime contract: %s", (input, code) => {
    const result = runCheck(input);
    expect(result.status).toBe(1);
    expect(result.report?.currentPrivileges.status).toBe("fail");
    expect(result.report?.currentPrivileges.failures).toEqual(
      Array.from({ length: "missingCapability" in input ? 2 : 1 }, () =>
        expect.objectContaining({ code }),
      ),
    );
    expect(result.report?.historicalPermissionFailures.status).toBe("clear");
  });

  it.each(["reviewrouter_api", "reviewrouter_worker"] as const)(
    "rejects reachable helper owner authority for %s",
    (role) => {
      const result = runCheck({
        role,
        reachableHelperOwner: repositoryWebhook,
      });
      expect(result.status).toBe(1);
      expect(result.report?.currentPrivileges.failures).toEqual([
        {
          code: "unexpected_authority",
          capability: repositoryWebhook + ".owner",
          privilege: "USAGE",
        },
      ]);
      expect(result.stdout + result.stderr).not.toContain(canary);
    },
  );

  it.each([
    ["reviewrouter_api", "reviewrouter_worker"],
    ["reviewrouter_worker", "reviewrouter_api"],
  ] as const)("rejects %s membership in %s", (role, peerMembership) => {
    const result = runCheck({ role, peerMembership });
    expect(result.status).toBe(1);
    expect(result.report?.currentPrivileges.failures).toEqual([
      {
        code: "unexpected_authority",
        capability: peerMembership,
        privilege: "MEMBER",
      },
    ]);
  });

  it.each(["INSERT", "UPDATE", "DELETE"] as const)(
    "rejects worker table-wide %s without losing column checks",
    (tableAuthority) => {
      const result = runCheck({ tableAuthority });
      expect(result.status).toBe(1);
      expect(result.report?.currentPrivileges.failures).toEqual([
        {
          code: "unexpected_authority",
          capability: 'public."RepositoryConnection"',
          privilege: tableAuthority,
        },
      ]);
    },
  );

  it.each([
    'public."RepositoryConnection".githubRepositoryId',
    'public."GitHubInstallation".githubInstallationId',
  ])("requires API binding lookup SELECT for %s", (missingReadColumn) => {
    const result = runCheck({ role: "reviewrouter_api", missingReadColumn });
    expect(result.status).toBe(1);
    expect(result.report?.currentPrivileges.failures).toEqual([
      {
        code: "permission_missing",
        capability: missingReadColumn,
        privilege: "SELECT",
      },
    ]);
  });

  it.each([
    [{ expectedRole: "reviewrouter_api" }, "role_mismatch"],
    [{ role: "reviewrouter", login: "reviewrouter_api" }, "role_mismatch"],
    [{ role: "reviewrouter_api", login: "reviewrouter" }, "role_mismatch"],
    [{ role: "unqualified_runtime" }, "unknown_role"],
  ] as const)(
    "refuses the wrong role before capability/history probes",
    (input, failure) => {
      const result = runCheck(input);
      expect(result.status).toBe(1);
      expect(result.report?.failure).toBe(failure);
      expect(result.state).toEqual({
        probes: 0,
        historyReads: 0,
        closed: true,
      });
    },
  );

  it("keeps current-clean and historical-unresolved separate and nonzero", () => {
    const result = runCheck({
      history: [
        {
          type: "installation.sync_requested",
          count: 3,
          latest: "2026-11-29T12:00:00.000Z",
        },
      ],
    });
    expect(result.status).toBe(1);
    expect(result.report?.currentPrivileges.status).toBe("pass");
    expect(result.report?.historicalPermissionFailures.status).toBe(
      "unresolved",
    );
    expect(reportPassed(result.report!)).toBe(false);
  });

  it("does not project unexpected database attributes", () => {
    const result = runCheck({
      history: [
        {
          type: "other",
          count: 1,
          latest: "2026-11-29T12:00:00.000Z",
          private: canary,
        },
      ],
    });
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).not.toContain(canary);
  });

  it.each([
    [{ constructorFailure: true }, "connection_failed", false],
    [{ connectFailure: true }, "connection_failed", true],
    [{ unreadableOutbox: true }, "query_failed", true],
    [{ closeFailure: true }, "cleanup_failed", true],
    [{ rollbackFailure: true }, "cleanup_failed", true],
    [{ invalidAclLock: true }, "query_failed", true],
    [{ connectFailure: true, closeFailure: true }, "connection_failed", true],
  ] as const)(
    "reports failures safely and attempts cleanup",
    (input, failure, closed) => {
      const result = runCheck(input);
      expect(result.status).toBe(1);
      expect(result.report?.failure).toBe(failure);
      expect(result.state?.closed).toBe(closed);
      expect(result.stdout + result.stderr).not.toContain(canary);
    },
  );

  it.each([
    ["connect", "connection_failed"],
    ["query", "query_failed"],
    ["rollback", "cleanup_failed"],
    ["end", "cleanup_failed"],
  ] as const)(
    "redacts an asynchronously emitted client error during %s",
    (emitErrorPhase, failure) => {
      const result = runCheck({ emitErrorPhase });
      expect(result.status).toBe(1);
      expect(result.report?.failure).toBe(failure);
      expect(result.state?.closed).toBe(true);
      expect(result.stdout + result.stderr).not.toContain(canary);
    },
  );

  it.each([
    { emitErrorPhase: "connect", role: "unknown_privilege_test" },
    { emitErrorPhase: "connect", expectedRole: "reviewrouter_api" },
    { emitErrorPhase: "connect", aclBusy: true, closeFailure: true },
  ] as const)(
    "retains a client error before later guards or cleanup",
    (input) => {
      const result = runCheck(input);
      expect(result.status).toBe(1);
      expect(result.report?.failure).toBe("connection_failed");
      expect(result.state?.closed).toBe(true);
      expect(result.stdout + result.stderr).not.toContain(canary);
    },
  );

  it("refuses an active ACL writer before capability or history probes", () => {
    const result = runCheck({ aclBusy: true });
    expect(result.status).toBe(1);
    expect(result.report?.failure).toBe("acl_change_in_progress");
    expect(result.report?.currentPrivileges.status).toBe("not_checked");
    expect(result.report?.historicalPermissionFailures.status).toBe(
      "not_checked",
    );
    expect(result.state).toEqual({
      probes: 0,
      historyReads: 0,
      closed: true,
    });
  });

  it("refuses a missing database URL without creating a connection", () => {
    const result = runCheck({ databaseUrl: "" });
    expect(result.status).toBe(2);
    expect(result.report?.failure).toBe("database_url_required");
    expect(result.state).toEqual({ probes: 0, historyReads: 0, closed: false });
  });

  it("does not expose malformed history data or silently drop unreadable history", () => {
    const result = runCheck({
      history: [{ type: canary, count: 1, latest: canary }],
    });
    expect(result.status).toBe(1);
    expect(result.report?.failure).toBe("query_failed");
    expect(result.report?.historicalPermissionFailures.status).toBe(
      "not_checked",
    );
    expect(result.stdout + result.stderr).not.toContain(canary);
  });
});

describe("persisted permission-error compatibility", () => {
  it("retains current and legacy seven-day evidence, with UTC timestamp comparison", () => {
    expect(permissionDeadLetterQuery).toContain(
      "(now() at time zone 'UTC') - interval '7 days'",
    );
    expect(permissionDeadLetterQuery).toContain(
      "\"lastErrorCode\" = 'db_permission_denied'",
    );
    expect(permissionDeadLetterQuery).toContain("ilike '%permission denied%'");
    expect(permissionDeadLetterQuery).toContain("ilike '%42501%'");
    expect(permissionDeadLetterQuery).not.toContain("processedAt");
  });
  it.each([
    Object.assign(
      new Error("permission denied for table RepositoryConnection: private"),
      { code: "42501" },
    ),
    Object.assign(new Error("private"), {
      code: "P2010",
      meta: { code: "42501" },
    }),
    Object.assign(new Error("private"), { cause: { code: "42501" } }),
    new Error("permission denied for schema private_tenant"),
    new Error("Raw query failed. Code: `42501`. Message: secret"),
    new Error("SQLSTATE 42501: database operation denied"),
  ])(
    "retains the safe persisted database-permission classification",
    (error) => {
      expect(safeOutboxErrorSummary(error)).toMatchObject({
        code: "db_permission_denied",
        summary: "outbox_database_permission_denied",
        retryable: true,
      });
    },
  );
  it("preserves permanent failures and distinguishes provider denials", () => {
    expect(
      safeOutboxErrorSummary(
        new OutboxHandlerError(
          "permission denied for relation ReviewEvidence",
          "denied",
          false,
        ),
      ),
    ).toEqual({
      code: "db_permission_denied",
      summary: "outbox_database_permission_denied",
      retryable: false,
    });
    expect(
      safeOutboxErrorSummary(new Error("GitHub permission denied")),
    ).toEqual({
      code: "handler_error",
      summary: "outbox_handler_failure",
      retryable: true,
    });
  });
});
