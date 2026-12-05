import { execFile } from "node:child_process";
import {
  readFile,
  readlink,
  realpath,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual, promisify } from "node:util";
import assert from "node:assert/strict";
import { getHeapStatistics } from "node:v8";
import {
  createWorkloadFixture,
  workloadDatabaseTopology,
} from "./workload-fixture";
import { actionProcessConfiguration, digest } from "./action-fixture";
import {
  parseReviewRunGatewayExecutionBinding,
  parseReviewRunRuntimeSnapshot,
} from "../../packages/features/review-run-control/src/index";
import {
  nativeEntryAccountingValid,
  readNativeOwnership,
} from "./native-accounting";
import { summarizeWorkerError } from "./worker-diagnostics";
import { createHostObservation, snapshotHttpPhases } from "./phase-observation";
import { ReviewCompletionSafeReason } from "../../packages/features/review-processes/src/index";
import {
  createLoadSchedule,
  distribution,
  offersWithinPhase,
  waitForScheduledTime,
  workerTickMs,
  type LoadPhase,
} from "./load-schedule";

const exec = promisify(execFile);
const relayMaxSessions = 16;
const relayMaxInFlight = 6;
// One close per retained session plus bounded unowned close restorations.
const relayMaxConcurrentCloseRecords = relayMaxSessions + relayMaxInFlight;
export const relayLoadEnabled =
  process.env.REVIEW_ROUTER_RELAY_SCALABILITY_E2E === "1";
const harnessHeapSizeLimitBytes = getHeapStatistics().heap_size_limit;
const databaseUrl = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
const actionSourceDir = process.env.REVIEW_ROUTER_ACTION_SOURCE_DIR;
if (relayLoadEnabled && (!databaseUrl || !actionSourceDir))
  throw new Error("relay_load_database_and_compiled_action_required");
function integer(name: string, fallback: number, min: number, max: number) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new Error(`relay_load_invalid_${name}`);
  return value;
}
const steps = (process.env.REVIEW_ROUTER_RELAY_LOAD_STEPS ?? "1,6,16,32,64")
  .split(",")
  .map(Number);
if (
  !steps.length ||
  steps.some((n) => !Number.isSafeInteger(n) || n < 1 || n > 4096)
)
  throw new Error("relay_load_invalid_steps");
const requestDelayMs = integer(
  "REVIEW_ROUTER_RELAY_TURN_DELAY_MS",
  2000,
  1,
  10_000,
);
const arrivalIntervalMs = integer(
  "REVIEW_ROUTER_RELAY_ARRIVAL_INTERVAL_MS",
  0,
  0,
  60_000,
);
const profileInput = process.env.REVIEW_ROUTER_RELAY_LOAD_PROFILE ?? "short";
if (
  profileInput !== "short" &&
  profileInput !== "slow" &&
  profileInput !== "parallel"
)
  throw new Error("relay_load_invalid_profile");
const profile: "short" | "slow" | "parallel" = profileInput;
const slowFirstRequestMs = integer(
  "REVIEW_ROUTER_RELAY_SLOW_STREAM_MS",
  60_000,
  1,
  60_000,
);

const modeInput = process.env.REVIEW_ROUTER_RELAY_LOAD_MODE ?? "burst";
if (modeInput !== "burst" && modeInput !== "steady" && modeInput !== "overload")
  throw new Error("relay_load_invalid_mode");
const mode: "burst" | "steady" | "overload" = modeInput;
// Diagnostic burst accounting can observe refusals/unknowns without qualifying
// that cohort as zero-loss capacity. CI and baselines stay strict by default.
const burstAccountingOnly =
  process.env.REVIEW_ROUTER_RELAY_BURST_ACCOUNTING_ONLY === "1";
if (burstAccountingOnly && mode !== "burst")
  throw new Error("relay_load_accounting_only_requires_burst");
const closeDelayMs = integer(
  "REVIEW_ROUTER_RELAY_CLOSE_DELAY_MS",
  0,
  0,
  60_000,
);
if (
  mode !== "burst" &&
  (profile !== "short" || requestDelayMs !== 2000 || closeDelayMs !== 0)
)
  throw new Error(
    "relay_load_measured_phases_require_the_plan_ordinary_profile",
  );
const sourceFiles = [
  "apps/api/src/review-run-gateway-relay.ts",
  "apps/api/src/review-run-gateway-capacity.ts",
  "apps/api/src/test-support/gateway-paired-fixture.ts",
  "packages/features/review-run-control/src/infrastructure/prisma/prisma-review-run-authorization-repository.ts",
  "packages/features/review-executions/src/infrastructure/prisma/prisma-review-execution-store.ts",
  "packages/features/review-publishing/src/v2/application/use-cases/execute-review-publication-operation.ts",
  "packages/features/review-publishing/src/v2/infrastructure/prisma/prisma-review-publication-repository.ts",
  "packages/platform/db/src/database-availability.ts",
  "packages/platform/db/src/index.ts",
  "scripts/review-relay-scalability/workload-fixture.ts",
  "scripts/review-relay-scalability/scope-fixture.ts",
  "scripts/review-relay-scalability/github-fixture.ts",
  "scripts/review-relay-scalability/action-fixture.ts",
  "scripts/review-relay-scalability/load-schedule.ts",
  "scripts/review-relay-scalability/database-safety.ts",
  "scripts/review-relay-scalability/native-accounting.ts",
  "scripts/review-relay-scalability/worker-diagnostics.ts",
  "scripts/review-relay-scalability/phase-observation.ts",
  "scripts/review-relay-scalability/case-settlement.ts",
  "scripts/review-relay-scalability/scalability.e2e.test.ts",
  "scripts/review-relay-scalability/runner.ts",
  "scripts/review-relay-scalability/run.ts",
  "scripts/review-action-v2-production-e2e/support/fake-github.ts",
  "scripts/review-action-v2-production-e2e/support/review-action-v2-e2e-harness.ts",
  "scripts/review-action-v2-production-e2e/support/review-action-v2-worker-drain.ts",
  "scripts/review-action-v2-production-e2e/support/review-action-v2-recovery-observer.ts",
];
async function captureSource() {
  const [rr, action, dirty, diff, actionTracked] = await Promise.all([
    exec("git", ["rev-parse", "HEAD"]),
    exec("git", ["-C", actionSourceDir!, "rev-parse", "HEAD"]),
    exec("git", ["status", "--porcelain", "--untracked-files=normal"]),
    exec("git", ["diff", "--binary", "HEAD"], { maxBuffer: 16 * 1024 * 1024 }),
    exec("git", [
      "-C",
      actionSourceDir!,
      "status",
      "--porcelain",
      "--untracked-files=no",
      "--",
      "dist/index.js",
      "src/control-plane/review-agent-profiles.json",
    ]),
  ]);
  return {
    serverSha: rr.stdout.trim(),
    actionSha: action.stdout.trim(),
    sourceDirty: dirty.stdout.trim().length !== 0,
    actionTrackedFilesStatus: actionTracked.stdout.trim(),
    agentProfilesSha256: digest(
      await readFile(
        path.join(
          actionSourceDir!,
          "src/control-plane/review-agent-profiles.json",
        ),
      ),
    ),
    trackedDiffSha256: digest(diff.stdout),
    sourceDigests: Object.fromEntries(
      await Promise.all(
        sourceFiles.map(async (file) => [file, digest(await readFile(file))]),
      ),
    ),
    artifactSha256: digest(
      await readFile(path.join(actionSourceDir!, "dist/index.js")),
    ),
  };
}
type Source = Awaited<ReturnType<typeof captureSource>>;
// Static dependencies are loaded once per process. Later cases must still use
// this same checkout, rather than relabeling already loaded code with a new HEAD.
const sourceAtModuleLoad = relayLoadEnabled ? await captureSource() : null;
type Workload = Awaited<ReturnType<typeof createWorkloadFixture>>;
type NativeRequest = NonNullable<
  ReturnType<Workload["native"]["requests"]["get"]>
