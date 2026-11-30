/**
 * Own the real PostgreSQL GitLab consent suite and its closed public summary.
 * Raw Vitest output stays private. Named cases, complete process settlement and
 * the entire before/after database catalog are mandatory; skips cannot qualify.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { SourceFile } from "./actual-web-source.ts";

const suites = [
  {
    path: "packages/features/auth/src/tests/gitlab-connection.postgres.test.ts",
    cases: [
      "GitLab product consent on PostgreSQL stages encrypted consent before explicit confirmation without changing identity or workspace history",
      "GitLab product consent on PostgreSQL cancels a staged reconnect without changing the established inventory grant or sign-in",
      "GitLab product consent on PostgreSQL refuses a concurrently established unscoped native association without reassigning a User",
      "GitLab product consent on PostgreSQL refuses a concurrently established other-instance native association without reassigning a User",
      "GitLab product consent on PostgreSQL refuses a concurrently established other-user native association without reassigning a User",
      "GitLab product consent on PostgreSQL reserves an existing product owner against a later native sign-in instead of creating or merging a User",
      "GitLab product consent on PostgreSQL claims the one-use state before exchange and never retries an ambiguous consumed code",
      "GitLab product consent on PostgreSQL binds setup to the selected session, workspace, projects and inventory revision, then erases it after one attempt",
      "GitLab product consent on PostgreSQL preserves inventory across local logout and a fresh login while erasing session-bound setup",
      "GitLab product consent on PostgreSQL erases expired setup and staged secrets through the bounded retained worker owner",
      "GitLab product consent on PostgreSQL rejects broad or renewable setup/inventory credentials at the SQL boundary",
      "GitLab product consent on PostgreSQL abandons only the current session-bound setup revision and retains read-only inventory",
      "GitLab product consent on PostgreSQL erases consumed setup after an ambiguous external failure even if the original session proof has expired",
    ],
  },
  {
    path: "packages/features/auth/src/tests/gitlab-connection-races.postgres.test.ts",
    cases: [
      "GitLab product consent races on PostgreSQL admits one claimant when the same callback arrives concurrently",
      "GitLab product consent races on PostgreSQL serializes refresh before external rotation and rejects the old credential generation after commit",
      "GitLab product consent races on PostgreSQL does not resurrect a disconnected inventory grant from a late refresh response",
      "GitLab product consent races on PostgreSQL erases an ambiguous consumed refresh and cannot erase a later explicit reconnect",
      "GitLab product consent races on PostgreSQL fences a staged reconnect when disconnect advances the durable revision",
      "GitLab product consent races on PostgreSQL denies a configured-consumer mismatch through the selected central session owner before preparing consent",
      "GitLab product consent races on PostgreSQL copies the actor, Date, issued generation and selected project IDs before a real User-row lock wait",
      "GitLab product consent races on PostgreSQL refuses an expired original live proof after a real lock wait even when a later principal read is fresh",
      "GitLab product consent races on PostgreSQL uses the local lifecycle generation as an additional denial before a previously accepted inventory lease",
    ],
  },
];

type Phase = (
  name: string,
  executable: string,
  args: readonly string[],
  directory: string,
  budgetMs?: number,
  environment?: NodeJS.ProcessEnv,
  privateOutput?: boolean,
) => Promise<string>;

interface GitLabPostgresOwner {
  readonly root: string;
  readonly temporary: string;
  readonly pnpm: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly sourceFiles: readonly SourceFile[];
  readonly phase: Phase;
  readonly readDatabases: (phase: string) => Promise<string>;
  readonly observeDatabase: (value: unknown) => void;
  readonly retainSummary: (value: Record<string, unknown>) => void;
}

function record(value: unknown): Record<string, unknown> {
  assert.ok(
    value !== null && typeof value === "object" && !Array.isArray(value),
  );
  return value as Record<string, unknown>;
}

/** Observe both real suites without exporting test messages, pipes or SQL. */
async function observeReport(
  root: string,
  target: string,
  summary: Record<string, unknown>,
): Promise<void> {
  assert.equal(await realpath(target), target);
  const metadata = await lstat(target);
  assert.ok(
    metadata.isFile() && metadata.size > 0 && metadata.size <= 4_194_304,
  );
  const bytes = await readFile(target);
  assert.equal(bytes.length, metadata.size);
  summary.rawReport = {
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  const report = record(JSON.parse(bytes.toString("utf8")));
  assert.ok(
    Array.isArray(report.testResults) &&
      report.testResults.length === suites.length,
  );
  const seen = new Set<string>();
  const suiteStatuses: string[] = [];
  const statuses = new Map<string, string>();
  for (const item of report.testResults) {
    const suite = record(item);
    assert.ok(typeof suite.name === "string");
    const suiteName = suite.name;
    const expected = suites.find(
      (entry) => join(root, entry.path) === resolve(suiteName),
    );
    assert.ok(expected !== undefined && !seen.has(expected.path));
    seen.add(expected.path);
    assert.ok(
      Array.isArray(suite.assertionResults) &&
        suite.assertionResults.length === expected.cases.length,
    );
    for (const assertion of suite.assertionResults) {
      const test = record(assertion);
      assert.ok(
        typeof test.fullName === "string" &&
          expected.cases.includes(test.fullName),
      );
      assert.ok(!statuses.has(test.fullName));
      assert.ok(
        typeof test.status === "string" &&
          ["passed", "failed", "skipped", "pending", "todo"].includes(
            test.status,
          ),
      );
      statuses.set(test.fullName, test.status);
    }
    assert.ok(
      typeof suite.status === "string" &&
        ["passed", "failed", "skipped", "pending", "todo"].includes(
          suite.status,
        ),
    );
    suiteStatuses.push(suite.status);
  }
  const expectedNames = suites.flatMap((suite) => suite.cases);
  assert.equal(expectedNames.length, 22);
  assert.equal(new Set(expectedNames).size, expectedNames.length);
  assert.deepEqual([...seen].sort(), suites.map((suite) => suite.path).sort());
  assert.deepEqual([...statuses.keys()].sort(), [...expectedNames].sort());
  summary.cases = expectedNames.map((name) => ({
    name,
    status: statuses.get(name),
  }));
  const counts = {
    total: report.numTotalTests,
    passed: report.numPassedTests,
    failed: report.numFailedTests,
    pending: report.numPendingTests,
    todo: report.numTodoTests ?? 0,
  };
  assert.ok(
    Object.values(counts).every(
      (count) =>
        typeof count === "number" &&
        Number.isSafeInteger(count) &&
        count >= 0 &&
        count <= 9_999_999,
    ),
  );
  summary.reportCounts = counts;
  assert.deepEqual(counts, {
    total: 22,
    passed: 22,
    failed: 0,
    pending: 0,
    todo: 0,
  });
  assert.equal(report.success, true);
  assert.equal(report.numFailedTestSuites, 0);
  assert.ok(suiteStatuses.every((status) => status === "passed"));
  assert.ok([...statuses.values()].every((status) => status === "passed"));
}

/** Each suite uses its retained TEST_central_auth_ disposable database owner. */
export async function runGitLabProductPostgres(
  input: GitLabPostgresOwner,
): Promise<void> {
  const target = join(
    input.temporary,
    "gitlab-product-consent-postgres-private.json",
  );
  const sources = suites.map((suite) => {
    const file = input.sourceFiles.find((entry) => entry.path === suite.path);
    assert.ok(file !== undefined);
    return {
      path: file.path,
      sourceBlobSha: file.gitBlobSha,
      expectedCases: suite.cases,
    };
  });
  const summary: Record<string, unknown> = {
    schemaVersion: 1,
    qualification: "not-qualified",
    suites: sources,
    expectedTotal: 22,
    rawReport: null,
    reportCounts: null,
    cases: [],
    databaseRestored: false,
  };
  const failures: unknown[] = [];
  let before: unknown;
  try {
    before = JSON.parse(await input.readDatabases("gitlab-postgres-before"));
    assert.deepEqual(before, [
      "postgres",
      "review_router_identity_r0_test",
      "template0",
      "template1",
    ]);
    input.observeDatabase({
      phase: "gitlab-postgres-before",
      consumer: before,
    });
    await input.phase(
      "gitlab-product-consent-postgres",
      input.pnpm,
      [
        "exec",
        "vitest",
        "run",
        "--no-file-parallelism",
        ...suites.map((suite) => suite.path),
        "--reporter=json",
        "--outputFile=" + target,
      ],
      input.root,
      240_000,
      {
        ...input.environment,
        AUTH_TEST_POSTGRES_ADMIN_URL:
          "postgres://postgres:postgres@127.0.0.1:5433/postgres",
      },
      true,
    );
  } catch (error) {
    failures.push(error);
  }
  try {
    await observeReport(input.root, target, summary);
  } catch (error) {
    failures.push(error);
  }
  try {
    const after: unknown = JSON.parse(
      await input.readDatabases("gitlab-postgres-after"),
    );
    assert.ok(before !== undefined);
    assert.deepEqual(after, before);
    input.observeDatabase({ phase: "gitlab-postgres-after", consumer: after });
    summary.databaseRestored = true;
  } catch (error) {
    failures.push(error);
  }
  if (failures.length === 0) summary.qualification = "passed";
  input.retainSummary(summary);
  if (failures.length > 0)
    throw new AggregateError(failures, "gitlab_product_postgres_failed");
}
