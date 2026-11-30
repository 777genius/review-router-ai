import { pruneGitLabConsent } from "@reviewrouter/features-auth/gitlab-connection";
import {
  emptyOutboxBatchResult,
  readPositiveIntegerEnv,
} from "./worker-options";
import { createWorkerIdentityLifecycle } from "./worker-identity-deployment";
import type { CentralLifecycleWorker } from "./central-lifecycle-worker-runtime";
import { createOutboxFailureDiagnostics } from "./outbox-failure-diagnostics";
import { createReviewHistoryFeature } from "@reviewrouter/features-review-history/composition";
import {
  createReviewHistoryChangedHandler,
  reviewHistoryHandlerDefinition,
} from "./review-history-worker-runtime";
import { createReviewStatisticsFeature } from "@reviewrouter/features-review-statistics/composition";
import { createReviewStatisticsSettlementCapture } from "./review-statistics-settlement-capture";
import {
  createReviewStatisticsSettledHandler,
  reviewStatisticsHandlerDefinition,
} from "./review-statistics-worker-runtime";
import { createHash, randomUUID } from "node:crypto";
import { config as loadDotenv } from "dotenv";
import { App } from "@octokit/app";
import {
  reviewRequestIngressEventType,
  reviewRequestIngressEventVersion,
  reviewRequestedDispatchCleanupEventType,
  reviewRequestedDispatchCleanupEventVersion,
  reviewRequestedStartNoticeEventType,
  reviewRequestedStartNoticeEventVersion,
} from "@reviewrouter/features-review-executions";
import { PrismaReviewExecutionStore } from "@reviewrouter/features-review-executions/composition";
import {
  githubReviewRequestIngressEventType,
  githubReviewRequestIngressEventVersion,
} from "@reviewrouter/features-github-installations";
import {
  PrismaActionOidcReplayNonceStore,
  pruneExpiredActionOidcReplayNonces,
} from "@reviewrouter/features-action-control-plane";
import {
  OctokitConflictReviewGitHubGateway,
  PrismaConflictReviewRepository,
} from "@reviewrouter/features-conflict-review";
import { createConflictReviewDetectionRequestedHandler } from "@reviewrouter/features-conflict-review/outbox";
import { PrismaAuditLogRepository } from "@reviewrouter/features-audit-log/composition";
import {
  OctokitOrgRulesetSetupGateway,
  PrismaOrgRulesetProvisioningRepository,
} from "@reviewrouter/features-org-ruleset-provisioning";
import { createOrgRulesetProvisioningRequestedHandler } from "@reviewrouter/features-org-ruleset-provisioning/outbox";
import {
  PrismaOutboxEventRepository,
  processOutboxBatch,
  type OutboxHandler,
  type OutboxHandlerDefinition,
} from "@reviewrouter/features-outbox";
import { PrismaMemoryUsageEventRepository } from "@reviewrouter/features-memory/infrastructure";
import { MemoryKnowledgeError } from "@reviewrouter/features-memory";
import { createMemoryKnowledgeRuntime } from "@reviewrouter/features-memory/composition";
import { PrismaWorkspaceMemorySettings } from "@reviewrouter/features-review-config/composition";
import {
  PrismaRateLimitStore,
  pruneExpiredRateLimitBuckets,
} from "@reviewrouter/features-rate-limits";
import {
  PrismaReviewSnapshotRepository,
  pruneExpiredReviewSnapshots,
} from "@reviewrouter/features-review-snapshots";
import {
  PrismaReviewExecutionCheckpointRepository,
  pruneExpiredReviewExecutionCheckpoints,
} from "@reviewrouter/features-review-execution-checkpoints";
import { ReconcileExpiredActiveTurn } from "@reviewrouter/features-review-investigations";
import {
  NodeSha256InvestigationDigest,
  PrismaInvestigationStore,
} from "@reviewrouter/features-review-investigations/composition";
import { PrismaReviewRunAuthorizationRepository } from "@reviewrouter/features-review-run-control/composition";
import { PrismaInvestigationShadowEvidenceStore } from "@reviewrouter/features-review-evidence/composition";
import {
  OctokitGitHubRepositorySource,
  PrismaRepositoryConnectionRepository,
} from "@reviewrouter/features-repositories";
import { createInstallationSyncRequestedHandler } from "@reviewrouter/features-repositories/outbox";
import {
  createPrismaClient,
  runtimeDatabaseExecutionBudget,
} from "@reviewrouter/platform-db";
import {
  isConflictReviewFallbackAllowedForRepository,
  isConflictReviewFallbackEnabled,
  readGitHubAppPrivateKey,
  resolveReviewRouterActionRef,
  resolveReviewRouterPublicApiUrl,
} from "@reviewrouter/platform-config";
import { ConsoleLogger } from "@reviewrouter/platform-logger";
import { PostgresLeaseLock } from "@reviewrouter/platform-locks";
import { SystemClock } from "@reviewrouter/shared";
import { createMemoryUsageTelemetryMaintenance } from "./memory-maintenance";
import {
  createMemoryKnowledgeWorker,
  memoryKnowledgeCommandHandler,
  legacyMemoryOutboxHandlers,
} from "./memory-knowledge-worker";
import {
  runOutboxWorkerLoop,
  runOutboxWorkerOnce,
  safeWorkerErrorSummary,
  sleep,
} from "./outbox-worker-loop";
import {
  createWorkerBatchProcessor,
  runWorkerBatch,
  type WorkerBatchOperations,
} from "./worker-batch";
import { registerWorkerShutdown } from "./worker-shutdown";
import { InvestigationPrunerMaintenanceAdapter } from "./review-investigation-maintenance-adapter";
import { WorkerInvestigationExecutionAuthority } from "./review-investigation-execution-authority";
import {
  createReviewInvestigationMaintenanceFeature,
  createReviewInvestigationMaintenanceRuntime,
} from "./review-investigation-maintenance-runtime";
import {
  createReviewV2WorkerFeature,
  reviewExecutionFinalizedEventType,
  reviewExecutionFinalizedEventVersion,
} from "./review-v2-worker-runtime";
import { createProductionReviewV2WorkerRuntime } from "./review-v2-production-runtime";
import { PrismaRepositoryIdentitySynchronizer } from "./repository-identity-synchronization";
import { createSdkGrowthPublicationFeature } from "./sdk-growth-publication-composition";
import { SDK_GROWTH_PUBLICATION_HANDLER } from "./sdk-growth-publication-runtime";