>;
function snapshotNativeAccounting(native: Workload["native"]) {
  return {
    accounts: new Map(
      [...native.accounts].map(
        ([key, value]) => [key, structuredClone(value)] as const,
      ),
    ),
    executions: new Map(
      [...native.executions].map(
        ([key, value]) => [key, structuredClone(value)] as const,
      ),
    ),
    requests: new Map(
      [...native.requests].map(
        ([key, value]) => [key, structuredClone(value)] as const,
      ),
    ),
    preparations: structuredClone(native.preparations),
    closes: [...native.closes],
    closeAttempts: native.closeAttempts.map((attempt) => ({ ...attempt })),
    maxActive: native.maxActive,
  };
}
type Run = Omit<Awaited<ReturnType<Workload["run"]>>, "launchedAt"> & {
  launchedAt: number | null;
  launcherFailed: boolean;
  phase: LoadPhase["name"] | "burst";
};
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("relay_load_invalid_baseline_report");
  return value as Record<string, unknown>;
}
async function readBaseline(
  file: string,
  source: Source,
  single: boolean,
  framework: LoadFramework,
) {
  const raw = await readFile(file);
  const report = object(JSON.parse(raw.toString()));
  const qualification = object(report.qualification);
  const inputSource = object(report.sourceBefore);
  const baselineEntriesValid =
    Array.isArray(report.rows) &&
    report.rows.length === report.offered &&
    report.rows.every((value) => {
      const row = object(value);
      return (
        row.outcome === "completed" &&
        typeof row.nativeEntries === "number" &&
        Array.isArray(row.nativeEntriesPerPreparation) &&
        nativeEntryAccountingValid(
          {
            outcome: row.outcome,
            nativeEntries: row.nativeEntries,
            nativeEntriesPerPreparation: row.nativeEntriesPerPreparation,
          },
          1,
        )
      );
    });
  if (
    report.schemaVersion !== "reviewrouter.relay-scalability-lab.v2" ||
    report.mode !== "burst" ||
    report.burstAccountingOnly !== false ||
    report.profile !== "short" ||
    report.requestDelayMs !== 2000 ||
    report.closeDelayMs !== 0 ||
    report.maxSessions !== relayMaxSessions ||
    report.maxInFlight !== relayMaxInFlight ||
    report.waitBudgetMs !== 0 ||
    report.maxWaits !== 0 ||
    report.relayInstances !== 1 ||
    report.nodeVersion !== process.version ||
    report.harnessHeapSizeLimitBytes !== harnessHeapSizeLimitBytes ||
    report.framework !== framework ||
    !isDeepStrictEqual(
      report.actionProcessConfiguration,
      actionProcessConfiguration,
    ) ||
    !isDeepStrictEqual(report.databaseTopology, workloadDatabaseTopology) ||
    report.databaseObserverPreflightPassed !== true ||
    qualification.completeCohort !== true ||
    qualification.nativeEntryAccountingValid !== true ||
    qualification.capacityLimitsRespected !== true ||
    !baselineEntriesValid ||
    qualification.resourceCostsAvailable !== true ||
    report.sourceUnchanged !== true ||
    !isDeepStrictEqual(report.sourceAtModuleLoad, inputSource) ||
    inputSource.sourceDirty !== false ||
    source.sourceDirty ||
    inputSource.actionTrackedFilesStatus !== "" ||
    inputSource.trackedDiffSha256 !== source.trackedDiffSha256 ||
    !isDeepStrictEqual(inputSource.sourceDigests, source.sourceDigests) ||
    inputSource.serverSha !== source.serverSha ||
    inputSource.actionSha !== source.actionSha ||
    inputSource.artifactSha256 !== source.artifactSha256 ||
    inputSource.agentProfilesSha256 !== source.agentProfilesSha256 ||
    inputSource.actionTrackedFilesStatus !== source.actionTrackedFilesStatus ||
    (single
      ? report.offered !== 1
      : report.offered !== 64 ||
        report.arrivalIntervalMs !== 6000 ||
        Number(report.activeWorkspaces) < 4)
  )
    throw new Error(
      "relay_load_baseline_is_not_a_matching_complete_drained_batch",
    );
  const rate = Number(report.completedPerMinute) / 60;
  const p95 = object(report.firstModelToPublicationMs).p95;
  const actionPublicationP95 = object(report.actionLaunchToPublicationMs).p95;
  if (
    !Number.isFinite(rate) ||
    rate <= 0 ||
    typeof p95 !== "number" ||
    !Number.isFinite(p95) ||
    typeof actionPublicationP95 !== "number" ||
    !Number.isFinite(actionPublicationP95)
  )
    throw new Error("relay_load_baseline_measurement_missing");
  return {
    reportSha256: digest(raw),
    serverSha: inputSource.serverSha,
    observedBatchReviewsPerSecond: rate,
    singleP95Ms: single ? p95 : null,
    singleActionLaunchToPublicationP95Ms: single ? actionPublicationP95 : null,
    offered: report.offered,
    admissionConcurrency: report.admissionConcurrency,
  };
}

