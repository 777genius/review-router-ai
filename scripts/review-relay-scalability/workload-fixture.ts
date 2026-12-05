import { mkdir, mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import path from "node:path";
import Fastify from "fastify";
import { createPrismaClient } from "../../packages/platform/db/src/index";
import {
  registerReviewActionV2ProtocolInfoRoute,
  registerReviewEvidenceV2Routes,
  registerReviewExecutionV2Routes,
  registerReviewPublicationRequestV2Routes,
  registerReviewRunControlV2Routes,
  registerReviewSnapshotReadV2Routes,
} from "../../packages/features/action-control-plane/src/v2/interface/index";
import { reviewerPlanDescriptorDigest } from "../../packages/shared/src/index";
import { ReviewActionV2ProtocolErrorCode } from "../../packages/protocol-review-action-v2/src/index";
import { registerReviewRunGatewayCheckoutRoute } from "../../apps/api/src/review-run-gateway-checkout";
import { registerReviewRunGatewayRelayRoutes } from "../../apps/api/src/review-run-gateway-relay";
import { registerReviewRunSkillsRoute } from "../../apps/api/src/review-run-skills";
import { nativeGateway } from "../../apps/api/src/test-support/gateway-paired-fixture";
import {
  createReviewActionV2E2EHarness,
  resetReviewActionV2E2EDatabase,
} from "../review-action-v2-production-e2e/support/review-action-v2-e2e-harness";
import { createActionFixture } from "./action-fixture";
import { requireRelayDatabaseUrl } from "./database-safety.ts";
import { createGitHubFixture, recordHttpFailure } from "./github-fixture";
import { attachPhaseObservation } from "./phase-observation";
import { createScopes, models, profileId } from "./scope-fixture";
import {
  summarizeWorkerError,
  summarizeWorkerFailure,
} from "./worker-diagnostics";

const errorCodes = new Set<string>([
  ...Object.values(ReviewActionV2ProtocolErrorCode),
  "relay_saturated",
  "relay_unknown",
  "relay_unavailable",
  "authorization_denied",
  "admission_limited",
  "checkout_saturated",
  "checkout_unavailable",
  "checkout_cancelled",
  "invalid_request",
]);
const effects = new Set([
  "not_dispatched",
  "dispatch_started",
  "completed",
  "effect_unknown",
]);

export function readSafeHttpFailure(payload: unknown) {
  let error: unknown;
  if (typeof payload === "string" && payload.length <= 16_384) {
    try {
      error = JSON.parse(payload)?.error;
    } catch {
      // Non-JSON failure bodies carry no safe structured evidence.
    }
  }
  const detail =
    typeof error === "object" && error !== null
      ? (error as { code?: unknown; errorCode?: unknown; effect?: unknown })
      : {};
  const code =
    typeof error === "string" ? error : (detail.code ?? detail.errorCode);
  return {
    code:
      typeof code === "string" && errorCodes.has(code) ? code : "unclassified",
    effect:
      typeof detail.effect === "string" && effects.has(detail.effect)
        ? detail.effect
        : null,
  };
}

export type WorkloadOptions = {
  databaseUrl: string;
  actionSourceDir: string;
  reviews: number;
  requestDelayMs: number;
  profile: "short" | "slow" | "parallel";
  slowFirstRequestMs?: number;
  closeDelayMs?: number;
  retryDeadlineAtMs?: number;
};

export const workloadDatabaseTopology = {
  production: { pools: 1, maxConnections: 12, sharedBy: ["api", "worker"] },
  observer: {
    pools: 1,
    maxConnections: 1,
    preflight: "pg_stat_activity_lock_waiters",
  },
} as const;

export async function createWorkloadFixture(options: WorkloadOptions) {
  requireRelayDatabaseUrl(options.databaseUrl);
  // One production composition, pool and relay serve every scope. The SQL
  // observer owns a separate connection so sampling cannot occupy that pool.
  const networkFetch = globalThis.fetch;
  await mkdir(path.resolve("tmp/review-relay-scalability"), {
    recursive: true,
  });
  const root = await mkdtemp(
    path.resolve("tmp/review-relay-scalability/work-"),
  );
  let nativeFixture: Awaited<ReturnType<typeof nativeGateway>> | undefined;
  let fixture:
    | Awaited<ReturnType<typeof createReviewActionV2E2EHarness>>
    | undefined;
  let observer: ReturnType<typeof createPrismaClient> | undefined;
  const app = Fastify({ logger: false });
  let workerTimer: ReturnType<typeof setInterval> | undefined;
  let workerPass = Promise.resolve(),
    workerRunning = false,
    workerPaused = false;
  let workerError: unknown;
  const workerDiagnostics = {
    maintenancePasses: 0,
    returnedFailureCount: 0,
    returnedFailures: [] as Array<
      ReturnType<typeof summarizeWorkerFailure> & { observedAtMs: number }
    >,
    thrownFailureCount: 0,
    thrownFailures: [] as Array<{
      observedAtMs: number;
      error: ReturnType<typeof summarizeWorkerError>;
    }>,
    recoveryFailureCount: 0,
    recoveryFailures: [] as Array<{
      observedAtMs: number;
      error: ReturnType<typeof summarizeWorkerError>;
    }>,
  };
  const checkWorker = () => {
    if (workerDiagnostics.thrownFailureCount > 0)
      throw new Error("load_worker_failed", { cause: workerError });
    if (workerDiagnostics.returnedFailureCount > 0)
      throw new Error("load_worker_returned_failures");
  };
  const httpFailures: Record<string, number> = {};
  const protocolFailures: Array<Record<string, unknown>> = [];
  const close = async () => {
    clearInterval(workerTimer);
    const failures: unknown[] = [];
    for (const cleanup of [
      () => workerPass,
      () => app.close(),
      () => fixture?.close(),
      () => observer?.$disconnect(),
      () => nativeFixture?.close(),
      () => {
        globalThis.fetch = networkFetch;
      },
      () => rm(root, { recursive: true, force: true }),
    ]) {
      try {
        await cleanup();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length)
      throw new AggregateError(failures, "load_fixture_cleanup_failed");
  };
  try {
    const native = (nativeFixture = await nativeGateway({
      requestDelayMs: options.requestDelayMs,
      ...(options.closeDelayMs === undefined
        ? {}
        : { closeDelayMs: options.closeDelayMs }),
      ...(options.profile === "slow"
        ? { slowFirstRequestMs: options.slowFirstRequestMs ?? 60_000 }
        : {}),
    }));
    await resetReviewActionV2E2EDatabase(options.databaseUrl);
    const action = await createActionFixture(root, options.actionSourceDir);
    const parallel = options.profile === "parallel";
    const limits = {
      requests: 8,
      concurrency: 1,
      requestBytes: 1048576,
      outputBytes: 1048576,
      tokens: 16384,
    };
    fixture = await createReviewActionV2E2EHarness(options.databaseUrl, {
      modelTransport: "account_gateway",
      repositoryProviderSelection: "none",
      agentProfiles: [action.approved],
      observeRecoveryFailure: (error) => {
        workerDiagnostics.recoveryFailureCount += 1;
        if (workerDiagnostics.recoveryFailures.length < 64)
          workerDiagnostics.recoveryFailures.push({
            observedAtMs: performance.now(),
            error: summarizeWorkerError(error),
          });
      },
      ...(parallel
        ? {
            reviewerPlanProfile: {
              planVersion: 2 as const,
              descriptorDigest: reviewerPlanDescriptorDigest,
            },
          }
        : {}),
      gatewayFixtureOrigin: native.origin,
      environmentOverrides: {
        REVIEW_ROUTER_ACCOUNT_GATEWAY_POLICY: JSON.stringify({
          profiles: [{ profileRef: profileId, limits }],
        }),
        REVIEW_ROUTER_ACCOUNT_GATEWAY_RELAY_ENABLED: "1",
        REVIEW_ROUTER_ACCOUNT_GATEWAY_ORIGIN: native.origin,
        REVIEW_ROUTER_ACCOUNT_GATEWAY_RUN_CONTROL_BEARER:
          "disposable-multi-control",
        REVIEW_ROUTER_ACCOUNT_GATEWAY_RELAY_POLICY: JSON.stringify({
          profiles: [
            {
              profile: {
                profileId,
                protocol: "openai-responses",
                modelIds: models,
                authKinds: ["api_key"],
              },
              outputTokens: limits.tokens,
            },
          ],
          ingressBytes: 1048576,
          requestTimeoutMs: 90_000,
          waitBudgetMs: 0,
          maxWaits: 0,
          maxSessions: 16,
          maxInFlight: 6,
        }),
      },
    });
    const shared = fixture;
    const runMaintenance = shared.runWorkerMaintenanceOnce.bind(shared);
    shared.runWorkerMaintenanceOnce = async () => {
      workerDiagnostics.maintenancePasses += 1;
      try {
        const result = await runMaintenance();
        workerDiagnostics.returnedFailureCount += result.failures.length;
        for (const failure of result.failures) {
          if (workerDiagnostics.returnedFailures.length >= 64) break;
          workerDiagnostics.returnedFailures.push({
            observedAtMs: performance.now(),
            ...summarizeWorkerFailure(failure),
          });
        }
        return result;
      } catch (error) {
        workerDiagnostics.thrownFailureCount += 1;
        if (workerDiagnostics.thrownFailures.length < 64)
          workerDiagnostics.thrownFailures.push({
            observedAtMs: performance.now(),
            error: summarizeWorkerError(error),
          });
        throw error;
      }
    };
    const scopes = await createScopes(
      shared,
      action,
      native,
      options.reviews,
      parallel,
    );
    attachPhaseObservation(app, scopes);
    const externalFetch = createGitHubFixture(
      scopes,
      action.repository,
      native.origin,
      networkFetch,
    );
    globalThis.fetch = externalFetch;
    // This header is fixture-only observation, never an authorization input.
    app.addHook("onSend", async (request, reply, payload) => {
      const index = request.headers["x-review-load-index"];
      const scope =
        typeof index === "string" ? scopes[Number(index)] : undefined;
      if (reply.statusCode < 400 || !scope) return payload;
      recordHttpFailure(
        scope,
        {
          httpStatus: reply.statusCode,
          ...readSafeHttpFailure(payload),
        },
        performance.now(),
      );
      return payload;
    });
    registerReviewActionV2ProtocolInfoRoute(app);
    await registerReviewRunControlV2Routes(app, {
      ...shared.routes.runControl,
      recordProtocolRejection: ({ requestId: _requestId, ...diagnostic }) => {
        void _requestId;
        if (protocolFailures.length < 64) protocolFailures.push(diagnostic);
      },
    });
    await registerReviewRunSkillsRoute(app, shared.routes.reviewSkills!);
    await registerReviewExecutionV2Routes(app, shared.routes.execution);
    await registerReviewEvidenceV2Routes(app, shared.routes.evidence);
    await registerReviewSnapshotReadV2Routes(app, shared.routes.snapshot);
    await registerReviewPublicationRequestV2Routes(
      app,
      shared.routes.publication,
    );
    await registerReviewRunGatewayCheckoutRoute(
      app,
      shared.routes.accountGatewayCheckout!,
    );
    await registerReviewRunGatewayRelayRoutes(
      app,
      shared.routes.accountGatewayRelay!,
    );
    app.get<{ Params: { index: string } }>(
      "/__oidc/:index",
      async (request) => {
        const scope = scopes[Number(request.params.index)];
        if (!scope) throw new Error("load_scope_missing");
        return { value: await shared.createOidcToken(scope.github) };
      },
    );
    app.all("/__github/*", async (request, reply) => {
      const response = await externalFetch(
        `https://api.github.com/${request.url.slice("/__github/".length)}`,
        {
          method: request.method,
          headers: Object.fromEntries(
            Object.entries(request.headers)
              .filter(([, value]) => value !== undefined)
              .map(([key, value]) => [
                key,
                Array.isArray(value) ? value.join(",") : value!,
              ]),
          ),
          ...(request.body === undefined
            ? {}
            : { body: JSON.stringify(request.body) }),
        },
      );
      return reply
        .status(response.status)
        .type("application/json")
        .send(await response.text());
    });
    app.addHook("onResponse", async (_request, reply) => {
      if (reply.statusCode >= 400)
        httpFailures[String(reply.statusCode)] =
          (httpFailures[String(reply.statusCode)] ?? 0) + 1;
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const origin = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    const checkReadinessDeadline = () => {
      if (
        options.retryDeadlineAtMs !== undefined &&
        performance.now() >= options.retryDeadlineAtMs
      )
        throw new Error("load_worker_readiness_deadline_reached");
    };
    checkReadinessDeadline();
    const observerClient = (observer = createPrismaClient({
      databaseUrl: options.databaseUrl,
      poolMax: workloadDatabaseTopology.observer.maxConnections,
    }));
    const sampleDatabaseLockWaiters = () =>
      observerClient.$queryRaw<Array<{ count: bigint }>>`
        SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'
      `;
    // Complete the actual sampling query before offers. Its original connection
    // budget and any failure remain effective; setup never retries this query.
    await sampleDatabaseLockWaiters();
    // Establish worker readiness before Action offers, through the same observed
    // maintenance method used under load. This is one pass, not an error retry
    // or a new deadline; any failure still fails setup and runs full cleanup.
    checkReadinessDeadline();
    await shared.runWorkerMaintenanceOnce();
    checkWorker();
    checkReadinessDeadline();
    workerTimer = setInterval(() => {
      if (workerRunning || workerPaused) return;
      workerRunning = true;
      workerPass = shared
        .runWorkerMaintenanceOnce()
        .then(() => undefined)
        .catch((error: unknown) => {
          workerError ??= error;
        })
        .finally(() => {
          workerRunning = false;
        });
    }, 200);
    return {
      root,
      native,
      fixture: shared,
      scopes,
      artifactDigest: action.artifactDigest,
      httpFailures,
      protocolFailures,
      workerDiagnostics,
      sampleDatabaseLockWaiters,
      databaseObserverPreflightPassed: true as const,
      run: (
        index: number,
        arrival: { scheduledAt?: number; offeredAt?: number } = {},
      ) =>
        action.run({
          index,
          ...arrival,
          github: scopes[index]!.github,
          origin,
          audience: shared.env.REVIEW_ROUTER_ACTION_OIDC_AUDIENCE!,
        }),
      checkWorker,
      drainWorker: async (input: { resumeAfter?: boolean } = {}) => {
        // Arriving work need not settle at every tick. Stop admitting background
        // passes before the existing finite drain so the two cannot overlap.
        workerPaused = true;
        try {
          await workerPass;
          // Still attempt cleanup after an observed failure; the final health
          // check preserves it even if a later maintenance pass recovers.
          await shared.runWorkerUntilSettled(
            64,
            options.retryDeadlineAtMs === undefined
              ? {}
              : { retryDeadlineAtMs: options.retryDeadlineAtMs },
          );
          checkWorker();
        } finally {
          if (input.resumeAfter) workerPaused = false;
        }
      },
      close,
    };
  } catch (error) {
    const cleanupErrors: unknown[] = [];
    try {
      await close();
    } catch (cleanupError) {
      cleanupErrors.push(cleanupError);
    }
    if (cleanupErrors.length)
      throw new AggregateError(
        [error, ...cleanupErrors],
        "load_fixture_setup_and_cleanup_failed",
        { cause: error },
      );
    throw error;
  }
}