loadDotenv({ path: "../../.env.local", override: false });
loadDotenv({ path: "../../.env", override: false });
loadDotenv({ path: ".env.local", override: false });
loadDotenv({ path: ".env", override: false });

const logger = new ConsoleLogger();
const failureDiagnostics = createOutboxFailureDiagnostics(logger);

async function main(): Promise<void> {
  resolveReviewRouterPublicApiUrl();
  logger.info("ReviewRouter worker booted", {
    mode: process.env.NODE_ENV ?? "development",
  });

  const prisma = createPrismaClient({
    executionBudget: runtimeDatabaseExecutionBudget,
  });
  const shutdown = registerWorkerShutdown((signal) => {
    logger.info("ReviewRouter worker shutdown requested", { signal });
  });
  let ownedIdentity: CentralLifecycleWorker | undefined;
  try {
    const identity = await createWorkerIdentityLifecycle({
      prisma,
      signal: shutdown.signal,
    });
    ownedIdentity = identity;
    const clock = new SystemClock();
    const memoryRuntime = await createMemoryKnowledgeRuntime({
      prisma,
      env: process.env,
      workspaceSettings: (workspaceId, transaction) =>
        new PrismaWorkspaceMemorySettings(prisma).read(
          workspaceId,
          transaction,
        ),
    });
    const memoryWorker = createMemoryKnowledgeWorker({
      generation: memoryRuntime.generation,
      enabled: memoryRuntime.enabled,
      service: memoryRuntime.forAccess({
        async authorize() {
          throw new MemoryKnowledgeError("forbidden");
        },
        async verifySource() {
          throw new MemoryKnowledgeError("forbidden");
        },
        async sourceApplicable() {
          return false;
        },
      }),
      now: () => clock.now(),
      warn: (message, metadata) => logger.warn(message, metadata),
      async quarantineLegacy(event, targetIdentityDigest) {
        if (!event.workspaceId) return;
        await prisma.auditEvent.createMany({
          skipDuplicates: true,
          data: [
            {
              id: `memory-cutover:${event.id}`,
              workspaceId: event.workspaceId,
              actor: "system:memory-cutover-worker",
              action: "memory.legacy_event.quarantined",
              targetType: "outbox_event",
              targetId: event.id,
              metadata: {
                eventType: event.type,
                eventVersion: event.version,
                aggregateId: event.aggregateId,
                targetIdentityDigest,
                disposition: "operator_input_required",
              },
              createdAt: clock.now(),
            },
          ],
        });
      },
    });
    const history = await createReviewHistoryFeature({ prisma });
    const statistics = await createReviewStatisticsFeature({ prisma });
    const settlementHook = createReviewStatisticsSettlementCapture(
      statistics.outboxWriter,
    );
    const reviewV2Worker = createReviewV2WorkerFeature({
      env: process.env,
      createEnabledRuntime: () => {
        const githubAppId = process.env.GITHUB_APP_ID?.trim();
        const githubPrivateKey = readGitHubAppPrivateKey();
        if (!githubAppId || !githubPrivateKey) {
          throw new Error("review_v2_worker_github_app_credentials_missing");
        }
        return createProductionReviewV2WorkerRuntime({
          prisma,
          clock,
          env: process.env,
          githubAppId,
          githubPrivateKey,
          settlementHook,
          logger,
          ...(process.env.REVIEW_ROUTER_REVIEW_HISTORY_CAPTURE === "1"
            ? { historyWriter: history.writer }
            : {}),
        });
      },
    });
    // Activation belongs to the validated completion owner, never report-only hosts.
    if (reviewV2Worker.enabled) await statistics.activateCapture();
    const sdkGrowthPrivateKey = readGitHubAppPrivateKey();
    const sdkGrowthPublication = createSdkGrowthPublicationFeature({
      env: process.env,
      prisma,
      ...(process.env.GITHUB_APP_ID
        ? { githubAppId: process.env.GITHUB_APP_ID }
        : {}),
      ...(sdkGrowthPrivateKey ? { githubPrivateKey: sdkGrowthPrivateKey } : {}),
    });
    const handlers = [
      ...memoryWorker.handlers,
      createReviewStatisticsSettledHandler(statistics.projector),
      createReviewHistoryChangedHandler(history.projector),
      ...createOutboxHandlers(prisma, clock),
      ...reviewV2Worker.handlers,
      ...sdkGrowthPublication.handlers,
    ];
    if (handlers.length === 0) {
      logger.warn(
        "ReviewRouter worker has no outbox handlers; maintenance tasks still enabled",
      );
    }

    const outbox = new PrismaOutboxEventRepository(prisma);
    const pruneRateLimits = createRateLimitMaintenance(prisma, clock);
    const pruneActionOidcReplayNonces = createActionOidcReplayNonceMaintenance(
      prisma,
      clock,
    );
    const pruneReviewSnapshots = createReviewSnapshotMaintenance(prisma, clock);
    const pruneReviewExecutionCheckpoints =
      createReviewExecutionCheckpointMaintenance(prisma, clock);
    const reviewInvestigationMaintenance =
      createReviewInvestigationMaintenanceRunner(prisma, clock, history.writer);
    const pruneMemoryUsageTelemetry =
      createMemoryUsageTelemetryMaintenanceRunner(prisma, clock);
    const limit = readPositiveIntegerEnv("REVIEW_ROUTER_OUTBOX_BATCH_SIZE", 25);
    const processingStaleAfterMs = readPositiveIntegerEnv(
      "REVIEW_ROUTER_OUTBOX_PROCESSING_STALE_MS",
      15 * 60 * 1000,
    );
    const heartbeatIntervalMs = readPositiveIntegerEnv(
      "REVIEW_ROUTER_OUTBOX_HEARTBEAT_MS",
      Math.max(1_000, Math.floor(processingStaleAfterMs / 3)),
    );
    const claimOwnerHash = createHash("sha256")
      .update(randomUUID())
      .digest("hex");
    const takeoverEnabled =
      process.env.REVIEW_ROUTER_OUTBOX_FENCED_TAKEOVER_ENABLED === "1";
    const operations: WorkerBatchOperations = {
      centralIdentityLifecycle: () => identity.runMaintenance(),
      pruneScmConsent: () => pruneGitLabConsent(prisma),
      sdkGrowthMaintenance: () => sdkGrowthPublication.runMaintenance(),
      processOutbox: async () =>
        handlers.length > 0
          ? await processOutboxBatch(
              {
                limit,
                handlers,
                knownHandlers: knownOutboxHandlers,
                claimOwnerHash,
                processingLeaseMs: processingStaleAfterMs,
                heartbeatIntervalMs,
                takeoverEnabled,
                signal: shutdown.signal,
              },
              {
                outbox,
                clock,
                failureObserver: failureDiagnostics.outbox,
              },
            )
          : emptyOutboxBatchResult(),
      pruneRateLimits,
      pruneActionOidcReplayNonces,
      pruneReviewSnapshots,
      pruneReviewExecutionCheckpoints,
      reviewInvestigationMaintenance: () =>
        reviewInvestigationMaintenance.runMaintenance(),
      memoryMaintenance: () => memoryWorker.runMaintenance(),
      pruneMemoryUsageTelemetry,
      reviewV2Maintenance: () =>
        reviewV2Worker.runMaintenance({ signal: shutdown.signal }),
    };

    if (process.env.REVIEW_ROUTER_WORKER_ONCE === "1") {
      await runOutboxWorkerOnce({
        processor: {
          processBatch: () =>
            runWorkerBatch(operations, { signal: shutdown.signal }),
        },
        logger,
      });
      return;
    }

    const summary = await runOutboxWorkerLoop(
      {
        signal: shutdown.signal,
        idleDelayMs: readPositiveIntegerEnv(
          "REVIEW_ROUTER_WORKER_IDLE_MS",
          5000,
        ),
        busyDelayMs: readPositiveIntegerEnv(
          "REVIEW_ROUTER_WORKER_BUSY_MS",
          250,
        ),
        errorDelayMs: readPositiveIntegerEnv(
          "REVIEW_ROUTER_WORKER_ERROR_MS",
          5000,
        ),
      },
      {
        processor: createWorkerBatchProcessor(operations, {
          signal: shutdown.signal,
        }),
        logger,
        sleep,
      },
    );
    logger.info("ReviewRouter worker stopped", summary);
  } finally {
    try {
      await ownedIdentity?.close();
    } finally {
      try {
        await prisma.$disconnect();
      } finally {
        shutdown.dispose();
      }
    }
  }
}