async function readRows(
  f: Workload,
  results: readonly Run[],
  native: ReturnType<typeof snapshotNativeAccounting> = f.native,
) {
  const [authorizations, executions, completions] = await Promise.all([
    f.fixture.prisma.reviewRunAuthorization.findMany({
      select: {
        authorizationId: true,
        workspaceId: true,
        repositoryConnectionId: true,
        sourceRunId: true,
        sourceRunAttempt: true,
        state: true,
        runtimeSnapshotCanonicalJson: true,
        gatewayExecutionCanonicalJson: true,
        gatewayAllocationExecutions: {
          select: { gatewayExecutionCanonicalJson: true },
        },
      },
    }),
    f.fixture.prisma.reviewExecutionV2.findMany({
      select: {
        executionId: true,
        authorizationId: true,
        workspaceId: true,
        repositoryConnectionId: true,
        sourceRunId: true,
        sourceRunAttempt: true,
        state: true,
        finalizedArtifactId: true,
      },
    }),
    f.fixture.prisma.reviewCompletionProcess.findMany({
      select: {
        executionId: true,
        state: true,
        lastSafeReason: true,
        attemptCount: true,
        nextActionAt: true,
        claimUntil: true,
      },
    }),
  ]);
  const indices = new Set(results.map((row) => row.index));
  const scopeByRepository = new Map(
    f.scopes.map((scope) => [scope.repositoryConnectionId, scope]),
  );
  const authorizationsByRepository = new Map<string, typeof authorizations>();
  const authorizationById = new Map(
    authorizations.map((row) => [row.authorizationId, row]),
  );
  for (const row of authorizations) {
    const group =
      authorizationsByRepository.get(row.repositoryConnectionId) ?? [];
    group.push(row);
    authorizationsByRepository.set(row.repositoryConnectionId, group);
  }
  const executionsByRepository = new Map<string, typeof executions>();
  for (const row of executions) {
    const group = executionsByRepository.get(row.repositoryConnectionId) ?? [];
    group.push(row);
    executionsByRepository.set(row.repositoryConnectionId, group);
  }
  const completionByExecution = new Map(
    completions.map((row) => [row.executionId, row]),
  );
  const requestsByExecution = new Map<string, NativeRequest[]>();
  for (const request of native.requests.values()) {
    const group = requestsByExecution.get(request.executionRef) ?? [];
    group.push(request);
    requestsByExecution.set(request.executionRef, group);
  }
  for (const authorization of authorizations) {
    const scope = scopeByRepository.get(authorization.repositoryConnectionId);
    assert.notEqual(scope, undefined, "authorization escaped disposable scope");
    assert.equal(indices.has(scope!.index), true);
    assert.equal(authorization.workspaceId, scope!.workspaceId);
    assert.equal(authorization.sourceRunId, scope!.github.sourceRunId);
    assert.equal(
      authorization.sourceRunAttempt,
      scope!.github.sourceRunAttempt,
    );
  }
  for (const execution of executions) {
    const owner = authorizationById.get(execution.authorizationId);
    assert.notEqual(
      owner,
      undefined,
      "execution has no observed authorization",
    );
    assert.equal(execution.workspaceId, owner!.workspaceId);
    assert.equal(
      execution.repositoryConnectionId,
      owner!.repositoryConnectionId,
    );
    assert.equal(execution.sourceRunId, owner!.sourceRunId);
    assert.equal(execution.sourceRunAttempt, owner!.sourceRunAttempt);
  }
  const matchedNative = new Set<string>();
  const rows = results.map((result) => {
    const scope = f.scopes[result.index]!;
    const ownedAuthorizations =
      authorizationsByRepository.get(scope.repositoryConnectionId) ?? [];
    const ownedExecutions =
      executionsByRepository.get(scope.repositoryConnectionId) ?? [];
    assert.ok(
      ownedAuthorizations.length <= 1,
      "duplicate original authorization",
    );
    assert.ok(ownedExecutions.length <= 1, "duplicate original execution");
    const authorization = ownedAuthorizations[0],
      execution = ownedExecutions[0];
    const completion = execution
      ? completionByExecution.get(execution.executionId)
      : undefined;
    const persistedBindings = (
      authorization
        ? [
            authorization.gatewayExecutionCanonicalJson,
            ...authorization.gatewayAllocationExecutions.map(
              (row) => row.gatewayExecutionCanonicalJson,
            ),
          ]
        : []
    ).flatMap((value) =>
      value ? [parseReviewRunGatewayExecutionBinding(value)] : [],
    );
    const snapshot = parseReviewRunRuntimeSnapshot(
      authorization?.runtimeSnapshotCanonicalJson ?? null,
    );
    const pins =
      snapshot?.snapshotVersion === 4
        ? snapshot.allocations
        : snapshot?.gateway
          ? [snapshot.gateway]
          : [];
    const ownership = readNativeOwnership({
      pinnedIntents: pins.map((pin) => ({
        operationId: pin.operationId,
        invocationRef: pin.invocationId,
        attemptRef: pin.attemptId,
        accountRefs: [pin.permittedAccountRef],
        subjectRef: pin.policySubject,
        policyRevision: pin.policyRevision,
        bindingRevision: pin.bindingRevision,
        profileId: pin.profileRef,
        limits: { ...pin.limits },
        deadline: snapshot!.deadline,
      })),
      persistedBindings,
      executions: native.executions,
      accountOwner: (accountRef) => native.accounts.get(accountRef)?.ownerRef,
      workspaceOwnerRef:
        "rrw_" + digest("rr-workspace-owner-v1\0" + scope.workspaceId),
      claimedRefs: matchedNative,
    });
    const refs = ownership.refs;
    const requests = [...refs].flatMap(
      (ref) => requestsByExecution.get(ref) ?? [],
    );
    for (const request of requests) {
      const account = native.accounts.get(request.admission.accountRef);
      assert.equal(
        account?.ownerRef,
        "rrw_" + digest("rr-workspace-owner-v1\0" + scope.workspaceId),
        "model request escaped its workspace",
      );
      assert.ok(
        native.executions
          .get(request.executionRef)
          ?.intent.accountRefs?.includes(request.admission.accountRef),
      );
    }
    const nativePending = requests.filter((row) => !row.completed).length;
    const firstModelAt = requests.length
      ? Math.min(...requests.map((row) => row.startedAt))
      : null;
    const delivered =
      execution?.state === "completed" &&
      execution.finalizedArtifactId !== null &&
      completion?.state === "completed" &&
      scope.github.comments.length === 1 &&
      scope.github.comments[0]?.user.login === "reviewrouter-e2e[bot]";
    const terminalFailure =
      ["failed", "partial", "superseded"].includes(execution?.state ?? "") ||
      [
        "completed_superseded",
        "blocked_partial",
        "publication_not_applied",
        "publication_stale_compensated",
        "publication_stale_visible",
      ].includes(completion?.state ?? "");
    const definiteRefusal =
      !result.actionExited &&
      requests.length === 0 &&
      scope.httpFailures.length > 0 &&
      (scope.httpFailuresOmittedCount ?? 0) === 0 &&
      scope.httpFailures.every(
        (failure) => failure.effect === "not_dispatched",
      ) &&
      authorization?.state !== "active";
    // Missing state, an arbitrary 500 and process exit never prove no effect.
    const outcome =
      delivered && result.actionExited
        ? "completed"
        : completion?.state === "blocked_publication_unknown" ||
            nativePending > 0
          ? "unknown"
          : definiteRefusal
            ? "confirmed_predispatch_rejection"
            : terminalFailure
              ? "failed_known"
              : result.actionExited &&
                  execution &&
                  ["planned", "running", "completed"].includes(execution.state)
                ? "unfinished"
                : "unknown";
    return {
      index: result.index,
      phase: result.phase,
      workspace: scope.workspace,
      authorizationObserved: authorization !== undefined,
      authorizationState: authorization?.state ?? "absent",
      outcome,
      actionExited: result.actionExited,
      launcherFailed: result.launcherFailed,
      exitCode: result.exitCode,
      signal: result.signal,
      executionState: execution?.state ?? "absent",
      completionState: completion?.state ?? "absent",
      completionReason:
        completion?.lastSafeReason === null || completion === undefined
          ? null
          : Object.values(ReviewCompletionSafeReason).includes(
                completion.lastSafeReason as ReviewCompletionSafeReason,
              )
            ? completion.lastSafeReason
            : "unclassified",
      completionAttempts: completion?.attemptCount ?? null,
      completionNextActionAt: completion?.nextActionAt?.toISOString() ?? null,
      completionClaimUntil: completion?.claimUntil?.toISOString() ?? null,
      publications: scope.github.comments.length,
      nativeEntries: requests.length,
      nativeEntriesPerPreparation: [...refs].map(
        (ref) => requestsByExecution.get(ref)?.length ?? 0,
      ),
      nativePendingEntries: nativePending,
      firstModelAtMs: firstModelAt,
      nativePreparations: refs.size,
      nativeUnattachedPreparations: ownership.unattachedPreparations,
      nativeUnclosedPreparations: ownership.unclosedPreparations,
      scheduledAt: result.scheduledAt,
      offeredAt: result.offeredAt,
      launchedAt: result.launchedAt,
      endedAt: result.endedAt,
      schedulingLagMs: result.offeredAt - result.scheduledAt,
      runnerPreparationMs:
        result.launchedAt === null
          ? null
          : result.launchedAt - result.offeredAt,
      elapsedMs:
        result.launchedAt === null ? null : result.endedAt - result.launchedAt,
      offeredToEndMs: result.endedAt - result.scheduledAt,
      firstModelToPublicationMs:
        firstModelAt === null || scope.publishedAt === undefined
          ? null
          : scope.publishedAt - firstModelAt,
      actionLaunchToFirstModelEntryMs:
        firstModelAt === null || result.launchedAt === null
          ? null
          : firstModelAt - result.launchedAt,
      publicationMs:
        scope.publishedAt === undefined || result.launchedAt === null
          ? null
          : scope.publishedAt - result.launchedAt,
      publishedAt: delivered ? (scope.publishedAt ?? null) : null,
      httpFailures: scope.httpFailures,
      httpFailuresOmittedCount: scope.httpFailuresOmittedCount ?? 0,
      httpPhaseObservation: snapshotHttpPhases(scope.phaseObservation),
    };
  });
  return {
    rows,
    actualWorkspaceCount: new Set(authorizations.map((row) => row.workspaceId))
      .size,
    unmatchedNativeExecutions: [...native.executions.keys()].filter(
      (ref) => !matchedNative.has(ref),
    ).length,
  };
}

