import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual, promisify } from "node:util";
import { expect, it } from "vitest";
import { createWorkloadFixture } from "./workload-fixture";
import { actionProcessConfiguration, digest } from "./action-fixture";
import { parseReviewRunGatewayExecutionBinding } from "../../packages/features/review-run-control/src/index";
import {
  createLoadSchedule,
  distribution,
  workerTickMs,
  type LoadPhase,
} from "./load-schedule";

const exec = promisify(execFile);
const enabled = process.env.REVIEW_ROUTER_RELAY_SCALABILITY_E2E === "1";
const databaseUrl = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
const actionSourceDir = process.env.REVIEW_ROUTER_ACTION_SOURCE_DIR;
if (enabled && (!databaseUrl || !actionSourceDir))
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
const profile = process.env.REVIEW_ROUTER_RELAY_LOAD_PROFILE ?? "short";
if (profile !== "short" && profile !== "slow" && profile !== "parallel")
  throw new Error("relay_load_invalid_profile");
const slowFirstRequestMs = integer(
  "REVIEW_ROUTER_RELAY_SLOW_STREAM_MS",
  60_000,
  1,
  60_000,
);

const mode = process.env.REVIEW_ROUTER_RELAY_LOAD_MODE ?? "burst";
if (mode !== "burst" && mode !== "steady" && mode !== "overload")
  throw new Error("relay_load_invalid_mode");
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
  "scripts/review-relay-scalability/workload-fixture.ts",
  "scripts/review-relay-scalability/scope-fixture.ts",
  "scripts/review-relay-scalability/github-fixture.ts",
  "scripts/review-relay-scalability/action-fixture.ts",
  "scripts/review-relay-scalability/load-schedule.ts",
  "scripts/review-relay-scalability/scalability.e2e.test.ts",
  "scripts/review-action-v2-production-e2e/support/review-action-v2-e2e-harness.ts",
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
type Workload = Awaited<ReturnType<typeof createWorkloadFixture>>;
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
async function readBaseline(file: string, source: Source, single: boolean) {
  const raw = await readFile(file);
  const report = object(JSON.parse(raw.toString()));
  const qualification = object(report.qualification);
  const inputSource = object(report.sourceBefore);
  if (
    report.schemaVersion !== "reviewrouter.relay-scalability-lab.v2" ||
    report.mode !== "burst" ||
    report.burstAccountingOnly !== false ||
    report.profile !== "short" ||
    report.requestDelayMs !== 2000 ||
    report.closeDelayMs !== 0 ||
    report.maxSessions !== 16 ||
    report.maxInFlight !== 6 ||
    report.waitBudgetMs !== 0 ||
    report.maxWaits !== 0 ||
    report.relayInstances !== 1 ||
    report.nodeVersion !== process.version ||
    !isDeepStrictEqual(
      report.actionProcessConfiguration,
      actionProcessConfiguration,
    ) ||
    qualification.completeCohort !== true ||
    qualification.resourceCostsAvailable !== true ||
    report.sourceUnchanged !== true ||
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
    (single ? report.offered !== 1 : Number(report.activeWorkspaces) < 4)
  )
    throw new Error(
      "relay_load_baseline_is_not_a_matching_complete_drained_batch",
    );
  const rate = Number(report.completedPerMinute) / 60;
  const p95 = object(report.firstModelToPublicationMs).p95;
  if (
    !Number.isFinite(rate) ||
    rate <= 0 ||
    typeof p95 !== "number" ||
    !Number.isFinite(p95)
  )
    throw new Error("relay_load_baseline_measurement_missing");
  return {
    reportSha256: digest(raw),
    serverSha: inputSource.serverSha,
    observedBatchReviewsPerSecond: rate,
    singleP95Ms: single ? p95 : null,
    offered: report.offered,
    admissionConcurrency: report.admissionConcurrency,
  };
}