const knownOutboxHandlers = [
  reviewHistoryHandlerDefinition,
  {
    type: reviewRequestedDispatchCleanupEventType,
    version: reviewRequestedDispatchCleanupEventVersion,
  },
  {
    type: reviewRequestedStartNoticeEventType,
    version: reviewRequestedStartNoticeEventVersion,
  },
  reviewStatisticsHandlerDefinition,
  {
    type: githubReviewRequestIngressEventType,
    version: githubReviewRequestIngressEventVersion,
  },
  {
    type: reviewRequestIngressEventType,
    version: reviewRequestIngressEventVersion,
  },
  {
    type: reviewExecutionFinalizedEventType,
    version: reviewExecutionFinalizedEventVersion,
  },
  { type: "installation.sync_requested", version: 1 },
  { type: "org_ruleset.provision_requested", version: 1 },
  { type: "conflict_review.detection_requested", version: 1 },
  memoryKnowledgeCommandHandler,
  ...legacyMemoryOutboxHandlers,
  SDK_GROWTH_PUBLICATION_HANDLER,
] as const satisfies readonly OutboxHandlerDefinition[];

function createOutboxHandlers(
  prisma: ReturnType<typeof createPrismaClient>,
  clock: SystemClock,
): readonly OutboxHandler[] {
  const appId = process.env.GITHUB_APP_ID;
  const privateKey = readGitHubAppPrivateKey();
  if (!appId || !privateKey) {
    logger.warn("GitHub App credentials missing; installation sync disabled");
    return [];
  }

  const handlers: OutboxHandler[] = [
    createInstallationSyncRequestedHandler({
      github: new OctokitGitHubRepositorySource({
        appId,
        privateKey,
      }),
      repositories: new PrismaRepositoryConnectionRepository(prisma),
      repositoryIdentities: new PrismaRepositoryIdentitySynchronizer(
        prisma,
        clock,
      ),
      clock,
      syncPolicy: {
        maxRepositories: readPositiveIntegerEnv(
          "REVIEW_ROUTER_MAX_REPOSITORIES_PER_SYNC",
          250,
        ),
      },
    }),
    createOrgRulesetProvisioningRequestedHandler({
      provisioning: new PrismaOrgRulesetProvisioningRepository(prisma),
      lock: new PostgresLeaseLock(prisma),
      createSetupGateway: createOrgRulesetSetupGatewayFactory({
        appId,
        privateKey,
      }),
      auditLog: new PrismaAuditLogRepository(prisma),
      clock,
      actionRef: resolveReviewRouterActionRef(),
      apiUrl: resolveReviewRouterPublicApiUrl(),
      runtimeConfigMode: "oidc",
    }),
  ];
  if (isConflictReviewFallbackEnabled()) {
    const conflictReviewRolloutPolicy = {
      isConflictReviewFallbackAllowed(input: {
        readonly repositoryFullName: string;
      }) {
        return isConflictReviewFallbackAllowedForRepository(
          input.repositoryFullName,
        );
      },
    };
    handlers.push(
      createConflictReviewDetectionRequestedHandler({
        repositories: new PrismaConflictReviewRepository(prisma),
        github: new OctokitConflictReviewGitHubGateway({
          appId,
          privateKey,
        }),
        rolloutPolicy: conflictReviewRolloutPolicy,
        clock,
        logger,
        failureObserver: failureDiagnostics.conflict,
      }),
    );
  }
  return handlers;
}