async function admissionMode(f: Workload) {
  const [row] = await f.fixture.prisma.$queryRaw<
    Array<{
      activated: boolean;
      legacyProviderVoteIndex: string | null;
      postgresqlVersion: string;
      postgresqlMajor: string;
      sessionDefaultIsolation: string;
    }>
  >`
    SELECT "activated",
      to_regclass('public."ReviewInvocationLeaseV2_one_active_provider_vote_lane"')::text AS "legacyProviderVoteIndex",
      version() AS "postgresqlVersion",
      (current_setting('server_version_num')::integer / 10000)::text AS "postgresqlMajor",
      current_setting('transaction_isolation') AS "sessionDefaultIsolation"
    FROM "ReviewProviderScopeConcurrencyControl" WHERE "singleton" = true
  `;
  if (!row) throw new Error("relay_load_admission_mode_missing");
  return row;
}

export type LoadFramework = "vitest" | "node-direct";
const timeoutMs =
  mode === "steady"
    ? 4_200_000
    : mode === "overload"
      ? 1_800_000
      : 300_000 + Math.max(...steps) * arrivalIntervalMs;
export const relayLoadCases = (mode === "burst" ? steps : [0]).map(
  (reviews) => ({
    reviews,
    name: `one relay accounts for ${mode} original Actions (burst size ${reviews})`,
    timeoutMs,
  }),
);
export const relayLoadReportPath = (reviews: number) =>
  path.resolve(
    `tmp/review-relay-scalability/${profile}-${mode === "burst" ? reviews : mode}.json`,
  );

async function reportDestination(file: string, depth = 0): Promise<string> {
  if (depth > 32) throw new Error("relay_load_report_path_unavailable");
  try {
    return await realpath(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const link = await readlink(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT" && error.code !== "EINVAL") throw error;
    return null;
  });
  if (link !== null)
    return reportDestination(
      path.isAbsolute(link) ? link : `${path.dirname(file)}${path.sep}${link}`,
      depth + 1,
    );
  return path.join(
    await reportDestination(path.dirname(file), depth + 1),
    path.basename(file),
  );
}
async function reportTarget(file: string) {
  const [destination, identity] = await Promise.all([
    reportDestination(file),
    stat(file, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    }),
  ]);
  return { destination, identity };
}
export async function reportPathsAlias(leftPath: string, rightPath: string) {
  // Do not lexically normalize before filesystem resolution: a symlink
  // followed by ".." can resolve to a different file than path.resolve sees.
  const [left, right] = await Promise.all([
    reportTarget(leftPath),
    reportTarget(rightPath),
  ]);
  return (
    left.destination === right.destination ||
    (left.identity !== null &&
      right.identity !== null &&
      left.identity.dev === right.identity.dev &&
      left.identity.ino === right.identity.ino)
  );
}