async function readRows(f: Workload, results: readonly Run[]) {
  const [authorizations, executions, completions] = await Promise.all([
    f.fixture.prisma.reviewRunAuthorization.findMany({
      select: {
        authorizationId: true,
        workspaceId: true,
        repositoryConnectionId: true,
        sourceRunId: true,
        sourceRunAttempt: true,
        state: true,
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
      select: { executionId: true, state: true },
    }),
  ]);
  const indices = new Set(results.map((row) => row.index));
  const scopeByRepository = new Map(
    f.scopes.map((scope) => [scope.repositoryConnectionId, scope]),
  );
  for (const authorization of authorizations) {
    const scope = scopeByRepository.get(authorization.repositoryConnectionId);
    expect(scope, "authorization escaped disposable scope").toBeDefined();
    expect(indices.has(scope!.index)).toBe(true);
    expect(authorization.workspaceId).toBe(scope!.workspaceId);
    expect(authorization.sourceRunId).toBe(scope!.github.sourceRunId);
    expect(authorization.sourceRunAttempt).toBe(scope!.github.sourceRunAttempt);
  }
  for (const execution of executions) {
    const owner = authorizations.find(
      (row) => row.authorizationId === execution.authorizationId,
    );
    expect(owner, "execution has no observed authorization").toBeDefined();
    expect(execution.workspaceId).toBe(owner!.workspaceId);
    expect(execution.repositoryConnectionId).toBe(
      owner!.repositoryConnectionId,
    );
    expect(execution.sourceRunId).toBe(owner!.sourceRunId);
    expect(execution.sourceRunAttempt).toBe(owner!.sourceRunAttempt);
  }
  const matchedNative = new Set<string>();
  const rows = results.map((result) => {
    const scope = f.scopes[result.index]!;
    const ownedAuthorizations = authorizations.filter(
      (row) => row.repositoryConnectionId === scope.repositoryConnectionId,
    );
    const ownedExecutions = executions.filter(
      (row) => row.repositoryConnectionId === scope.repositoryConnectionId,
    );
    expect(
      ownedAuthorizations.length,
      "duplicate original authorization",
    ).toBeLessThanOrEqual(1);
    expect(
      ownedExecutions.length,
      "duplicate original execution",
    ).toBeLessThanOrEqual(1);
    const authorization = ownedAuthorizations[0],
      execution = ownedExecutions[0];
    const completion = completions.find(
      (row) => row.executionId === execution?.executionId,
    );
    const refs = new Set(
      (authorization
        ? [
            authorization.gatewayExecutionCanonicalJson,
            ...authorization.gatewayAllocationExecutions.map(
              (row) => row.gatewayExecutionCanonicalJson,
            ),
          ]
        : []
      ).flatMap((value) =>
        value
          ? [parseReviewRunGatewayExecutionBinding(value).executionRef]
          : [],
      ),
    );
    for (const ref of refs) matchedNative.add(ref);
    const requests = [...f.native.requests.values()].filter((row) =>
      refs.has(row.executionRef),
    );
    for (const request of requests) {
      const account = f.native.accounts.get(request.admission.accountRef);
      expect(account?.ownerRef, "model request escaped its workspace").toBe(
        "rrw_" + digest("rr-workspace-owner-v1\0" + scope.workspaceId),
      );
      expect(
        f.native.executions.get(request.executionRef)?.intent.accountRefs,
      ).toContain(request.admission.accountRef);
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
      publications: scope.github.comments.length,
      nativeEntries: requests.length,
      nativePendingEntries: nativePending,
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
    };
  });
  return {
    rows,
    actualWorkspaceCount: new Set(authorizations.map((row) => row.workspaceId))
      .size,
    unmatchedNativeExecutions: [...f.native.executions.keys()].filter(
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

const cases = mode === "burst" ? steps : [0];
(enabled ? it : it.skip).each(cases)(
  `one relay accounts for ${mode} original Actions (burst size %i)`,
  async (reviews) => {
    const sourceBefore = await captureSource();
    const baselinePath = process.env.REVIEW_ROUTER_RELAY_BASELINE_REPORT;
    if (mode !== "burst" && !baselinePath)
      throw new Error("relay_load_measured_baseline_required");
    const baseline =
      mode === "burst"
        ? null
        : await readBaseline(baselinePath!, sourceBefore, false);
    const single =
      mode === "burst"
        ? null
        : await readBaseline(
            process.env.REVIEW_ROUTER_RELAY_SINGLE_REPORT ??
              path.join(path.dirname(baselinePath!), "short-1.json"),
            sourceBefore,
            true,
          );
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
    });
    let maxRssBytes = process.memoryUsage().rss,
      maxDatabaseLockWaiters = 0,
      sampleCount = 0;
    let lockSamplePending = false,
      sampleError = false;
    let samplePass = Promise.resolve();
    const sampler = setInterval(() => {
      maxRssBytes = Math.max(maxRssBytes, process.memoryUsage().rss);
      if (lockSamplePending) return;
      lockSamplePending = true;
      samplePass = f.fixture.prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'
      `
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
        expect(baseline.admissionConcurrency).toEqual(admissionBefore);
      if (single) expect(single.admissionConcurrency).toEqual(admissionBefore);
      expect(f.artifactDigest).toBe(sourceBefore.artifactSha256);
      const allResults: Run[] = [];
      const runArrival = async (
        arrival: (typeof arrivals)[number],
        start: number,
      ) => {
        const scheduledAt = start + arrival.offsetMs;
        await delay(Math.max(0, scheduledAt - performance.now()));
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
        const warmupAt = performance.now();
        await Promise.all(
          schedule.warmupArrivals.map((arrival) =>
            runArrival(arrival, warmupAt),
          ),
        );
        await delay(
          Math.max(
            0,
            warmupAt + schedule.warmup.durationMs - performance.now(),
          ),
        );
        await f.fixture.runWorkerUntilSettled(64);
        f.checkWorker();
        const warmup = await readRows(f, allResults);
        expect(
          warmup.rows.every((row) => row.outcome === "completed"),
          JSON.stringify(warmup.rows),
        ).toBe(true);
        expect(
          Object.values(
            f.fixture.routes.accountGatewayRelay!.capacity.snapshot().resources,
          ).every((resource) => resource.current === 0),
        ).toBe(true);
      }
      const before = f.fixture.routes.accountGatewayRelay!.capacity.snapshot();
      const measuredStartedAt = new Date().toISOString();
      const offeredAt = performance.now();
      // Open arrivals: later work is not held back by an earlier Action's completion.
      const pending = arrivals.map((arrival) => runArrival(arrival, offeredAt));
      const resultsPromise = Promise.all(pending);
      if (schedule) await delay(schedule.measurementDurationMs);
      const results = await resultsPromise;
      let workerHealthy = true;
      try {
        await f.fixture.runWorkerUntilSettled(64);
        f.checkWorker();
      } catch {
        // Preserve original-work accounting before failing the qualification.
        // Exception bodies may contain transport details and are not evidence.
        workerHealthy = false;
      }
      clearInterval(sampler);
      await samplePass;
      const endedAt = performance.now();
      const capacity =
        f.fixture.routes.accountGatewayRelay!.capacity.snapshot();
      const observed = await readRows(f, allResults);
      const measuredIndices = new Set(results.map((row) => row.index));
      const rows = observed.rows
        .filter((row) => measuredIndices.has(row.index))
        .sort((a, b) => a.index - b.index);
      const completed = rows.filter(
        (row) => row.outcome === "completed",
      ).length;
      const elapsedMs = endedAt - offeredAt;
      const inFlightMs =
        capacity.resources.inFlight.slotMs - before.resources.inFlight.slotMs;
      const retainedMs =
        capacity.resources.sessions.slotMs - before.resources.sessions.slotMs;
      const drained =
        Object.values(capacity.resources).every(
          (resource) => resource.current === 0,
        ) &&
        [...f.native.executions.values()].every(
          (execution) => execution.closed,
        ) &&
        f.native.closeAttempts.every(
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
        isDeepStrictEqual(
          sourceBefore.sourceDigests,
          sourceAfter.sourceDigests,
        );
      const admissionAfter = await admissionMode(f);
      const admissionUnchanged = isDeepStrictEqual(
        admissionBefore,
        admissionAfter,
      );
      const admissionUnconfounded =
        admissionUnchanged &&
        admissionBefore.activated &&
        admissionBefore.legacyProviderVoteIndex === null;
      const completeCohort =
        completed === arrivals.length &&
        observed.unmatchedNativeExecutions === 0;
      const resourceCostsAvailable =
        completeCohort &&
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
      const schedulingLagMs = distribution(
        rows.map((row) => row.schedulingLagMs),
      );
      const ordinaryLatencyLimitMs =
        single?.singleP95Ms === null || !single
          ? null
          : single.singleP95Ms * 1.5;
      const ordinaryLatencyMet =
        ordinaryLatencyLimitMs === null
          ? null
          : firstModelToPublicationMs.p95 !== null &&
            firstModelToPublicationMs.p95 <= ordinaryLatencyLimitMs;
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
                .map(
                  (row) => (row.publishedAt ?? endedAt) - offeredAt - 300_000,
                ),
            )
          : null;
      const estimatedDrainMs =
        mode === "overload" && resourceCostsAvailable
          ? (backlogAtRecovery! /
              (baseline!.observedBatchReviewsPerSecond * 0.5)) *
            1000
          : null;
      const measuredNativeRequests = [...f.native.requests.values()].filter(
        (row) => row.startedAt >= offeredAt,
      );
      const measuredNativeExecutions = [...f.native.executions.values()].filter(
        (row) => row.preparedAt >= offeredAt,
      );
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
        sourceAfter,
        sourceUnchanged,
        artifactSha256: f.artifactDigest,
        nodeVersion: process.version,
        actionProcessConfiguration,
        postgresqlVersion: admissionBefore.postgresqlVersion,
        admissionConcurrency: admissionBefore,
        admissionAfter,
        admissionUnchanged,
        relayInstances: 1,
        seededWorkspaces: 4,
        activeWorkspaces: observed.actualWorkspaceCount,
        offeredWorkspaces: new Set(rows.map((row) => row.workspace)).size,
        maxSessions: 16,
        maxInFlight: 6,
        waitBudgetMs: 0,
        maxWaits: 0,
        fixtureTurnsPerReviewer: 7,
        reviewersPerReview: profile === "parallel" ? 2 : 1,
        requestDelayMs,
        closeDelayMs,
        slowFirstRequestMs: profile === "slow" ? slowFirstRequestMs : null,
        arrivalIntervalMs: mode === "burst" ? arrivalIntervalMs : null,
        measuredStartedAt,
        measuredEndedAt: new Date().toISOString(),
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
        unpublishedOriginalsAtStop: rows.filter(
          (row) => row.publishedAt === null,
        ).length,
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
        publicationMs: distribution(
          rows.flatMap((row) =>
            row.publicationMs === null ? [] : [row.publicationMs],
          ),
        ),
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
          f.native.closeAttempts.flatMap((attempt) =>
            attempt.startedAt < offeredAt ||
            attempt.acknowledgedAt === undefined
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
          drained,
          resourceCostsAvailable,
          unavailableReason: resourceCostsAvailable
            ? null
            : "censored_undrained_changed_source_or_upstream_admission_confounder",
          ordinaryLatencyLimitMs,
          ordinaryLatencyMet,
          steadyRateFloor,
          sustainedRateQualified:
            mode === "steady" &&
            resourceCostsAvailable &&
            ordinaryLatencyMet &&
            elapsedMs >= 3_600_000 &&
            (completed * 1000) / elapsedMs >= steadyRateFloor! &&
            schedulingLagMs.p95 !== null &&
            schedulingLagMs.p95 <= 2 * workerTickMs,
          overloadDrainQualified:
            mode === "overload" &&
            resourceCostsAvailable &&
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
          uniqueRequests: f.native.requests.size,
          measuredRequests: measuredNativeRequests.length,
          maxActive: f.native.maxActive,
          preparations: f.native.preparations.length,
          closeAcks: f.native.closes.length,
          pendingCloseAcks: f.native.closeAttempts.filter(
            (attempt) => attempt.acknowledgedAt === undefined,
          ).length,
          remainingExecutions: [...f.native.executions.values()].filter(
            (row) => !row.closed,
          ).length,
          unmatchedNativeExecutions: observed.unmatchedNativeExecutions,
          unfinishedRequests: [...f.native.requests.values()].filter(
            (row) => !row.completed,
          ).length,
        },
        sampledHarnessProcessRssMaxBytes: maxRssBytes,
        sampledDatabaseLockWaiters: sampleCount ? maxDatabaseLockWaiters : null,
        databaseSamples: sampleCount,
        databaseSamplingFailed: sampleError,
        workerHealthy,
        httpFailures: f.httpFailures,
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
          "Real compiled Action, one production API/worker/relay and PostgreSQL; synthetic agent, SCM and Gateway/provider HTTP. RSS is sampled for the whole harness process. A completed batch rate is not sustained capacity.",
      };
      await writeFile(
        path.resolve(
          `tmp/review-relay-scalability/${profile}-${mode === "burst" ? reviews : mode}.json`,
        ),
        JSON.stringify(report, null, 2) + "\n",
      );
      expect(sourceUnchanged, "source changed during the measurement").toBe(
        true,
      );
      expect(
        sourceBefore.actionTrackedFilesStatus,
        "the pinned compiled Action inputs have local modifications",
      ).toBe("");
      expect(
        admissionUnchanged,
        "admission mode changed during the measurement",
      ).toBe(true);
      expect(admissionBefore.postgresqlMajor).toBe("17");
      expect(
        Object.values(outcomeCounts).reduce((sum, count) => sum + count, 0),
      ).toBe(arrivals.length);
      expect(new Set(rows.map((row) => row.index)).size).toBe(arrivals.length);
      expect(observed.unmatchedNativeExecutions).toBe(0);
      expect(capacity.resources.ingress.peak).toBeLessThanOrEqual(6);
      expect(capacity.resources.inFlight.peak).toBeLessThanOrEqual(6);
      expect(capacity.resources.sessions.peak).toBeLessThanOrEqual(16);
      const expectedEntries = 7 * (profile === "parallel" ? 2 : 1);
      for (const row of rows) {
        expect(row.nativeEntries).toBeLessThanOrEqual(expectedEntries);
        if (row.outcome === "completed")
          expect(row.nativeEntries).toBe(expectedEntries);
      }
      expect(sampleError).toBe(false);
      expect(workerHealthy, "worker failed during the measurement").toBe(true);
      if (mode !== "overload" && !burstAccountingOnly) {
        expect(
          rows.filter((row) => row.outcome !== "completed"),
          JSON.stringify(rows),
        ).toEqual([]);
        expect(drained).toBe(true);
        expect(f.native.requests.size).toBe(totalReviews * expectedEntries);
        expect(f.native.closes.length).toBe(f.native.preparations.length);
      }
      if (mode === "steady")
        expect(
          report.qualification.sustainedRateQualified,
          JSON.stringify(report.qualification),
        ).toBe(true);
      if (mode === "overload")
        expect(
          report.qualification.overloadDrainQualified,
          JSON.stringify(report.qualification),
        ).toBe(true);
      if (estimatedDrainMs !== null && observedDrainMs !== null)
        expect(observedDrainMs).toBeLessThanOrEqual(
          estimatedDrainMs * 1.5 + 2 * workerTickMs,
        );
    } finally {
      clearInterval(sampler);
      await samplePass;
      await f.close();
    }
  },
  mode === "steady"
    ? 4_200_000
    : mode === "overload"
      ? 1_800_000
      : 300_000 + Math.max(...steps) * arrivalIntervalMs,
);