function createOrgRulesetSetupGatewayFactory(input: {
  readonly appId: string;
  readonly privateKey: string;
}): (githubInstallationId: string) => Promise<OctokitOrgRulesetSetupGateway> {
  const app = new App({
    appId: input.appId,
    privateKey: input.privateKey,
  });
  return async (githubInstallationId) =>
    new OctokitOrgRulesetSetupGateway(
      await app.getInstallationOctokit(Number(githubInstallationId)),
    );
}

function createRateLimitMaintenance(
  prisma: ReturnType<typeof createPrismaClient>,
  clock: SystemClock,
): () => Promise<void> {
  const rateLimits = new PrismaRateLimitStore(prisma);
  const limit = readPositiveIntegerEnv(
    "REVIEW_ROUTER_RATE_LIMIT_PRUNE_BATCH_SIZE",
    500,
  );
  const intervalMs = readPositiveIntegerEnv(
    "REVIEW_ROUTER_RATE_LIMIT_PRUNE_INTERVAL_MS",
    5 * 60 * 1000,
  );
  let lastAttemptAtMs = 0;

  return async () => {
    const now = clock.now();
    if (now.getTime() - lastAttemptAtMs < intervalMs) {
      return;
    }
    lastAttemptAtMs = now.getTime();

    try {
      const result = await pruneExpiredRateLimitBuckets(
        { expiredBefore: now, limit },
        { rateLimits },
      );
      if (result.deleted > 0) {
        logger.info("ReviewRouter pruned expired rate limit buckets", result);
      }
    } catch (error: unknown) {
      logger.warn("ReviewRouter rate limit maintenance failed", {
        safeErrorSummary: safeWorkerErrorSummary(error),
      });
    }
  };
}