export async function runScalabilityCase(
  reviews: number,
  framework: LoadFramework,
  retryDeadlineAtMs: number,
) {
  const sourceBefore = await captureSource();
  assert.deepEqual(
    sourceBefore,
    sourceAtModuleLoad,
    "relay_load_source_changed_since_module_load",
  );
  const baselinePath = process.env.REVIEW_ROUTER_RELAY_BASELINE_REPORT;
  if (mode !== "burst" && !baselinePath)
    throw new Error("relay_load_measured_baseline_required");
  const singleBaselinePath =
    mode === "burst"
      ? undefined
      : (process.env.REVIEW_ROUTER_RELAY_SINGLE_REPORT ??
        path.join(path.dirname(baselinePath!), "short-1.json"));
  if (
    mode !== "burst" &&
    ((await reportPathsAlias(relayLoadReportPath(reviews), baselinePath!)) ||
      (await reportPathsAlias(
        relayLoadReportPath(reviews),
        singleBaselinePath!,
      )))
  )
    throw new Error("relay_load_case_report_conflicts_with_baseline");
  const baseline =
    mode === "burst"
      ? null
      : await readBaseline(baselinePath!, sourceBefore, false, framework);
  const single =
    mode === "burst"
      ? null
      : await readBaseline(singleBaselinePath!, sourceBefore, true, framework);
  const schedule =
    mode === "burst"
      ? null
      : createLoadSchedule(mode, baseline!.observedBatchReviewsPerSecond);
  const arrivals =
    schedule?.measuredArrivals ??
    Array.from({ length: reviews }, (_, index) => ({
      index,
      phase: "burst" as const,
      offsetMs: index * arrivalIntervalMs,
    }));
  const totalReviews = schedule?.offered ?? reviews;
  const f = await createWorkloadFixture({
    databaseUrl: databaseUrl!,
    actionSourceDir: actionSourceDir!,
    reviews: totalReviews,
    profile,
    requestDelayMs,
    slowFirstRequestMs,
    closeDelayMs,
    retryDeadlineAtMs,
  });
  let maxRssBytes = process.memoryUsage().rss,
    maxDatabaseLockWaiters = 0,
    sampleCount = 0;
  let lockSamplePending = false,
    sampleError = false;
  let samplePass = Promise.resolve();
  const hostObservation = createHostObservation(undefined, () =>
    f.fixture.routes.accountGatewayRelay!.capacity.snapshot(),
  );
  let hostSamplePass = hostObservation.sample();
  const sampler = setInterval(() => {
    hostSamplePass = hostObservation.sample();
    maxRssBytes = Math.max(maxRssBytes, process.memoryUsage().rss);
    if (lockSamplePending) return;
    lockSamplePending = true;
    samplePass = f
      .sampleDatabaseLockWaiters()
      .then((rows) => {
        sampleCount++;
        maxDatabaseLockWaiters = Math.max(
          maxDatabaseLockWaiters,
          Number(rows[0]?.count ?? 0),
        );
      })
      .catch(() => {
        sampleError = true;
      })
      .finally(() => {
        lockSamplePending = false;
      });
  }, 100);
  try {
    const admissionBefore = await admissionMode(f);
    if (baseline)
      assert.deepEqual(baseline.admissionConcurrency, admissionBefore);
    if (single) assert.deepEqual(single.admissionConcurrency, admissionBefore);
    assert.equal(f.artifactDigest, sourceBefore.artifactSha256);
    const allResults: Run[] = [];
    const runArrival = async (
      arrival: (typeof arrivals)[number],
      start: number,
    ) => {
      const scheduledAt = start + arrival.offsetMs;
      await waitForScheduledTime(scheduledAt, () => performance.now(), delay);
      const offeredAt = performance.now();
      let result: Run;
      try {
        result = {
          ...(await f.run(arrival.index, { scheduledAt, offeredAt })),
          phase: arrival.phase,
          launcherFailed: false,
        };
      } catch {
        // A failed local checkout is an original offered review, not a vanished sample.
        result = {
          index: arrival.index,
          scheduledAt,
          offeredAt,
          launchedAt: null,
          endedAt: performance.now(),
          actionExited: false,
          exitCode: null,
          signal: null,
          phase: arrival.phase,
          launcherFailed: true,
        };
      }
      allResults.push(result);
      return result;
    };
    if (schedule) {
      const warmupStartedAt = new Date().toISOString();
      const warmupAt = performance.now();
      let warmup: Awaited<ReturnType<typeof readRows>> | null = null;
      try {
        await Promise.all(
          schedule.warmupArrivals.map((arrival) =>
            runArrival(arrival, warmupAt),
          ),
        );
        await waitForScheduledTime(
          warmupAt + schedule.warmup.durationMs,
          () => performance.now(),
          delay,
        );
        await f.drainWorker({ resumeAfter: true });
        f.checkWorker();
        warmup = await readRows(f, allResults);
        assert.equal(
          warmup.rows.every(
            (row) =>
              row.outcome === "completed" && nativeEntryAccountingValid(row, 1),
          ),
          true,
          JSON.stringify(warmup.rows),
        );
        assert.equal(
          Object.values(
            f.fixture.routes.accountGatewayRelay!.capacity.snapshot().resources,
          ).every((resource) => resource.current === 0),
          true,
        );
      } catch (error) {
        // Stop the worker before reconciling a rejected warm-up. Cleanup may
        // recover work, but cannot erase the failure or start the measured phase.
        await f.drainWorker().catch(() => undefined);
        let accountingFailure: ReturnType<typeof summarizeWorkerError> | null =
          null;
        try {
          warmup = await readRows(f, allResults);
        } catch (readError) {
          accountingFailure = summarizeWorkerError(readError);
        }
        const sourceAfter = await captureSource();
        const capacity =
          f.fixture.routes.accountGatewayRelay!.capacity.snapshot();
        clearInterval(sampler);
        await hostSamplePass;
        await writeFile(
          relayLoadReportPath(reviews),
          JSON.stringify(
            {
              schemaVersion: "reviewrouter.relay-scalability-warmup-failure.v1",
              mode,
              profile,
              warmupStartedAt,
              recordedAt: new Date().toISOString(),
              measurementStarted: false,
              measuredOffered: 0,
              serverSha: sourceBefore.serverSha,
              actionSha: sourceBefore.actionSha,
              sourceBefore,
              sourceAtModuleLoad,
              sourceAfter,
              sourceUnchanged: isDeepStrictEqual(sourceBefore, sourceAfter),
              framework,
              nodeVersion: process.version,
              harnessHeapSizeLimitBytes,
              actionProcessConfiguration,
              databaseTopology: workloadDatabaseTopology,
              databaseObserverPreflightPassed:
                f.databaseObserverPreflightPassed,
              baseline,
              singleBaseline: single,
              warmup: {
                ...schedule.warmup,
                scheduledReviews: schedule.warmupArrivals.length,
              },
              offered: allResults.length,
              completed:
                warmup?.rows.filter((row) => row.outcome === "completed")
                  .length ?? null,
              originals: allResults,
              rows: warmup?.rows ?? null,
              accountingFailure,
              warmupFailure: summarizeWorkerError(error),
              workerDiagnostics: f.workerDiagnostics,
              hostObservation: hostObservation.snapshot(),
              capacity,
              qualification: {
                completeCohort: false,
                resourceCostsAvailable: false,
                laboratorySustainedRateQualified: false,
                sustainedRateQualified: false,
                overloadDrainQualified: false,
                planSteadyQualified: false,
              },
            },
            null,
            2,
          ) + "\n",
        );
        throw error;
      }
    }
    const before = f.fixture.routes.accountGatewayRelay!.capacity.snapshot();
    const measuredStartedAt = new Date().toISOString();
    const offeredAt = performance.now();
    // Open arrivals: later work is not held back by an earlier Action's completion.
    const pending = arrivals.map((arrival) => runArrival(arrival, offeredAt));
    const resultsPromise = Promise.all(pending);
    if (schedule)
      await waitForScheduledTime(
        offeredAt + schedule.measurementDurationMs,
        () => performance.now(),
        delay,
      );
    const results = await resultsPromise;
    let workerHealthy = true;
    let workerDrainFailure: ReturnType<typeof summarizeWorkerError> | null =
      null;
    try {
      await f.drainWorker();
      f.checkWorker();
    } catch (error) {
      // Preserve original-work accounting before failing the qualification.
      // Exception bodies may contain transport details and are not evidence.
      workerHealthy = false;
      workerDrainFailure = summarizeWorkerError(error);
    }
    clearInterval(sampler);
    const endedAt = performance.now();
    const measuredEndedAt = new Date().toISOString();
    const capacity = f.fixture.routes.accountGatewayRelay!.capacity.snapshot();
    const nativeAtCutoff = snapshotNativeAccounting(f.native);
    // Diagnostic I/O may finish later; it must not extend the workload interval
    // or add resource slot time after the completion/drain cutoff.
    await samplePass;
    await hostSamplePass;
    let observed: Awaited<ReturnType<typeof readRows>>;
    try {
      observed = await readRows(f, allResults, nativeAtCutoff);
    } catch (error) {
      const sourceAfter = await captureSource().catch(() => null);
      const measuredNativeRequests = [
        ...nativeAtCutoff.requests.values(),
      ].filter((row) => row.startedAt >= offeredAt);
      const failureReport = {
        schemaVersion: "reviewrouter.relay-scalability-lab.v2",
        mode,
        burstAccountingOnly,
        profile,
        serverSha: sourceBefore.serverSha,
        actionSha: sourceBefore.actionSha,
        sourceDirty: sourceBefore.sourceDirty,
        sourceBefore,
        sourceAtModuleLoad,
        sourceAfter,
        sourceUnchanged: false,
        artifactSha256: f.artifactDigest,
        nodeVersion: process.version,
        harnessHeapSizeLimitBytes,
        framework,
        actionProcessConfiguration,
        postgresqlVersion: admissionBefore.postgresqlVersion,
        admissionConcurrency: admissionBefore,
        admissionAfter: null,
        admissionUnchanged: false,
        relayInstances: 1,
        seededWorkspaces: 4,
        activeWorkspaces: null,
        offeredWorkspaces: new Set(
          allResults.map((row) => f.scopes[row.index]!.workspace),
        ).size,
        maxSessions: relayMaxSessions,
        maxInFlight: relayMaxInFlight,
        waitBudgetMs: 0,
        maxWaits: 0,
        fixtureTurnsPerReviewer: 7,
        reviewersPerReview: profile === "parallel" ? 2 : 1,
        requestDelayMs,
        closeDelayMs,
        slowFirstRequestMs: profile === "slow" ? slowFirstRequestMs : null,
        arrivalIntervalMs: mode === "burst" ? arrivalIntervalMs : null,
        measuredStartedAt,
        measuredEndedAt,
        wallElapsedMs: endedAt - offeredAt,
        warmup: schedule
          ? { ...schedule.warmup, completed: schedule.warmupArrivals.length }
          : null,
        baseline,
        singleBaseline: single,
        measuredPhases: schedule?.phases ?? null,
        allOriginalReviews: totalReviews,
        offered: arrivals.length,
        completed: null,
        outcomeCounts: null,
        rows: null,
        readbackFailure: summarizeWorkerError(error),
        capacity,
        nativeFixture: {
          uniqueRequests: nativeAtCutoff.requests.size,
          measuredRequests: measuredNativeRequests.length,
          maxActive: nativeAtCutoff.maxActive,
          preparations: nativeAtCutoff.preparations.length,
          closeAcks: nativeAtCutoff.closes.length,
          pendingCloseAcks: nativeAtCutoff.closeAttempts.filter(
            (attempt) => attempt.acknowledgedAt === undefined,
          ).length,
          remainingExecutions: [...nativeAtCutoff.executions.values()].filter(
            (row) => !row.closed,
          ).length,
          unmatchedNativeExecutions: null,
          unfinishedRequests: [...nativeAtCutoff.requests.values()].filter(
            (row) => !row.completed,
          ).length,
        },
        sampledHarnessProcessRssMaxBytes: maxRssBytes,
        hostObservation: hostObservation.snapshot(),
        sampledDatabaseLockWaiters: sampleCount ? maxDatabaseLockWaiters : null,
        databaseSamples: sampleCount,
        databaseSamplingFailed: sampleError,
        databaseTopology: workloadDatabaseTopology,
        databaseObserverPreflightPassed: f.databaseObserverPreflightPassed,
        workerHealthy,
        workerDiagnostics: f.workerDiagnostics,
        workerDrainFailure,
        httpFailures: f.httpFailures,
        httpFailuresOmittedCount: f.scopes.reduce(
          (sum, scope) => sum + (scope.httpFailuresOmittedCount ?? 0),
          0,
        ),
        protocolFailures: f.protocolFailures,
        qualification: {
          completeCohort: false,
          nativeEntryAccountingValid: false,
          capacityLimitsRespected: false,
          drained: false,
          resourceCostsAvailable: false,
          laboratorySustainedRateQualified: false,
          sustainedRateQualified: false,
          planSteadyQualified: false,
          overloadDrainQualified: false,
          unavailableReason: "measured_readback_failed",
        },
      };
      await writeFile(
        relayLoadReportPath(reviews),
        JSON.stringify(failureReport, null, 2) + "\n",
      ).catch(() => undefined);
      throw error;
    }
    const measuredIndices = new Set(results.map((row) => row.index));
    const rows = observed.rows
      .filter((row) => measuredIndices.has(row.index))
      .sort((a, b) => a.index - b.index);
    const completed = rows.filter((row) => row.outcome === "completed").length;
    const elapsedMs = endedAt - offeredAt;
    const inFlightMs =
      capacity.resources.inFlight.slotMs - before.resources.inFlight.slotMs;
    const retainedMs =
      capacity.resources.sessions.slotMs - before.resources.sessions.slotMs;
    const drained =
      Object.values(capacity.resources).every(
        (resource) => resource.current === 0,
      ) &&
      [...nativeAtCutoff.executions.values()].every(
        (execution) => execution.closed,
      ) &&
      nativeAtCutoff.closeAttempts.every(
        (attempt) => attempt.acknowledgedAt !== undefined,
      );
    const sourceAfter = await captureSource();
    const sourceUnchanged =
      sourceBefore.serverSha === sourceAfter.serverSha &&
      sourceBefore.trackedDiffSha256 === sourceAfter.trackedDiffSha256 &&
      sourceBefore.actionSha === sourceAfter.actionSha &&
      sourceBefore.artifactSha256 === sourceAfter.artifactSha256 &&
      sourceBefore.agentProfilesSha256 === sourceAfter.agentProfilesSha256 &&
      sourceBefore.actionTrackedFilesStatus ===
        sourceAfter.actionTrackedFilesStatus &&
      isDeepStrictEqual(sourceBefore.sourceDigests, sourceAfter.sourceDigests);
    const admissionAfter = await admissionMode(f);
    const admissionUnchanged = isDeepStrictEqual(
      admissionBefore,
      admissionAfter,
    );
    const admissionUnconfounded =
      admissionUnchanged &&
      admissionBefore.activated &&
      admissionBefore.legacyProviderVoteIndex === null;
    const reviewersPerReview = profile === "parallel" ? 2 : 1;
    const expectedEntries = 7 * reviewersPerReview;
    const nativeEntriesValid = observed.rows.every((row) =>
      nativeEntryAccountingValid(row, reviewersPerReview),
    );
    const capacityLimitsRespected =
      capacity.resources.ingress.peak <= relayMaxInFlight &&
      capacity.resources.inFlight.peak <= relayMaxInFlight &&
      capacity.resources.cleanup.peak <= relayMaxInFlight &&
      capacity.resources.closeAuthority.peak <= relayMaxInFlight &&
      capacity.resources.unrestoredClose.peak <= relayMaxInFlight &&
      capacity.resources.sessions.peak <= relayMaxSessions &&
      capacity.resources.pendingCleanup.peak <= relayMaxSessions &&
      capacity.resources.cleanupWaiting.peak <= relayMaxSessions &&
      capacity.resources.closing.peak <= relayMaxConcurrentCloseRecords;
    const completeCohort =
      completed === arrivals.length &&
      observed.unmatchedNativeExecutions === 0 &&
      nativeEntriesValid;
    const resourceCostsAvailable =
      completeCohort &&
      capacityLimitsRespected &&
      nativeAtCutoff.requests.size === totalReviews * expectedEntries &&
      nativeAtCutoff.closes.length === nativeAtCutoff.preparations.length &&
      workerHealthy &&
      !sampleError &&
      drained &&
      sourceUnchanged &&
      !sourceBefore.sourceDirty &&
      !sourceAfter.sourceDirty &&
      sourceBefore.actionTrackedFilesStatus === "" &&
      admissionUnconfounded &&
      f.protocolFailures.length === 0 &&
      inFlightMs > 0 &&
      retainedMs > 0;
    const outcomeCounts = Object.fromEntries(
      [
        "completed",
        "confirmed_predispatch_rejection",
        "failed_known",
        "unfinished",
        "unknown",
      ].map((outcome) => [
        outcome,
        rows.filter((row) => row.outcome === outcome).length,
      ]),
    );
    const firstModelToPublicationMs = distribution(
      rows.flatMap((row) =>
        row.firstModelToPublicationMs === null
          ? []
          : [row.firstModelToPublicationMs],
      ),
    );
    const actionLaunchToPublicationMs = distribution(
      rows.map((row) => row.publicationMs),
    );
    const schedulingLagMs = distribution(
      rows.map((row) => row.schedulingLagMs),
    );
    const ordinaryLatencyLimitMs =
      single?.singleP95Ms === null || !single ? null : single.singleP95Ms * 1.5;
    const ordinaryLatencyMet =
      ordinaryLatencyLimitMs === null
        ? null
        : firstModelToPublicationMs.p95 !== null &&
          firstModelToPublicationMs.p95 <= ordinaryLatencyLimitMs;
    const actionLaunchToPublicationLimitMs =
      single?.singleActionLaunchToPublicationP95Ms == null
        ? null
        : single.singleActionLaunchToPublicationP95Ms * 1.5;
    const actionLaunchToPublicationLatencyMet =
      actionLaunchToPublicationLimitMs === null
        ? null
        : actionLaunchToPublicationMs.samples === arrivals.length &&
          actionLaunchToPublicationMs.p95 !== null &&
          actionLaunchToPublicationMs.p95 <= actionLaunchToPublicationLimitMs;
    const overloadOffersWithinPhase =
      mode === "overload"
        ? offersWithinPhase(rows, schedule!.phases[0]!, offeredAt)
        : null;
    const recoveryOffersWithinPhase =
      mode === "overload"
        ? offersWithinPhase(rows, schedule!.phases[1]!, offeredAt)
        : null;
    const steadyOffersWithinPhase =
      mode === "steady"
        ? offersWithinPhase(rows, schedule!.phases[0]!, offeredAt)
        : null;
    const backlogAtRecovery =
      mode === "overload"
        ? rows.filter(
            (row) =>
              row.phase === "overload" &&
              (row.publishedAt === null ||
                row.publishedAt > offeredAt + 300_000),
          ).length
        : null;
    const observedDrainMs =
      mode === "overload" && completeCohort
        ? Math.max(
            0,
            ...rows
              .filter((row) => row.phase === "overload")
              .map((row) => (row.publishedAt ?? endedAt) - offeredAt - 300_000),
          )
        : null;
    const estimatedDrainMs =
      mode === "overload" && resourceCostsAvailable
        ? (backlogAtRecovery! /
            (baseline!.observedBatchReviewsPerSecond * 0.5)) *
          1000
        : null;
    const measuredNativeRequests = [...nativeAtCutoff.requests.values()].filter(
      (row) => row.startedAt >= offeredAt,
    );
    const measuredNativeExecutions = [
      ...nativeAtCutoff.executions.values(),
    ].filter((row) => row.preparedAt >= offeredAt);
    // The finite cohort includes the final Action's drain after the last scheduled arrival.
    const steadyRateFloor =
      mode === "steady"
        ? (schedule!.phases[0]!.reviewsPerSecond *
            schedule!.measurementDurationMs) /
          (schedule!.measurementDurationMs +
            ordinaryLatencyLimitMs! +
            (distribution(rows.map((row) => row.runnerPreparationMs)).p99 ??
              0) +
            2 * workerTickMs)
        : null;
    const report = {
      schemaVersion: "reviewrouter.relay-scalability-lab.v2",
      mode,
      burstAccountingOnly,
      profile,
      serverSha: sourceBefore.serverSha,
      actionSha: sourceBefore.actionSha,
      sourceDirty: sourceBefore.sourceDirty,
      sourceBefore,
      sourceAtModuleLoad,
      sourceAfter,
      sourceUnchanged,
      artifactSha256: f.artifactDigest,
      nodeVersion: process.version,
      harnessHeapSizeLimitBytes,
      framework,
      actionProcessConfiguration,
      postgresqlVersion: admissionBefore.postgresqlVersion,
      admissionConcurrency: admissionBefore,
      admissionAfter,
      admissionUnchanged,
      relayInstances: 1,
      seededWorkspaces: 4,
      activeWorkspaces: observed.actualWorkspaceCount,
      offeredWorkspaces: new Set(rows.map((row) => row.workspace)).size,
      maxSessions: relayMaxSessions,
      maxInFlight: relayMaxInFlight,
      waitBudgetMs: 0,
      maxWaits: 0,
      fixtureTurnsPerReviewer: 7,
      reviewersPerReview: profile === "parallel" ? 2 : 1,
      requestDelayMs,
      closeDelayMs,
      slowFirstRequestMs: profile === "slow" ? slowFirstRequestMs : null,
      arrivalIntervalMs: mode === "burst" ? arrivalIntervalMs : null,
      measuredStartedAt,
      measuredEndedAt,
      wallElapsedMs: elapsedMs,
      warmup: schedule
        ? { ...schedule.warmup, completed: schedule.warmupArrivals.length }
        : null,
      baseline,
      singleBaseline: single,
      measuredPhases: schedule?.phases ?? null,
      allOriginalReviews: totalReviews,
      offered: arrivals.length,
      completed,
      outcomeCounts,
      unpublishedOriginalsAtStop: rows.filter((row) => row.publishedAt === null)
        .length,
      oldestUnpublishedOriginalAgeMs: Math.max(
        0,
        ...rows
          .filter((row) => row.publishedAt === null)
          .map((row) => endedAt - row.scheduledAt),
      ),
      completedPerMinute: (completed * 60_000) / elapsedMs,
      actionEndToEndMs: distribution(rows.map((row) => row.elapsedMs)),
      schedulingLagMs,
      runnerPreparationMs: distribution(
        rows.map((row) => row.runnerPreparationMs),
      ),
      offeredToEndMs: distribution(rows.map((row) => row.offeredToEndMs)),
      actionLaunchToFirstModelEntryMs: distribution(
        rows.flatMap((row) =>
          row.actionLaunchToFirstModelEntryMs === null
            ? []
            : [row.actionLaunchToFirstModelEntryMs],
        ),
      ),
      firstModelToPublicationMs,
      actionLaunchToPublicationMs,
      publicationMs: actionLaunchToPublicationMs,
      requestServiceMs: distribution(
        measuredNativeRequests.flatMap((row) =>
          row.completedAt === undefined
            ? []
            : [row.completedAt - row.startedAt],
        ),
      ),
      allocationRetentionMs: distribution(
        measuredNativeExecutions.flatMap((row) =>
          row.closedAt === undefined ? [] : [row.closedAt - row.preparedAt],
        ),
      ),
      fixtureCloseAckWriteMs: distribution(
        nativeAtCutoff.closeAttempts.flatMap((attempt) =>
          attempt.startedAt < offeredAt || attempt.acknowledgedAt === undefined
            ? []
            : [attempt.acknowledgedAt - attempt.startedAt],
        ),
      ),
      requestSlotSecondsPerCompletedReview: resourceCostsAvailable
        ? inFlightMs / 1000 / completed
        : null,
      retainedAllocationSecondsPerCompletedReview: resourceCostsAvailable
        ? retainedMs / 1000 / completed
        : null,
      batchResourceCeilingReviewsPerSecond: resourceCostsAvailable
        ? {
            requests: 6 / (inFlightMs / 1000 / completed),
            retained: 16 / (retainedMs / 1000 / completed),
          }
        : null,
      measurementResourceSlotMs: Object.fromEntries(
        Object.entries(capacity.resources).map(([name, resource]) => [
          name,
          resource.slotMs -
            before.resources[name as keyof typeof before.resources].slotMs,
        ]),
      ),
      qualification: {
        completeCohort,
        nativeEntryAccountingValid: nativeEntriesValid,
        capacityLimitsRespected,
        drained,
        resourceCostsAvailable,
        unavailableReason: resourceCostsAvailable
          ? null
          : "censored_undrained_changed_source_or_upstream_admission_confounder",
        ordinaryLatencyLimitMs,
        ordinaryLatencyMet,
        actionLaunchToPublicationLimitMs,
        actionLaunchToPublicationLatencyMet,
        steadyRateFloor,
        steadyOffersWithinPhase,
        laboratorySustainedRateQualified:
          mode === "steady" &&
          resourceCostsAvailable &&
          steadyOffersWithinPhase === true &&
          ordinaryLatencyMet &&
          actionLaunchToPublicationLatencyMet &&
          elapsedMs >= 3_600_000 &&
          (completed * 1000) / elapsedMs >= steadyRateFloor! &&
          schedulingLagMs.p95 !== null &&
          schedulingLagMs.p95 <= 2 * workerTickMs,
        sustainedRateQualified: false,
        planSteadyQualified: false,
        planQueueWaitP95Ms: null,
        planQueueWaitQualified: null,
        planPostAdmissionEndToEndP95Ms: null,
        planPostAdmissionEndToEndQualified: null,
        steadyQualificationBoundary:
          "Laboratory arrivals start compiled Actions directly. Action launch to publication is measured; App-first enqueue, admission and GitHub runner queue are not observed.",
        overloadDrainQualified:
          mode === "overload" &&
          resourceCostsAvailable &&
          overloadOffersWithinPhase === true &&
          recoveryOffersWithinPhase === true &&
          // Global p95 can hide delayed offers within either finite phase.
          ["overload", "recovery"].every((phase) => {
            const lag = distribution(
              rows
                .filter((row) => row.phase === phase)
                .map((row) => row.schedulingLagMs),
            );
            return lag.p95 !== null && lag.p95 <= 2 * workerTickMs;
          }) &&
          estimatedDrainMs !== null &&
          observedDrainMs !== null &&
          observedDrainMs <= estimatedDrainMs * 1.5 + 2 * workerTickMs,
        productionQueueWaitP95Ms: null,
        overloadOffersWithinPhase,
        recoveryOffersWithinPhase,
        productionQueueReason:
          "Actions start directly; pre-workflow ReviewRequestedIntent scheduling and GitHub runner queue are outside this fixture.",
      },
      overloadDrain:
        mode === "overload"
          ? {
              backlogAtRecovery,
              estimatedDrainMs,
              observedDrainMs,
              allowanceMs:
                estimatedDrainMs === null
                  ? null
                  : estimatedDrainMs * 1.5 + 2 * workerTickMs,
              unavailableReason:
                estimatedDrainMs === null
                  ? "censored_or_confounded_cohort_cannot_estimate_queue_drain"
                  : null,
            }
          : null,
      capacity,
      nativeFixture: {
        uniqueRequests: nativeAtCutoff.requests.size,
        measuredRequests: measuredNativeRequests.length,
        maxActive: nativeAtCutoff.maxActive,
        preparations: nativeAtCutoff.preparations.length,
        closeAcks: nativeAtCutoff.closes.length,
        pendingCloseAcks: nativeAtCutoff.closeAttempts.filter(
          (attempt) => attempt.acknowledgedAt === undefined,
        ).length,
        remainingExecutions: [...nativeAtCutoff.executions.values()].filter(
          (row) => !row.closed,
        ).length,
        unmatchedNativeExecutions: observed.unmatchedNativeExecutions,
        unfinishedRequests: [...nativeAtCutoff.requests.values()].filter(
          (row) => !row.completed,
        ).length,
      },
      sampledHarnessProcessRssMaxBytes: maxRssBytes,
      hostObservation: hostObservation.snapshot(),
      sampledDatabaseLockWaiters: sampleCount ? maxDatabaseLockWaiters : null,
      databaseSamples: sampleCount,
      databaseSamplingFailed: sampleError,
      databaseTopology: workloadDatabaseTopology,
      databaseObserverPreflightPassed: f.databaseObserverPreflightPassed,
      workerHealthy,
      workerDiagnostics: f.workerDiagnostics,
      workerDrainFailure,
      httpFailures: f.httpFailures,
      httpFailuresOmittedCount: f.scopes.reduce(
        (sum, scope) => sum + (scope.httpFailuresOmittedCount ?? 0),
        0,
      ),
      protocolFailures: f.protocolFailures,
      rows,
      notMeasured: [
        "production_demand",
        "app_first_intent_and_runner_queue",
        "capacity_queue_wait_before_workflow",
        "real_native_physical_custody",
        "subscription_capacity",
        "action_process_rss",
        "database_pool_wait",
      ],
      fixtureBoundary:
        "Real compiled Action, one production API/worker/relay and PostgreSQL; one shared production pool (max 12) and one preflighted observer pool (max 1). Synthetic agent, SCM and Gateway/provider HTTP. RSS is sampled for the whole harness process. A completed batch rate is not sustained capacity.",
    };
    await writeFile(
      relayLoadReportPath(reviews),
      JSON.stringify(report, null, 2) + "\n",
    );
    assert.equal(
      sourceUnchanged,
      true,
      "source changed during the measurement",
    );
    assert.equal(
      sourceBefore.actionTrackedFilesStatus,
      "",
      "the pinned compiled Action inputs have local modifications",
    );
    assert.equal(
      admissionUnchanged,
      true,
      "admission mode changed during the measurement",
    );
    assert.equal(admissionBefore.postgresqlMajor, "17");
    assert.equal(
      Object.values(outcomeCounts).reduce((sum, count) => sum + count, 0),
      arrivals.length,
    );
    assert.equal(new Set(rows.map((row) => row.index)).size, arrivals.length);
    assert.equal(observed.unmatchedNativeExecutions, 0);
    assert.ok(capacity.resources.ingress.peak <= relayMaxInFlight);
    assert.ok(capacity.resources.inFlight.peak <= relayMaxInFlight);
    assert.ok(capacity.resources.cleanup.peak <= relayMaxInFlight);
    assert.ok(capacity.resources.closeAuthority.peak <= relayMaxInFlight);
    assert.ok(capacity.resources.unrestoredClose.peak <= relayMaxInFlight);
    assert.ok(capacity.resources.sessions.peak <= relayMaxSessions);
    assert.ok(capacity.resources.pendingCleanup.peak <= relayMaxSessions);
    assert.ok(capacity.resources.cleanupWaiting.peak <= relayMaxSessions);
    assert.ok(
      capacity.resources.closing.peak <= relayMaxConcurrentCloseRecords,
    );
    for (const row of rows) {
      assert.equal(
        nativeEntryAccountingValid(row, reviewersPerReview),
        true,
        "Native turns do not match the owned reviewer allocations",
      );
      assert.ok(row.nativeEntries <= expectedEntries);
      if (row.outcome === "completed")
        assert.equal(row.nativeEntries, expectedEntries);
    }
    assert.equal(sampleError, false);
    assert.equal(workerHealthy, true, "worker failed during the measurement");
    if (mode !== "overload" && !burstAccountingOnly) {
      assert.deepEqual(
        rows.filter((row) => row.outcome !== "completed"),
        [],
        JSON.stringify(rows),
      );
      assert.equal(drained, true);
      assert.equal(
        nativeAtCutoff.requests.size,
        totalReviews * expectedEntries,
      );
      assert.equal(
        nativeAtCutoff.closes.length,
        nativeAtCutoff.preparations.length,
      );
    }
    if (mode === "steady")
      assert.equal(
        report.qualification.laboratorySustainedRateQualified,
        true,
        JSON.stringify(report.qualification),
      );
    if (mode === "overload")
      assert.equal(
        report.qualification.overloadDrainQualified,
        true,
        JSON.stringify(report.qualification),
      );
    if (estimatedDrainMs !== null && observedDrainMs !== null)
      assert.ok(observedDrainMs <= estimatedDrainMs * 1.5 + 2 * workerTickMs);
  } finally {
    clearInterval(sampler);
    await samplePass;
    await hostSamplePass;
    await f.close();
  }
}