function createActionOidcReplayNonceMaintenance(
  prisma: ReturnType<typeof createPrismaClient>,
  clock: SystemClock,
): () => Promise<void> {
  const replayNonces = new PrismaActionOidcReplayNonceStore(prisma);
  const limit = readPositiveIntegerEnv(
    "REVIEW_ROUTER_ACTION_OIDC_REPLAY_NONCE_PRUNE_BATCH_SIZE",
    500,
  );
  const intervalMs = readPositiveIntegerEnv(
    "REVIEW_ROUTER_ACTION_OIDC_REPLAY_NONCE_PRUNE_INTERVAL_MS",
    5 * 60 * 1000,
  );
  let lastAttemptAtMs = 0;

  return async () => {
    const now = clock.now();
    if (now.getTime() - lastAttemptAtMs < intervalMs) {
      return;
    }
    lastAttemptAtMs = now.getTime();

    try {
      const result = await pruneExpiredActionOidcReplayNonces(
        { expiredBefore: now, limit },
        { replayNonces },
      );
      if (result.deleted > 0) {
        logger.info("ReviewRouter pruned expired action OIDC replay nonces", {
          deleted: result.deleted,
        });
      }
    } catch (error: unknown) {
      logger.warn("ReviewRouter action OIDC replay nonce maintenance failed", {
        safeErrorSummary: safeWorkerErrorSummary(error),
      });
    }
  };
}

function createReviewSnapshotMaintenance(
  prisma: ReturnType<typeof createPrismaClient>,
  clock: SystemClock,
): () => Promise<void> {
  const snapshots = new PrismaReviewSnapshotRepository(prisma);
  const limit = readPositiveIntegerEnv(
    "REVIEW_ROUTER_REVIEW_SNAPSHOT_PRUNE_BATCH_SIZE",
    500,
  );
  const intervalMs = readPositiveIntegerEnv(
    "REVIEW_ROUTER_REVIEW_SNAPSHOT_PRUNE_INTERVAL_MS",
    5 * 60 * 1000,
  );
  let lastAttemptAtMs = 0;

  return async () => {
    const now = clock.now();
    if (now.getTime() - lastAttemptAtMs < intervalMs) return;
    lastAttemptAtMs = now.getTime();

    try {
      const result = await pruneExpiredReviewSnapshots(
        { expiredBefore: now, limit },
        { snapshots },
      );
      if (result.deleted > 0) {
        logger.info("ReviewRouter pruned expired review snapshots", result);
      }
    } catch (error: unknown) {
      logger.warn("ReviewRouter review snapshot maintenance failed", {
        safeErrorSummary: safeWorkerErrorSummary(error),
      });
    }
  };
}

function createReviewExecutionCheckpointMaintenance(
  prisma: ReturnType<typeof createPrismaClient>,
  clock: SystemClock,
): () => Promise<void> {
  const checkpoints = new PrismaReviewExecutionCheckpointRepository(prisma);
  const limit = readPositiveIntegerEnv(
    "REVIEW_ROUTER_REVIEW_EXECUTION_CHECKPOINT_PRUNE_BATCH_SIZE",
    500,
  );
  const intervalMs = readPositiveIntegerEnv(
    "REVIEW_ROUTER_REVIEW_EXECUTION_CHECKPOINT_PRUNE_INTERVAL_MS",
    5 * 60 * 1000,
  );
  let lastAttemptAtMs = 0;

  return async () => {
    const now = clock.now();
    if (now.getTime() - lastAttemptAtMs < intervalMs) return;
    lastAttemptAtMs = now.getTime();

    try {
      const result = await pruneExpiredReviewExecutionCheckpoints(
        { expiredBefore: now, limit },
        { checkpoints },
      );
      if (result.deleted > 0) {
        logger.info(
          "ReviewRouter pruned expired review execution checkpoints",
          result,
        );
      }
    } catch (error: unknown) {
      logger.warn(
        "ReviewRouter review execution checkpoint maintenance failed",
        { safeErrorSummary: safeWorkerErrorSummary(error) },
      );
    }
  };
}

function createReviewInvestigationMaintenanceRunner(
  prisma: ReturnType<typeof createPrismaClient>,
  clock: SystemClock,
  historyWriter: import("@reviewrouter/features-review-history/composition").HistoryCapture,
) {
  return createReviewInvestigationMaintenanceFeature({
    env: process.env,
    createEnabledRuntime: () => {
      const investigations = new PrismaInvestigationStore(prisma);
      const expiredTurns = new ReconcileExpiredActiveTurn(
        investigations,
        new WorkerInvestigationExecutionAuthority(
          new PrismaReviewExecutionStore(
            prisma,
            process.env.REVIEW_ROUTER_REVIEW_HISTORY_CAPTURE === "1"
              ? {
                  historyCapture: (tx, execution) =>
                    historyWriter.captureExecution(tx, execution),
                }
              : {},
          ),
          new PrismaReviewRunAuthorizationRepository(prisma),
        ),
        new NodeSha256InvestigationDigest(),
        clock,
      );
      const shadowEvidence = new PrismaInvestigationShadowEvidenceStore(prisma);
      return createReviewInvestigationMaintenanceRuntime(
        {
          privateMaterialLimit: readPositiveIntegerEnv(
            "REVIEW_ROUTER_REVIEW_INVESTIGATION_PRIVATE_MATERIAL_PRUNE_BATCH_SIZE",
            100,
          ),
          investigationLimit: readPositiveIntegerEnv(
            "REVIEW_ROUTER_REVIEW_INVESTIGATION_DOSSIER_PRUNE_BATCH_SIZE",
            100,
          ),
          shadowEvidenceLimit: readPositiveIntegerEnv(
            "REVIEW_ROUTER_REVIEW_INVESTIGATION_SHADOW_EVIDENCE_PRUNE_BATCH_SIZE",
            100,
          ),
          intervalMs: readPositiveIntegerEnv(
            "REVIEW_ROUTER_REVIEW_INVESTIGATION_PRUNE_INTERVAL_MS",
            60 * 60 * 1000,
          ),
          lockTtlMs: readPositiveIntegerEnv(
            "REVIEW_ROUTER_REVIEW_INVESTIGATION_PRUNE_LOCK_TTL_MS",
            5 * 60 * 1000,
          ),
        },
        {
          clock,
          lock: new PostgresLeaseLock(prisma),
          prune: new InvestigationPrunerMaintenanceAdapter({
            expiredTurns,
            privateMaterial: investigations,
            investigations,
            shadowEvidence,
          }),
          logger,
        },
      );
    },
  });
}

function createMemoryUsageTelemetryMaintenanceRunner(
  prisma: ReturnType<typeof createPrismaClient>,
  clock: SystemClock,
): () => Promise<void> {
  return createMemoryUsageTelemetryMaintenance(
    {
      limit: readPositiveIntegerEnv(
        "REVIEW_ROUTER_MEMORY_USAGE_EVENT_PRUNE_BATCH_SIZE",
        1000,
      ),
      retentionDays: readPositiveIntegerEnv(
        "REVIEW_ROUTER_MEMORY_USAGE_EVENT_RETENTION_DAYS",
        180,
      ),
      intervalMs: readPositiveIntegerEnv(
        "REVIEW_ROUTER_MEMORY_USAGE_EVENT_PRUNE_INTERVAL_MS",
        60 * 60 * 1000,
      ),
      lockTtlMs: readPositiveIntegerEnv(
        "REVIEW_ROUTER_MEMORY_USAGE_EVENT_PRUNE_LOCK_TTL_MS",
        5 * 60 * 1000,
      ),
    },
    {
      clock,
      usageEvents: new PrismaMemoryUsageEventRepository(prisma),
      lock: new PostgresLeaseLock(prisma),
      logger,
    },
  );
}

await main().catch((error: unknown) => {
  logger.error("ReviewRouter worker failed", {
    safeErrorSummary: safeWorkerErrorSummary(error),
  });
  process.exitCode = 1;
});
