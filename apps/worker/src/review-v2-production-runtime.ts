import { createWorkerPublicationLifecyclePort } from "./review-v2-publication-lifecycle";
import type { HistoryCapture } from "@reviewrouter/features-review-history/composition";
import { createReviewRequestedDispatchCleanupHandler } from "./review-v2-dispatch-cleanup-handler";
import { PrismaWorkspaceReviewSettings } from "@reviewrouter/features-review-config/composition";
import { assertUnreservedCheckIdentity } from "@reviewrouter/features-sdk-growth-authority";
import { createHash, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { createProgressInstallationRequester } from "./review-progress-installation-requester";
import {
  HmacActionLedgerKey,
  PrismaActionControlPlaneRepository,
} from "@reviewrouter/features-action-control-plane";
import {
  ReviewCoverageState,
  DispatchDueReviewRequestedIntents,
  RecoverReviewRequestedDispatches,
  RecoverExpiredReviewExecutions,
  ReviewObservationAttachmentKind,
  ReviewRequestedIntentService,
  type ReviewExecutionQueryPort,
} from "@reviewrouter/features-review-executions";
import {
  ProviderExecutionProfile,
  ReviewProviderKind as EvidenceProviderKind,
  ReviewTaskKind as EvidenceTaskKind,
} from "@reviewrouter/features-review-evidence";
import { PrismaReviewObservationStore } from "@reviewrouter/features-review-evidence/composition";
import { PrismaInvestigationStore } from "@reviewrouter/features-review-investigations/composition";
import { ResolveInvestigationRollout } from "@reviewrouter/features-review-investigation-operations";
import type { Logger } from "@reviewrouter/platform-logger";
import {
  EnvironmentInvestigationRolloutPolicyQuery,
  RunControlInvestigationEmergencyStopQuery,
} from "@reviewrouter/features-review-investigation-operations/composition";
import type { OutboxHandler } from "@reviewrouter/features-outbox";
import {
  PrismaReviewExecutionStore,
  PrismaReviewRequestedIntentStore,
} from "@reviewrouter/features-review-executions/composition";
import {
  createConfiguredReviewProgressCapture,
  readReviewProgressSettings,
  type ReviewProgressSettings,
} from "@reviewrouter/features-review-progress/composition";
import {
  ReviewCompletionSchedulerMode,
  PrismaReviewCompletionProcessRepository,
  PrismaReviewCompletionRecoveryFeed,
  composeReviewCompletionProcesses,
  type ReviewCompletionSettlementHook,
} from "@reviewrouter/features-review-processes/composition";
import {
  CurrentMutationAuthorityStatus,
  CurrentPublicationLifecycleStatus,
  CurrentPublicationPermitStatus,
  CurrentReviewRevisionStatus,
  CurrentReviewSafetyDecisionStatus,
  ReviewPublicationAdjudicationEvidenceStatus,
  ReviewPublicationCapability,
  ReviewPublicationEffectStrategy,
  ReviewPublicationOperationPlanningService,
  ReviewPublicationRunControlStatus,
  LiveReviewPublicationLifecycleStatus,
  ReviewPublicationTerminalOutcome,
  effectiveReviewPublicationOutcome,
  type LiveReviewPublicationLifecyclePort,
  type ReviewPublicationAttemptQueryPort,
  type ReviewPublicationResolutionHistoryPort,
  type ReviewPublicationAdjudicationEvidencePort,
  type ReviewPublicationDecisionPorts,
  type ReviewPublicationPermitIdentity,
  type ReviewPublicationReleaseLimitsQueryPort,
  type ReviewPublicationScope,
} from "@reviewrouter/features-review-publishing/v2";
import {
  GitHubReviewPublicationLifecycleAdapter,
  GitLabReviewPublicationLifecycleAdapter,
  HmacReviewCommandLedgerVerifier,
  OctokitGitHubInstallationGraphqlClientFactory,
  PrismaReviewPublicationRepository,
  PrismaReviewPublicationWorkFeed,
  PrismaReviewThreadResolutionHistory,
  createPrismaResolutionWriterQualification,
  createReviewPublicationV2Application,
  resolveReviewCommandLedgerHmacSecret,
  trustedReviewCommandLedgerAuthorsFromEnv,
  type GitHubReviewLifecycleRepositoryQueryPort,
} from "@reviewrouter/features-review-publishing/v2/composition";
import {
  ManageProducerReleases,
  ManageReviewMutationAuthority,
  ManageReviewSafetyControls,
  ProducerReleaseState,
  ResolveReviewSafetyPolicy,
  ReviewMutationAuthorityInitializationMode,
  ReviewMutationAuthorityProofCollector,
  ReviewMutationLaneKind,
  ReviewMutationMode,
  ReviewRunAuthorizationState,
  ReviewSafetyDecisionKind,
  ReviewSafetyPolicyScope,
} from "@reviewrouter/features-review-run-control";
import {
  PrismaProducerReleaseRepository,
  PrismaReviewMutationAuthorityRepository,
  PrismaReviewRunAuthorizationRepository,
  PrismaReviewSafetyControlRepository,
  PrismaScmRepositoryIdentityRepository,
  composeProductionReviewRunAuthorizationPrerequisites,
  createTrustedProducerReleaseMaterializer,
  trustedProducerReleaseMaterializationLimits,
} from "@reviewrouter/features-review-run-control/composition";
import { GitLabActivationRelease } from "./gitlab-activation-release";
import { GitLabDirectActivationFacts } from "./gitlab-direct-activation-facts";
import { GitLabDirectActivation } from "./gitlab-direct-activation";
import { GitLabDirectActivationSweep } from "./gitlab-direct-activation-sweep";
import {
  SnapshotEffectivePublicationOutcome,
  SnapshotSourceCoverageState,
  type ReviewSnapshotCommitEligibilityPort,
} from "@reviewrouter/features-review-snapshots/v2";
import {
  PrismaReviewSnapshotV2Repository,
  createReviewSnapshotV2Application,
} from "@reviewrouter/features-review-snapshots/v2/composition";
import type { createPrismaClient } from "@reviewrouter/platform-db";
import { JoseRotatingCapabilityCodec } from "@reviewrouter/platform-signed-capabilities";
import {
  positiveInteger,
  readCapabilityKeyRing,
} from "./review-v2-capability-key-config";
export {
  reviewV2CapabilityActiveKeyIdEnv,
  reviewV2CapabilityKeysEnv,
} from "./review-v2-capability-key-config";
import {
  reviewRouterWorkflowPath,
  type SystemClock,
} from "@reviewrouter/shared";
import {
  DeterministicReviewPublicationRequestFactory,
  ReviewCompletionExecutionContextAdapter,
  ReviewCompletionPublicationContextAdapter,
  ReviewCompletionSnapshotContextAdapter,
  reviewPublicationReceiptSetHash,
  reviewSnapshotSourceCoverage,
  type FinalizedArtifactIdentityQueryPort,
} from "./review-v2-context-adapters";
import {
  GitHubAppReviewV2CredentialProvider,
  ProviderNeutralReviewV2ScmCredentialRouter,
  RotatingReviewV2OperationCapabilityIssuer,
  SignedReviewV2OperationCapabilityVerifier,
  type ReviewV2GitHubRepositoryQueryPort,
} from "@reviewrouter/features-review-publishing/v2/composition";
import { ExecuteReviewV2PublicationOperation } from "@reviewrouter/features-review-publishing/v2";
import {
  ReviewV2PublicationMaintenance,
  boundedRetryDelay,
} from "./review-v2-publication-maintenance";
import {
  ReviewV2PublicationCompensationDecision,
  ReviewV2PublicationFreshnessReadStatus,
  ReviewV2ScmProvider,
  type ReviewV2PublicationCompensationPolicyPort,
  type ReviewV2PublicationFreshnessPort,
  type ReviewV2ScmLiveRevisionPort,
} from "@reviewrouter/features-review-publishing/v2";
import { createProductionReviewInvestigationPublicationEffectGate } from "./review-v2-production-publication-effect-gate";
import { composeProductionRelatedTargetPublication } from "./review-related-target-production-composition";
import {
  CanonicalReviewV2ProjectionAdapter,
  type ReviewV2FinalizedArtifactQueryPort,
} from "./review-v2-publication-payloads";
import {
  createReviewV2WorkerOwnerId,
  type ReviewV2CompletionRuntime,
  type ReviewV2ExecutionRecoveryRuntime,
  type ReviewV2PublicationMaintenanceRuntime,
  type ReviewV2ProgressMaintenanceRuntime,
} from "./review-v2-worker-runtime";
import {
  ReviewProgressPublisher,
  type ReviewProgressInstallationRequesterFactory,
} from "./review-progress-publisher";
import { createReviewRequestedStartNoticeHandler } from "./review-v2-start-notice-handler";
import { GitHubReviewRequestedStartNoticePublisher } from "./review-v2-start-notice-publisher";
import { PrismaReviewProgressPublicationStore } from "./review-progress-store";
import { ReviewProgressTerminalPromotion } from "./review-progress-terminal-promotion";
import { GitHubActionsReviewRequestedDispatchGateway } from "./review-v2-intent-dispatcher";
import { ReviewV2TerminalRunRecovery } from "./review-v2-terminal-run-recovery";
import { GitHubReviewRequestEligibilityGateway } from "./review-v2-request-eligibility-gateway";
import { createGitHubReviewRequestIngressHandler } from "./review-v2-github-request-ingress-handler";
import {
  createProviderDraftDispatchGate,
  createWorkspaceDraftDispatchGate,
} from "./review-v2-draft-dispatch-gate";
import { createGitLabReviewComponents } from "./gitlab-review-dispatch-composition";
import { GitLabPublicationLiveRevision } from "./gitlab-publication-live-revision";
import { GitLabPublicationCredentialProvider } from "./gitlab-publication-credential-provider";
import { ReviewRequestedProviderGateway } from "./review-requested-provider-gateway";
import { GitLabRepositoryIdentitySynchronizer } from "./gitlab-repository-identity-synchronization";
import { ManageScmRepositoryIdentities } from "@reviewrouter/features-review-run-control";
import { GitLabReviewRequestIngress } from "./gitlab-review-request-ingress";
import { createGitLabReviewRequestIngressHandler } from "./gitlab-review-request-ingress-handler";
import {
  ReviewRequestIngressApplicationService,
  createReviewRequestIngressHandler,
} from "./review-v2-request-ingress-handler";
import {
  ReviewV2ContextReusePublicationStatus,
  VerifyCurrentContextReusePublicationPolicy,
  type ContextReusePublicationBinding,
  type ContextReusePublicationBindingQueryPort,
  type ContextReuseProducerReleaseQueryPort,
  type ReviewV2ContextReusePublicationGuardPort,
} from "./review-v2-context-reuse-publication-guard";
import { gitLabDotCom, scmProviderCapability } from "@reviewrouter/shared/scm";

export {
  progressOutcome,
  publicationWorkProvider,
} from "./review-v2-publication-maintenance";

type PrismaClient = ReturnType<typeof createPrismaClient>;

export type ProductionReviewV2WorkerRuntime = {
  readonly runtime: ReviewV2CompletionRuntime;
  readonly wakeups: ReviewCompletionExecutionContextAdapter;
  readonly ownerIdHash: string;
  readonly dueLimit: number;
  readonly intents: {
    runMaintenance(input?: Readonly<{ signal?: AbortSignal }>): Promise<{
      readonly scanned: number;
      readonly dispatched: number;
      readonly recovered: number;
      readonly failed: number;
    }>;
  };
  readonly executionRecovery: ReviewV2ExecutionRecoveryRuntime;
  readonly publication: ReviewV2PublicationMaintenanceRuntime;
  readonly progress?: ReviewV2ProgressMaintenanceRuntime;
  readonly ingressHandlers: readonly OutboxHandler[];
};

export function createProductionReviewV2WorkerRuntime(input: {
  readonly historyWriter?: HistoryCapture;
  readonly prisma: PrismaClient;
  readonly clock: SystemClock;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly githubAppId: string;
  readonly githubPrivateKey: string;
  readonly settlementHook: ReviewCompletionSettlementHook;
  readonly logger?: Pick<Logger, "info" | "warn">;
}): ProductionReviewV2WorkerRuntime {
  const capabilityKeyRing = readCapabilityKeyRing(input.env);
  const progressSettings = readReviewProgressSettings(input.env, input.logger);
  const progressCapture =
    createConfiguredReviewProgressCapture(progressSettings);
  const historyWriter =
    input.env.REVIEW_ROUTER_REVIEW_HISTORY_CAPTURE === "1"
      ? input.historyWriter
      : undefined;
  if (input.env.REVIEW_ROUTER_REVIEW_HISTORY_CAPTURE === "1" && !historyWriter)
    throw new Error("review_history_capture_binding_required");
  const executions = new PrismaReviewExecutionStore(input.prisma, {
    ...(historyWriter
      ? {
          historyCapture: (tx, execution) =>
            historyWriter.captureExecution(tx, execution),
        }
      : {}),
    ...(progressCapture ? { progressCapture } : {}),
  });
  const expiredExecutionRecovery = new RecoverExpiredReviewExecutions(
    executions,
    executions,
    input.clock,
  );
  const observations = new PrismaReviewObservationStore(input.prisma);
  const investigations = new PrismaInvestigationStore(input.prisma);
  const resolutionWriters = createPrismaResolutionWriterQualification({
    prisma: input.prisma,
    env: input.env,
    now: () => input.clock.now(),
  });
  const resolutionHistory = new PrismaReviewThreadResolutionHistory(
    input.prisma,
  );
  const attempts = new PrismaReviewPublicationRepository(
    input.prisma,
    resolutionWriters,
  );
  const releases = new PrismaProducerReleaseRepository(input.prisma);
  const authorizations = new PrismaReviewRunAuthorizationRepository(
    input.prisma,
  );
  const authorities = new PrismaReviewMutationAuthorityRepository(input.prisma);
  const safetyControls = new PrismaReviewSafetyControlRepository(input.prisma);
  const safetyResolver = new ResolveReviewSafetyPolicy({
    clock: input.clock,
    digest: { digestUtf8: async (value) => sha256(value) },
    policyQueries: safetyControls,
    emergencyQueries: safetyControls,
  });
  const githubRepositories = new PrismaReviewV2GitHubRepositoryQuery(
    input.prisma,
  );
  const ledgerHmacSecret = resolveReviewCommandLedgerHmacSecret(input.env);
  const commandLedgers = new HmacReviewCommandLedgerVerifier(
    ledgerHmacSecret ? new HmacActionLedgerKey(ledgerHmacSecret) : null,
  );
  const protectedGitLabEnabled =
    input.env.REVIEW_ROUTER_GITLAB_PROTECTED_REVIEW_ENABLED;
  if (
    protectedGitLabEnabled !== undefined &&
    protectedGitLabEnabled !== "false" &&
    protectedGitLabEnabled !== "true"
  )
    throw new Error("gitlab_protected_review_config_invalid");
  const gitlabComponents =
    protectedGitLabEnabled === "true"
      ? createGitLabReviewComponents({ prisma: input.prisma, env: input.env })
      : undefined;
  const githubLiveLifecycle = new GitHubReviewPublicationLifecycleAdapter(
    githubRepositories,
    new OctokitGitHubInstallationGraphqlClientFactory({
      appId: input.githubAppId,
      privateKey: input.githubPrivateKey,
    }),
    commandLedgers,
    trustedReviewCommandLedgerAuthorsFromEnv(input.env),
  );
  const gitlabLiveLifecycle = gitlabComponents
    ? new GitLabReviewPublicationLifecycleAdapter({
        resolveTarget: (scope) =>
          gitlabComponents.publicationLifecycle.open(scope),
        resolveCurrentHead: async (scope) =>
          (
            await gitlabComponents.publicationLifecycle.open(scope)
          ).readCurrentHead(),
        instance: gitLabDotCom(),
      })
    : undefined;
  const decisions = createProductionPublicationDecisions({
    publications: attempts,
    resolutionHistory,
    executions,
    releases,
    authorizations,
    authorities,
    safetyResolver,
    liveLifecycle: {
      async resolve(scope) {
        const repository = await input.prisma.repositoryConnection.findFirst({
          where: {
            id: scope.repositoryConnectionId,
            workspaceId: scope.workspaceId,
            scmRepositoryIdentityId: scope.scmRepositoryIdentityId,
          },
          select: { provider: true },
        });
        if (scmProviderCapability(repository?.provider, "gatewayOnlyReview"))
          return gitlabLiveLifecycle
            ? gitlabLiveLifecycle.resolve(scope)
            : { status: LiveReviewPublicationLifecycleStatus.Unavailable };
        return githubLiveLifecycle.resolve(scope);
      },
    },
  });
  const contextReusePublicationPolicy =
    new VerifyCurrentContextReusePublicationPolicy({
      bindings: new PrismaContextReusePublicationBindingQuery(
        input.prisma,
        executions,
      ),
      releases: new ProductionContextReuseProducerReleaseQuery(releases),
      safety: safetyResolver,
      clock: input.clock,
    });
  const publicationApplication = createReviewPublicationV2Application({
    clock: input.clock,
    decisions,
    attempts,
    idempotency: attempts,
    adjudicationEvidence: productionReviewV2AdjudicationEvidence,
    commands: {
      requests: attempts,
      claims: attempts,
      claimRenewals: attempts,
      operationBegins: attempts,
      effects: attempts,
      completions: attempts,
      terminalizations: attempts,
      adjudications: attempts,
    },
    enabledCapabilities: productionReviewV2PublicationCapabilities(),
  });
  const artifacts = new PrismaReviewV2ArtifactQuery(
    input.prisma,
    executions,
    releases,
  );
  const projections = new CanonicalReviewV2ProjectionAdapter(
    artifacts,
    async (scope) => {
      const repository = await input.prisma.repositoryConnection.findFirst({
        where: {
          id: scope.repositoryConnectionId,
          workspaceId: scope.workspaceId,
          scmRepositoryIdentityId: scope.scmRepositoryIdentityId,
        },
        select: { provider: true },
      });
      if (
        !repository ||
        (!scmProviderCapability(repository.provider, "workflowProvisioning") &&
          !scmProviderCapability(repository.provider, "gatewayOnlyReview"))
      )
        throw new Error("review_publication_provider_unavailable");
      return repository.provider;
    },
  );
  const publicationPlanner = new ReviewPublicationOperationPlanningService(
    new RunControlPublicationLimitsQuery(releases),
  );
  const executionContext = new ReviewCompletionExecutionContextAdapter(
    executions,
  );
  const publicationContext = new ReviewCompletionPublicationContextAdapter(
    executions,
    attempts,
    publicationApplication,
    new DeterministicReviewPublicationRequestFactory(
      projections,
      publicationPlanner,
      attempts,
    ),
  );
  const snapshots = new PrismaReviewSnapshotV2Repository(input.prisma);
  const artifactIdentities = new PrismaFinalizedArtifactIdentityQuery(
    input.prisma,
  );
  const snapshotApplication = createReviewSnapshotV2Application({
    commands: snapshots,
    queries: snapshots,
    eligibility: new PrismaReviewSnapshotEligibility(
      executions,
      attempts,
      artifactIdentities,
    ),
  });
  const snapshotContext = new ReviewCompletionSnapshotContextAdapter(
    executions,
    artifactIdentities,
    attempts,
    snapshots,
    snapshotApplication,
    projections,
    snapshots,
  );
  const claimDurationMs = positiveInteger(
    input.env.REVIEW_ROUTER_REVIEW_V2_COMPLETION_CLAIM_MS,
    60_000,
    "review_v2_completion_claim_ms_invalid",
  );
  const completion = composeReviewCompletionProcesses({
    processes: new PrismaReviewCompletionProcessRepository(
      input.prisma,
      input.settlementHook,
      historyWriter
        ? {
            beforeMutation: (tx, id) => historyWriter.beforeCompletion(tx, id),
            changed: (tx, next, previous) =>
              historyWriter.captureCompletion(tx, next, previous),
          }
        : undefined,
    ),
    executions: executionContext,
    publications: publicationContext,
    snapshots: snapshotContext,
    clock: input.clock,
    ids: { nextClaimId: () => `review-v2-completion-${randomUUID()}` },
    claimDurationMs,
    retryDelayMs: boundedRetryDelay,
    schedulerMode: ReviewCompletionSchedulerMode.Enabled,
    recoveryFeed: new PrismaReviewCompletionRecoveryFeed(input.prisma),
    recoveryPageSize: positiveInteger(
      input.env.REVIEW_ROUTER_REVIEW_V2_RECOVERY_PAGE_SIZE,
      100,
      "review_v2_recovery_page_size_invalid",
    ),
  });
  if (completion.schedulers.mode !== ReviewCompletionSchedulerMode.Enabled) {
    throw new Error("review_v2_completion_scheduler_not_enabled");
  }
  const githubProvider = new GitHubAppReviewV2CredentialProvider(
    {
      appId: input.githubAppId,
      privateKey: input.githubPrivateKey,
    },
    githubRepositories,
    projections,
    assertUnreservedCheckIdentity,
    trustedReviewCommandLedgerAuthorsFromEnv(input.env),
  );
  const gitlabRevision = gitlabComponents
    ? new GitLabPublicationLiveRevision(gitlabComponents.publicationLifecycle)
    : undefined;
  const freshness = new ProductionReviewV2Freshness(
    decisions,
    [githubProvider, ...(gitlabRevision ? [gitlabRevision] : [])],
    contextReusePublicationPolicy,
  );
  const gitlabProvider = gitlabRevision
    ? new GitLabPublicationCredentialProvider(
        input.prisma,
        projections,
        freshness,
        input.env,
        gitlabComponents!.instances,
      )
    : undefined;
  const operationCapabilityIssuer =
    new RotatingReviewV2OperationCapabilityIssuer(
      capabilityKeyRing,
      input.clock,
    );
  const capabilityCodec = new JoseRotatingCapabilityCodec(capabilityKeyRing);
  const credentials = new ProviderNeutralReviewV2ScmCredentialRouter(
    [githubProvider, ...(gitlabProvider ? [gitlabProvider] : [])],
    new SignedReviewV2OperationCapabilityVerifier(
      { verify: (request) => capabilityCodec.verify(request) },
      input.clock,
    ),
  );
  const ownerIdHash = createReviewV2WorkerOwnerId(
    `${hostname()}:${process.pid}:${randomUUID()}`,
  );
  const requestedIntents = new PrismaReviewRequestedIntentStore(
    input.prisma,
    historyWriter
      ? {
          historyCapture: {
            register: (tx, intent, metadata) =>
              historyWriter.register(tx, intent, metadata),
            changed: (tx, intent, previous) =>
              historyWriter.captureIntent(tx, intent, previous),
          },
        }
      : {},
  );
  const intentService = new ReviewRequestedIntentService(
    requestedIntents,
    requestedIntents,
  );
  const intentPrerequisites =
    composeProductionReviewRunAuthorizationPrerequisites({
      githubAppId: input.githubAppId,
      githubAppPrivateKey: input.githubPrivateKey,
      env: input.env,
      releases,
      digest: { digestUtf8: async (value) => sha256(value) },
    });
  const workspaceReviewSettings = new PrismaWorkspaceReviewSettings(
    input.prisma,
  );
  const requestEligibility = new GitHubReviewRequestEligibilityGateway({
    appId: input.githubAppId,
    privateKey: input.githubPrivateKey,
  });
  const ingressApplicationDependencies = {
    intents: intentService,
    revisions: intentPrerequisites.revisionResolver,
    eligibility: requestEligibility,
    digest: { digestUtf8: async (value: string) => sha256(value) },
    clock: input.clock,
    reviewDrafts: (workspaceId: string) =>
      workspaceReviewSettings.reviewDrafts(workspaceId),
  } as const;
  const ingressApplication = new ReviewRequestIngressApplicationService(
    ingressApplicationDependencies,
  );
  const githubIntentGateway = new GitHubActionsReviewRequestedDispatchGateway(
    input.prisma,
    { appId: input.githubAppId, privateKey: input.githubPrivateKey },
    input.env.REVIEW_ROUTER_REVIEW_V2_WORKFLOW_PATH?.trim() ||
      reviewRouterWorkflowPath,
  );
  const gitlabIntentGateway = gitlabComponents?.dispatch;
  const providerIntentGateway = new ReviewRequestedProviderGateway(
    input.prisma,
    githubIntentGateway,
    gitlabIntentGateway,
  );
  const intentGateway = providerIntentGateway;
  const scmIdentities = new PrismaScmRepositoryIdentityRepository(input.prisma);
  const gitlabRepositoryIdentities = gitlabIntentGateway
    ? new GitLabRepositoryIdentitySynchronizer(
        input.prisma,
        new ManageScmRepositoryIdentities({
          clock: input.clock,
          identifiers: { nextId: (prefix) => `${prefix}:${randomUUID()}` },
          identityQueries: scmIdentities,
          identityCommands: scmIdentities,
          authorityQueries: authorities,
        }),
        gitlabComponents!.instances,
      )
    : undefined;
  const gitlabActivationBindings =
    input.env.REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON;
  const gitlabActivation =
    gitlabComponents &&
    gitlabActivationBindings &&
    input.env.REVIEW_ROUTER_REVIEW_V2_DIRECT_INITIALIZATION_ENABLED === "1" &&
    input.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_RELAY_ENABLED === "1"
      ? (() => {
          const digest = { digestUtf8: async (value: string) => sha256(value) };
          const management = new ManageProducerReleases({
            clock: input.clock,
            digest,
            protocolLimitsQueries: releases,
            protocolLimitsCommands: releases,
            operationalSloQueries: releases,
            operationalSloCommands: releases,
            releaseQueries: releases,
            releaseCommands: releases,
            absoluteProtocolMaxima: trustedProducerReleaseMaterializationLimits,
          });
          const materializer = createTrustedProducerReleaseMaterializer({
            digest,
            producerReleases: management,
            releaseQueries: releases,
            protocolLimitsQueries: releases,
            operationalSloQueries: releases,
          });
          const release = new GitLabActivationRelease(
            gitlabActivationBindings,
            intentPrerequisites.releaseAttestations,
            materializer,
          );
          const facts = new GitLabDirectActivationFacts({
            identities: scmIdentities,
            authorities,
            prisma: input.prisma,
            inventory: gitlabComponents.activationInventory,
            release,
            safety: safetyResolver,
            completionWorkerConfigured:
              completion.schedulers.mode ===
              ReviewCompletionSchedulerMode.Enabled,
            directInitializationEnabled: true,
          });
          const unavailable = async (): Promise<never> => {
            throw new Error("gitlab_activation_operation_unsupported");
          };
          const mutation = new ManageReviewMutationAuthority({
            clock: input.clock,
            queries: authorities,
            commands: authorities,
            proofs: new ReviewMutationAuthorityProofCollector({
              digest,
              facts: {
                inspectDirectV2InitializationFacts: (query) =>
                  facts.inspectDirectV2InitializationFacts(query),
                inspectAbortDrainFacts: unavailable,
                inspectActivationFacts: unavailable,
                inspectResumeFacts: unavailable,
              },
            }),
            initializationPolicy: {
              selectInitializationMode: async () =>
                ReviewMutationAuthorityInitializationMode.V1,
            },
          });
          const safetyWriter = new ManageReviewSafetyControls({
            clock: input.clock,
            identifiers: { nextId: (prefix) => `${prefix}:${randomUUID()}` },
            inspections: safetyControls,
            policyCommands: safetyControls,
            emergencyCommands: safetyControls,
          });
          const sweep = new GitLabDirectActivationSweep(
            input.prisma,
            new GitLabDirectActivation({
              inventory: gitlabComponents.activationInventory,
              release,
              facts,
              authorities,
              mutation,
              safetyQueries: safetyControls,
              safetyControls: safetyWriter,
              clock: input.clock,
              digest,
            }),
            () => input.clock.now(),
            gitlabComponents.instances,
          );
          return {
            sweep,
            branchUpdate: gitlabComponents.managedBranchUpdate(release),
          };
        })()
      : undefined;
  let gitlabBranchUpdate: Promise<void> | undefined;
  const terminalRunRecovery = new ReviewV2TerminalRunRecovery(
    executions,
    requestedIntents,
    intentGateway,
    input.clock,
  );
  const executionRecovery: ReviewV2ExecutionRecoveryRuntime = {
    async execute(options) {
      const expired = await expiredExecutionRecovery.execute(options);
      const terminal = await terminalRunRecovery.execute(options);
      return {
        scanned: expired.scanned + terminal.scanned,
        recovered: expired.recovered + terminal.recovered,
        conflicts: expired.conflicts + terminal.conflicts,
        failures: expired.failures + terminal.failures,
      };
    },
  };
  const progressInstallations = createProgressInstallationRequester({
    githubAppId: input.githubAppId,
    githubPrivateKey: input.githubPrivateKey,
  });
  const progressCommentWrites = progressSettings.hostedCommentWrites;
  const ingressHandlers = [
    createReviewRequestedDispatchCleanupHandler({
      intents: requestedIntents,
      gateway: intentGateway,
    }),
    createReviewRequestedStartNoticeHandler({
      intents: requestedIntents,
      gateway: intentGateway,
      publisher: progressCommentWrites
        ? new GitHubReviewRequestedStartNoticePublisher(
            input.prisma,
            progressInstallations,
            input.clock,
            {
              allowedRepositoryFullNames:
                progressCommentWrites.allowedRepositoryFullNames,
              maxCommentPages: progressMaxCommentPages(input.env),
              minimumMutationIntervalMs: progressMinimumMutationIntervalMs(
                input.env,
              ),
            },
          )
        : null,
    }),
    createGitHubReviewRequestIngressHandler({
      repositories: new PrismaActionControlPlaneRepository(input.prisma),
      identities: new PrismaScmRepositoryIdentityRepository(input.prisma),
      authorities,
      ...(input.logger ? { logger: input.logger } : {}),
      application: ingressApplication,
      readyQuietPeriodMs: positiveInteger(
        input.env.REVIEW_ROUTER_REVIEW_V2_READY_QUIET_PERIOD_MS,
        15_000,
        "review_v2_ready_quiet_period_invalid",
      ),
      draftQuietPeriodMs: positiveInteger(
        input.env.REVIEW_ROUTER_REVIEW_V2_DRAFT_QUIET_PERIOD_MS,
        45_000,
        "review_v2_draft_quiet_period_invalid",
      ),
      retentionMs: positiveInteger(
        input.env.REVIEW_ROUTER_REVIEW_V2_INTENT_RETENTION_MS,
        2_592_000_000,
        "review_v2_intent_retention_invalid",
      ),
    }),
    createReviewRequestIngressHandler(ingressApplicationDependencies),
    ...(gitlabComponents
      ? [
          createGitLabReviewRequestIngressHandler(
            new GitLabReviewRequestIngress({
              authority: gitlabComponents.ingressAuthority,
              intents: intentService,
              reviewDrafts: (workspaceId) =>
                workspaceReviewSettings.reviewDrafts(workspaceId),
              digestUtf8: async (value) => sha256(value),
              now: () => input.clock.now(),
              readyQuietPeriodMs: positiveInteger(
                input.env.REVIEW_ROUTER_REVIEW_V2_READY_QUIET_PERIOD_MS,
                15_000,
                "review_v2_ready_quiet_period_invalid",
              ),
              draftQuietPeriodMs: positiveInteger(
                input.env.REVIEW_ROUTER_REVIEW_V2_DRAFT_QUIET_PERIOD_MS,
                45_000,
                "review_v2_draft_quiet_period_invalid",
              ),
              retentionMs: positiveInteger(
                input.env.REVIEW_ROUTER_REVIEW_V2_INTENT_RETENTION_MS,
                2_592_000_000,
                "review_v2_intent_retention_invalid",
              ),
            }),
          ),
        ]
      : []),
  ] as const;
  const intentClaimDurationMs = positiveInteger(
    input.env.REVIEW_ROUTER_REVIEW_V2_INTENT_CLAIM_MS,
    60_000,
    "review_v2_intent_claim_ms_invalid",
  );
  const intentDispatchResolutionTimeoutMs = positiveInteger(
    input.env.REVIEW_ROUTER_REVIEW_V2_INTENT_DISPATCH_RESOLUTION_TIMEOUT_MS,
    300_000,
    "review_v2_intent_dispatch_resolution_timeout_ms_invalid",
  );
  const intentAuthorizationResolutionTimeoutMs = positiveInteger(
    input.env.REVIEW_ROUTER_REVIEW_V2_INTENT_AUTHORIZATION_TIMEOUT_MS,
    1_800_000,
    "review_v2_intent_authorization_timeout_ms_invalid",
  );
  const intentRetryMs = positiveInteger(
    input.env.REVIEW_ROUTER_REVIEW_V2_INTENT_RETRY_MS,
    30_000,
    "review_v2_intent_retry_ms_invalid",
  );
  const intentRetentionMs = positiveInteger(
    input.env.REVIEW_ROUTER_REVIEW_V2_INTENT_RETENTION_MS,
    2_592_000_000,
    "review_v2_intent_retention_ms_invalid",
  );
  const intentMaxDispatchAttempts = positiveInteger(
    input.env.REVIEW_ROUTER_REVIEW_V2_INTENT_MAX_DISPATCH_ATTEMPTS,
    3,
    "review_v2_intent_max_dispatch_attempts_invalid",
  );
  const intentIds = {
    nextClaimId: () => `review-request-dispatch-${randomUUID()}`,
    nextRequestId: () => `review-request-${randomUUID()}`,
  };
  const intentDigest = { digestUtf8: async (value: string) => sha256(value) };
  const intentDispatchPolicy = {
    claimDurationMs: intentClaimDurationMs,
    dispatchResolutionDelayMs: intentRetryMs,
    dispatchResolutionTimeoutMs: intentDispatchResolutionTimeoutMs,
    authorizationResolutionDelayMs: intentRetryMs,
    authorizationResolutionTimeoutMs: intentAuthorizationResolutionTimeoutMs,
    retryDelayMs: intentRetryMs,
    retentionMs: intentRetentionMs,
    maxDispatchAttempts: intentMaxDispatchAttempts,
  };
  const githubDraftDispatchGate = createWorkspaceDraftDispatchGate({
    reviewDrafts: (workspaceId) =>
      workspaceReviewSettings.reviewDrafts(workspaceId),
    findGitHubRepository: async (repositoryConnectionId) => {
      const repository = await input.prisma.repositoryConnection.findUnique({
        where: { id: repositoryConnectionId },
        select: {
          workspaceId: true,
          fullName: true,
          installation: { select: { githubInstallationId: true } },
        },
      });
      return repository?.installation
        ? {
            workspaceId: repository.workspaceId,
            fullName: repository.fullName,
            githubInstallationId: String(
              repository.installation.githubInstallationId,
            ),
          }
        : null;
    },
    eligibility: requestEligibility,
  });
  const draftDispatchGate =
    providerIntentGateway && gitlabIntentGateway
      ? createProviderDraftDispatchGate({
          reviewDrafts: (workspaceId) =>
            workspaceReviewSettings.reviewDrafts(workspaceId),
          provider: (input) => providerIntentGateway.provider(input),
          github: githubDraftDispatchGate,
          gitlab: (input) => gitlabIntentGateway.canDispatchNonDraft(input),
        })
      : githubDraftDispatchGate;
  const intentDispatcher = new DispatchDueReviewRequestedIntents(
    requestedIntents,
    requestedIntents,
    intentGateway,
    input.clock,
    intentIds,
    intentDigest,
    intentDispatchPolicy,
    draftDispatchGate,
  );
  const intentRecovery = new RecoverReviewRequestedDispatches(
    requestedIntents,
    requestedIntents,
    intentGateway,
    input.clock,
    { ids: intentIds, digest: intentDigest },
    intentDispatchPolicy,
  );
  let preparationWasSaturated = false;
  let submissionWasSaturated = false;
  const publicationExecutor = new ExecuteReviewV2PublicationOperation(
    {
      digestUtf8: sha256,
      attempts,
      application: publicationApplication,
      freshness,
      compensation: conservativeCompensationPolicy,
      operationCapabilities: operationCapabilityIssuer,
      credentials,
      capabilityIdentity: {
        activeSigningKeyId: async () =>
          (await capabilityKeyRing.activeSigningKey()).keyId,
      },
      effectGate: createProductionReviewInvestigationPublicationEffectGate({
        resolutionWriters,
        resolutionHistory,
        executions,
        observations,
        ...composeProductionRelatedTargetPublication({
          authorizations,
          releases,
          identities: scmIdentities,
          observations,
          executions,
          history: resolutionHistory,
          gitlabSource: gitlabLiveLifecycle
            ? {
                provider: "gitlab",
                resolveForReview: (scope) =>
                  gitlabLiveLifecycle.resolveForReview(scope),
              }
            : null,
        }),
        investigations,
        authorizations,
        rollout: new ResolveInvestigationRollout(
          new EnvironmentInvestigationRolloutPolicyQuery(input.env),
          new RunControlInvestigationEmergencyStopQuery({
            findApplicable: async (target) =>
              (
                await safetyControls.findApplicableReviewSafetyEmergencyControls(
                  {
                    workspaceId: target.workspaceId,
                    repositoryConnectionId: target.repositoryConnectionId,
                    scmRepositoryIdentityId: target.scmRepositoryIdentityId,
                  },
                )
              ).map((control) => ({
                global: control.scope.scope === ReviewSafetyPolicyScope.Global,
                stopped: control.stopped,
              })),
          }),
        ),
      }),
      clock: input.clock,
    },
    {
      claimDurationMs: positiveInteger(
        input.env.REVIEW_ROUTER_REVIEW_V2_PUBLICATION_CLAIM_MS,
        60_000,
        "review_v2_publication_claim_ms_invalid",
      ),
      minimumMutationLeaseMs: positiveInteger(
        input.env.REVIEW_ROUTER_REVIEW_V2_MIN_MUTATION_LEASE_MS,
        30_000,
        "review_v2_min_mutation_lease_ms_invalid",
      ),
      maxMarkerPages: positiveInteger(
        input.env.REVIEW_ROUTER_REVIEW_V2_MAX_MARKER_PAGES,
        100,
        "review_v2_max_marker_pages_invalid",
      ),
    },
  );
  const publication = new ReviewV2PublicationMaintenance(
    new PrismaReviewPublicationWorkFeed(input.prisma),
    publicationExecutor,
    input.clock,
    ownerIdHash,
    {
      limit: positiveInteger(
        input.env.REVIEW_ROUTER_REVIEW_V2_PUBLICATION_BATCH_SIZE,
        10,
        "review_v2_publication_batch_size_invalid",
      ),
      minimumRetryMs: positiveInteger(
        input.env.REVIEW_ROUTER_REVIEW_V2_PUBLICATION_RETRY_MS,
        5_000,
        "review_v2_publication_retry_ms_invalid",
      ),
    },
  );
  const progress = createHostedReviewProgressRuntime({
    prisma: input.prisma,
    clock: input.clock,
    env: input.env,
    settings: progressSettings,
    requestForInstallation: progressInstallations,
    ownerIdHash,
    ...(input.logger ? { logger: input.logger } : {}),
  });
  const runtime: ReviewV2CompletionRuntime = {
    wake: completion.wake,
    advance: completion.advance,
    schedulers: {
      mode: ReviewCompletionSchedulerMode.Enabled,
      due: completion.schedulers.due,
      recovery: completion.schedulers.recovery,
    },
  };
  return {
    runtime,
    wakeups: executionContext,
    ownerIdHash,
    dueLimit: positiveInteger(
      input.env.REVIEW_ROUTER_REVIEW_V2_DUE_LIMIT,
      25,
      "review_v2_due_limit_invalid",
    ),
    intents: {
      runMaintenance: async (admission = {}) => {
        const limit = positiveInteger(
          input.env.REVIEW_ROUTER_REVIEW_V2_INTENT_BATCH_SIZE,
          10,
          "review_v2_intent_batch_size_invalid",
        );
        if (gitlabRepositoryIdentities) {
          try {
            const identitySync = await gitlabRepositoryIdentities.synchronize(
              Math.min(limit, 100),
            );
            if (identitySync.failed)
              input.logger?.warn(
                "GitLab repository identity synchronization failed",
                { count: identitySync.failed },
              );
          } catch {
            input.logger?.warn(
              "GitLab repository identity synchronization unavailable",
            );
          }
        }
        if (gitlabActivation) {
          try {
            const activation = await gitlabActivation.sweep.run(1);
            if (activation.failed)
              input.logger?.warn("GitLab review activation failed", {
                count: activation.failed,
              });
          } catch {
            input.logger?.warn("GitLab review activation unavailable");
          }
          // Runs beside maintenance, one at a time, so that slow GitLab calls
          // never hold back dispatch. A stopped update resumes from its receipt.
          gitlabBranchUpdate ??= gitlabActivation.branchUpdate
            .run(1)
            .then((update) => {
              if (update.failed)
                input.logger?.warn("GitLab managed branch update failed", {
                  count: update.failed,
                });
            })
            .catch(() => {
              input.logger?.warn("GitLab managed branch update unavailable");
            })
            .finally(() => {
              gitlabBranchUpdate = undefined;
            });
        }
        if (gitlabComponents) {
          try {
            const rotation = await gitlabComponents.publisherRotation.run(1);
            if (rotation.failed)
              input.logger?.warn("GitLab publisher rotation failed", {
                count: rotation.failed,
              });
          } catch {
            input.logger?.warn("GitLab publisher rotation unavailable");
          }
          try {
            const sync = await gitlabComponents.metadataSync.synchronize(1);
            if (sync.failed)
              input.logger?.warn(
                "GitLab repository metadata synchronization failed",
                { count: sync.failed },
              );
          } catch {
            input.logger?.warn(
              "GitLab repository metadata synchronization unavailable",
            );
          }
        }
        const recovery = await intentRecovery.execute({ limit, ...admission });
        const dispatch = await intentDispatcher.execute({
          ownerIdHash,
          limit,
          ...admission,
        });
        if (dispatch.schedulingUnavailable > 0) {
          input.logger?.warn("Review scheduling configuration is missing", {
            code: "review_scheduling_state_incomplete",
            count: dispatch.schedulingUnavailable,
          });
        }
        if (dispatch.preparationSaturated && !preparationWasSaturated) {
          input.logger?.warn("Review request preparation capacity exhausted", {
            inFlight: dispatch.preparationsInFlight,
          });
        } else if (!dispatch.preparationSaturated && preparationWasSaturated) {
          input.logger?.info("Review request preparation capacity recovered");
        }
        preparationWasSaturated = dispatch.preparationSaturated;
        if (dispatch.submissionSaturated && !submissionWasSaturated) {
          input.logger?.warn("Review request submission capacity exhausted", {
            inFlight: dispatch.submissionsInFlight,
          });
        } else if (!dispatch.submissionSaturated && submissionWasSaturated) {
          input.logger?.info("Review request submission capacity recovered");
        }
        submissionWasSaturated = dispatch.submissionSaturated;
        return {
          scanned: recovery.scanned + dispatch.scanned,
          dispatched: dispatch.dispatched,
          recovered: recovery.recovered,
          failed: recovery.failed + dispatch.failed,
        };
      },
    },
    executionRecovery,
    publication,
    ...(progress ? { progress } : {}),
    ingressHandlers,
  };
}

function progressMinimumMutationIntervalMs(
  env: Readonly<Record<string, string | undefined>>,
): number {
  return positiveInteger(
    env.REVIEW_ROUTER_PROGRESS_MIN_MUTATION_INTERVAL_MS,
    1_000,
    "review_progress_mutation_interval_ms_invalid",
  );
}

function progressMaxCommentPages(
  env: Readonly<Record<string, string | undefined>>,
): number {
  return positiveInteger(
    env.REVIEW_ROUTER_PROGRESS_MAX_COMMENT_PAGES,
    5,
    "review_progress_max_comment_pages_invalid",
  );
}

function createHostedReviewProgressRuntime(input: {
  readonly prisma: PrismaClient;
  readonly clock: SystemClock;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly settings: ReviewProgressSettings;
  readonly requestForInstallation: ReviewProgressInstallationRequesterFactory;
  readonly ownerIdHash: string;
  readonly logger?: Pick<Logger, "warn">;
}): ReviewV2ProgressMaintenanceRuntime | undefined {
  // On by default for every repository; the writes kill switch or a malformed
  // setting leaves the publisher out of the worker loop entirely.
  const writes = input.settings.hostedCommentWrites;
  if (!writes) return undefined;
  const store = new PrismaReviewProgressPublicationStore(input.prisma, {
    allowedRepositoryFullNames: writes.allowedRepositoryFullNames,
  });
  const publisher = new ReviewProgressPublisher(
    store,
    input.requestForInstallation,
    input.clock,
    input.ownerIdHash,
    {
      limit: positiveInteger(
        input.env.REVIEW_ROUTER_PROGRESS_PUBLISH_BATCH_SIZE,
        10,
        "review_progress_publish_batch_size_invalid",
      ),
      claimDurationMs: positiveInteger(
        input.env.REVIEW_ROUTER_PROGRESS_PUBLISH_CLAIM_MS,
        25_000,
        "review_progress_publish_claim_ms_invalid",
      ),
      minimumMutationIntervalMs: progressMinimumMutationIntervalMs(input.env),
      retryDelayMs: positiveInteger(
        input.env.REVIEW_ROUTER_PROGRESS_PUBLISH_RETRY_MS,
        5_000,
        "review_progress_publish_retry_ms_invalid",
      ),
      maxCommentPages: progressMaxCommentPages(input.env),
      maxFailures: positiveInteger(
        input.env.REVIEW_ROUTER_PROGRESS_MAX_FAILURES,
        10,
        "review_progress_max_failures_invalid",
      ),
    },
  );
  const promotion = new ReviewProgressTerminalPromotion(store, input.clock, {
    ...(input.logger ? { logger: input.logger } : {}),
  });
  return {
    promoteSettledExecutions: ({ settlements }) =>
      promotion.promote(settlements),
    runMaintenance: (admission) => publisher.runMaintenance(admission),
  };
}

export function productionReviewV2PublicationCapabilities(): ReadonlySet<ReviewPublicationCapability> {
  return new Set([
    ReviewPublicationCapability.Request,
    ReviewPublicationCapability.Claim,
    ReviewPublicationCapability.ClaimReconciliation,
    ReviewPublicationCapability.BeginOperation,
  ]);
}

export const productionReviewV2AdjudicationEvidence: ReviewPublicationAdjudicationEvidencePort =
  Object.freeze({
    async resolve() {
      return {
        status: ReviewPublicationAdjudicationEvidenceStatus.Unavailable,
        reason: "operator_adjudication_requires_live_inventory",
      } as const;
    },
  });

export function createProductionPublicationRunControl(input: {
  readonly authorizations: Pick<
    PrismaReviewRunAuthorizationRepository,
    "findReviewRunAuthorizationById"
  >;
  readonly releases: Pick<
    PrismaProducerReleaseRepository,
    "findProducerReleaseById"
  >;
}): ReviewPublicationDecisionPorts["runControl"] {
  return {
    async resolve(identity) {
      try {
        const [authorization, release] = await Promise.all([
          input.authorizations.findReviewRunAuthorizationById(
            identity.authorizationId,
          ),
          input.releases.findProducerReleaseById(identity.producerReleaseId),
        ]);
        if (!authorization || !release) {
          return {
            status: ReviewPublicationRunControlStatus.Missing,
            ...identity,
          };
        }
        if (authorization.producerReleaseId !== identity.producerReleaseId) {
          return {
            status: ReviewPublicationRunControlStatus.Missing,
            ...identity,
          };
        }
        // The stronger denial first: a revoked release must not look like a revoked run.
        if (release.state === ProducerReleaseState.Revoked) {
          return {
            status: ReviewPublicationRunControlStatus.ProducerReleaseRevoked,
            ...identity,
          };
        }
        if (authorization.state === ReviewRunAuthorizationState.Revoked) {
          return {
            status: ReviewPublicationRunControlStatus.AuthorizationRevoked,
            ...identity,
          };
        }
        return {
          status: ReviewPublicationRunControlStatus.Allowed,
          ...identity,
        };
      } catch {
        return {
          status: ReviewPublicationRunControlStatus.Unavailable,
          ...identity,
        };
      }
    },
  };
}

function createProductionPublicationDecisions(input: {
  readonly publications: ReviewPublicationAttemptQueryPort;
  readonly resolutionHistory: ReviewPublicationResolutionHistoryPort;
  readonly executions: PrismaReviewExecutionStore;
  readonly releases: PrismaProducerReleaseRepository;
  readonly authorizations: PrismaReviewRunAuthorizationRepository;
  readonly authorities: PrismaReviewMutationAuthorityRepository;
  readonly safetyResolver: ResolveReviewSafetyPolicy;
  readonly liveLifecycle: LiveReviewPublicationLifecyclePort;
}): ReviewPublicationDecisionPorts {
  const lifecycle = createWorkerPublicationLifecyclePort({
    executions: input.executions,
    authorizationQueries: input.authorizations,
    liveLifecycle: input.liveLifecycle,
    publications: input.publications,
    resolutionHistory: input.resolutionHistory,
  });
  return {
    permits: {
      async resolve(identity) {
        try {
          const snapshot = await input.executions.findExecution(
            identity.executionId,
          );
          const artifact = snapshot?.artifact;
          if (!artifact) {
            return {
              status: CurrentPublicationPermitStatus.Missing,
              reason: "finalized_artifact_missing",
            };
          }
          const stream = await input.executions.findStream({
            workspaceId: artifact.publicationPermit.workspaceId,
            repositoryConnectionId:
              artifact.publicationPermit.repositoryConnectionId,
            scmRepositoryIdentityId:
              artifact.publicationPermit.scmRepositoryIdentityId,
            pullRequestNumber: artifact.publicationPermit.pullRequestNumber,
          });
          if (
            artifact.generation !== identity.generation ||
            artifact.projectionHash !== identity.projectionHash ||
            stream?.activeExecutionId !== identity.executionId ||
            stream.lastAllocatedGeneration !== identity.generation
          ) {
            return {
              status: CurrentPublicationPermitStatus.Stale,
              reason: "execution_permit_not_current",
            };
          }
          return {
            status: CurrentPublicationPermitStatus.Current,
            permit: artifact.publicationPermit,
          };
        } catch {
          return {
            status: CurrentPublicationPermitStatus.Unavailable,
            reason: "execution_permit_unavailable",
          };
        }
      },
    },
    runControl: createProductionPublicationRunControl(input),
    authority: {
      async resolve(scope) {
        try {
          const authority = await input.authorities.findReviewMutationAuthority(
            {
              scmRepositoryIdentityId: scope.scmRepositoryIdentityId,
              laneKind: ReviewMutationLaneKind.HostedReviewRouterApp,
            },
          );
          if (!authority) {
            return {
              status: CurrentMutationAuthorityStatus.Missing,
              mutationEpoch: null,
            };
          }
          return {
            status:
              authority.mode === ReviewMutationMode.V2Active
                ? CurrentMutationAuthorityStatus.Active
                : CurrentMutationAuthorityStatus.Inactive,
            mutationEpoch: authority.epoch,
          };
        } catch {
          return {
            status: CurrentMutationAuthorityStatus.Unavailable,
            mutationEpoch: null,
          };
        }
      },
    },
    revision: {
      async resolve(scope) {
        try {
          const stream = await input.executions.findStream(scope);
          if (!stream?.currentRevision) {
            return {
              status: CurrentReviewRevisionStatus.Missing,
              reviewedHeadSha: null,
              reviewRevisionHash: null,
            };
          }
          return {
            status: CurrentReviewRevisionStatus.Current,
            reviewedHeadSha: stream.currentRevision.headSha,
            reviewRevisionHash: stream.currentRevision.reviewRevisionHash,
          };
        } catch {
          return {
            status: CurrentReviewRevisionStatus.Unavailable,
            reviewedHeadSha: null,
            reviewRevisionHash: null,
          };
        }
      },
    },
    lifecycle: {
      resolve: (scope) => lifecycle.resolve(scope),
    },
    safety: {
      async resolve(request) {
        try {
          const decision = await input.safetyResolver.resolveReviewSafetyPolicy(
            {
              decisionKind: ReviewSafetyDecisionKind.PublicationMutation,
              target: request.scope,
            },
          );
          return {
            status: decision.effectAllowed
              ? CurrentReviewSafetyDecisionStatus.Allowed
              : CurrentReviewSafetyDecisionStatus.Disabled,
            decisionHash: decision.safetyDecisionHash,
          };
        } catch {
          return {
            status: CurrentReviewSafetyDecisionStatus.Unavailable,
            decisionHash: null,
          };
        }
      },
    },
  };
}

class PrismaContextReusePublicationBindingQuery implements ContextReusePublicationBindingQueryPort {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly executions: ReviewExecutionQueryPort,
  ) {}

  async findContextReuseBindings(executionId: string) {
    const snapshot = await this.executions.findExecution(executionId);
    if (!snapshot) return null;
    const refs = snapshot.observationRefs.filter(
      (ref) =>
        ref.attachmentKind ===
        ReviewObservationAttachmentKind.ContextGatewayCrossRevisionReuse,
    );
    if (refs.length === 0) return [];
    const observations = await this.prisma.reviewEvidenceObservation.findMany({
      where: {
        manifestVersion: { not: 2 },
        observationId: { in: refs.map((ref) => ref.observationId) },
      },
      include: {
        contextDependencyAttestation: {
          include: { session: true },
        },
      },
    });
    const byId = new Map(
      observations.map((observation) => [
        observation.observationId,
        observation,
      ]),
    );
    const bindings: ContextReusePublicationBinding[] = [];
    for (const ref of refs) {
      const observation = byId.get(ref.observationId);
      if (!observation) return null;
      const attestation = observation.contextDependencyAttestation;
      const session = attestation?.session ?? null;
      bindings.push({
        targetExecutionId: executionId,
        targetWorkSlotId: ref.workSlotId,
        reusePolicyVectorHash: ref.reuseSafetyDecisionHash,
        observation: {
          observationId: observation.observationId,
          workspaceId: observation.workspaceId,
          repositoryConnectionId: observation.repositoryConnectionId,
          scmRepositoryIdentityId: observation.scmRepositoryIdentityId,
          pullRequestNumber: observation.pullRequestNumber,
          providerKind: mapPersistedContextReuseProviderKind(
            observation.providerKind,
          ),
          taskKindSet: observation.taskKindSet.map(
            mapPersistedContextReuseTaskKind,
          ),
          requestedModel: observation.requestedModel,
          actualModel: observation.actualModel,
          providerRuntimeVersion: observation.providerRuntimeVersion,
          producerReleaseId: observation.producerReleaseId,
          selectedProtocolVersion: observation.selectedProtocolVersion,
          trustedCapabilityProfile: observation.trustedCapabilityProfile,
          executionProfile: mapPersistedContextReuseExecutionProfile(
            observation.executionProfile,
          ),
          sourceExecutionId: observation.sourceExecutionId,
          sourceWorkSlotId: observation.sourceWorkSlotId,
          sourceReviewRevisionHash: observation.sourceReviewRevisionHash,
          attemptId: observation.attemptId,
          sourceLeaseId: observation.sourceLeaseId,
          sourceFencingToken: observation.sourceFencingToken.toString(),
          contextAttestationId: observation.contextDependencyAttestationId,
          contextAttestationHash: observation.contextDependencyAttestationHash,
          reuseExpiresAtMs: observation.reuseExpiresAt.getTime(),
        },
        attestation: attestation
          ? {
              attestationId: attestation.attestationId,
              attestationHash: attestation.attestationHash,
              sessionId: attestation.sessionId,
              sourceExecutionId: session!.sourceExecutionId,
              sourceWorkSlotId: session!.sourceWorkSlotId,
              sourceReviewRevisionHash: session!.sourceReviewRevisionHash,
              attemptId: session!.attemptId,
              sourceLeaseId: session!.sourceLeaseId,
              sourceFencingToken: session!.sourceFencingToken.toString(),
              actualModel: attestation.actualModel,
              reuseExpiresAtMs: attestation.reuseExpiresAt.getTime(),
            }
          : null,
        session: session
          ? {
              sessionId: session.sessionId,
              workspaceId: session.workspaceId,
              repositoryConnectionId: session.repositoryConnectionId,
              scmRepositoryIdentityId: session.scmRepositoryIdentityId,
              pullRequestNumber: session.pullRequestNumber,
              sourceExecutionId: session.sourceExecutionId,
              sourceWorkSlotId: session.sourceWorkSlotId,
              sourceReviewRevisionHash: session.sourceReviewRevisionHash,
              attemptId: session.attemptId,
              sourceLeaseId: session.sourceLeaseId,
              sourceFencingToken: session.sourceFencingToken.toString(),
              requestedModel: session.requestedModel,
              trustedCapabilityProfile: session.trustedCapabilityProfile,
              gatewayPolicyVersion: session.gatewayPolicyVersion,
              gatewayBinaryHash: session.gatewayBinaryHash,
              producerReleaseId: session.producerReleaseId,
              selectedProtocolVersion: session.selectedProtocolVersion,
              state: session.state,
              expiresAtMs: session.expiresAt.getTime(),
            }
          : null,
      });
    }
    return bindings;
  }
}

class ProductionContextReuseProducerReleaseQuery implements ContextReuseProducerReleaseQueryPort {
  constructor(private readonly releases: PrismaProducerReleaseRepository) {}

  async findContextReuseProducerRelease(producerReleaseId: string) {
    const release =
      await this.releases.findProducerReleaseById(producerReleaseId);
    return release
      ? {
          producerReleaseId: release.producerReleaseId,
          registered: release.state === ProducerReleaseState.Registered,
          capabilityProfile: release.capabilityProfile,
          runtimeCommitSha: release.runtimeCommitSha,
          contextGatewayPolicyVersion: release.contextGatewayPolicyVersion,
          contextGatewayEntrypointDigest:
            release.contextGatewayEntrypointDigest,
        }
      : null;
  }
}

export class ProductionReviewV2Freshness implements ReviewV2PublicationFreshnessPort {
  constructor(
    private readonly decisions: ReviewPublicationDecisionPorts,
    sources: readonly ReviewV2ScmLiveRevisionPort[],
    private readonly contextReusePolicy: ReviewV2ContextReusePublicationGuardPort,
  ) {
    this.sources = new Map(sources.map((source) => [source.provider, source]));
  }

  private readonly sources: ReadonlyMap<
    ReviewV2ScmProvider,
    ReviewV2ScmLiveRevisionPort
  >;

  async read(
    provider: ReviewV2ScmProvider,
    permit: ReviewPublicationPermitIdentity,
  ) {
    const scope = {
      workspaceId: permit.workspaceId,
      repositoryConnectionId: permit.repositoryConnectionId,
      scmRepositoryIdentityId: permit.scmRepositoryIdentityId,
      pullRequestNumber: permit.pullRequestNumber,
    };
    const source = this.sources.get(provider);
    if (!source) {
      return {
        status: ReviewV2PublicationFreshnessReadStatus.Unavailable,
        safeReason: "publication_live_scm_provider_unavailable",
      } as const;
    }
    let facts;
    try {
      facts = await Promise.all([
        source.readLiveRevision(permit),
        this.decisions.permits.resolve({
          executionId: permit.executionId,
          generation: permit.generation,
          projectionHash: permit.projectionHash,
        }),
        this.decisions.runControl.resolve({
          authorizationId: permit.authorizationId,
          producerReleaseId: permit.producerReleaseId,
        }),
        this.decisions.authority.resolve(scope),
        this.decisions.lifecycle.resolve(scope),
        this.decisions.safety.resolve({
          scope,
          capability: ReviewPublicationCapability.BeginOperation,
        }),
        this.contextReusePolicy.resolve(permit),
      ] as const);
    } catch {
      return {
        status: ReviewV2PublicationFreshnessReadStatus.Unavailable,
        safeReason: "publication_live_tuple_unavailable",
      } as const;
    }
    const [
      liveRevision,
      currentPermit,
      runControl,
      authority,
      lifecycle,
      safety,
      contextReuse,
    ] = facts;
    if (
      currentPermit.status === CurrentPublicationPermitStatus.Unavailable ||
      runControl.status === ReviewPublicationRunControlStatus.Unavailable ||
      authority.status === CurrentMutationAuthorityStatus.Unavailable ||
      lifecycle.status === CurrentPublicationLifecycleStatus.Unavailable ||
      safety.status === CurrentReviewSafetyDecisionStatus.Unavailable ||
      contextReuse.status === ReviewV2ContextReusePublicationStatus.Unavailable
    ) {
      return {
        status: ReviewV2PublicationFreshnessReadStatus.Unavailable,
        safeReason: "publication_live_tuple_unavailable",
      } as const;
    }
    if (
      liveRevision === null ||
      currentPermit.status === CurrentPublicationPermitStatus.Missing ||
      currentPermit.status === CurrentPublicationPermitStatus.Stale ||
      runControl.status ===
        ReviewPublicationRunControlStatus.ProducerReleaseRevoked ||
      runControl.status === ReviewPublicationRunControlStatus.Missing ||
      authority.status === CurrentMutationAuthorityStatus.Inactive ||
      authority.status === CurrentMutationAuthorityStatus.Missing ||
      lifecycle.status === CurrentPublicationLifecycleStatus.Changed ||
      lifecycle.status === CurrentPublicationLifecycleStatus.Missing ||
      safety.status === CurrentReviewSafetyDecisionStatus.Disabled ||
      safety.status === CurrentReviewSafetyDecisionStatus.Stale ||
      contextReuse.status === ReviewV2ContextReusePublicationStatus.Stale
    ) {
      return {
        status: ReviewV2PublicationFreshnessReadStatus.Missing,
        safeReason: "publication_live_tuple_not_current",
      } as const;
    }
    const authorizationRevoked =
      runControl.status ===
      ReviewPublicationRunControlStatus.AuthorizationRevoked;
    if (
      currentPermit.status !== CurrentPublicationPermitStatus.Current ||
      (runControl.status !== ReviewPublicationRunControlStatus.Allowed &&
        !authorizationRevoked) ||
      authority.status !== CurrentMutationAuthorityStatus.Active ||
      lifecycle.status !== CurrentPublicationLifecycleStatus.Current ||
      safety.status !== CurrentReviewSafetyDecisionStatus.Allowed ||
      contextReuse.status !== ReviewV2ContextReusePublicationStatus.Current
    ) {
      return {
        status: ReviewV2PublicationFreshnessReadStatus.Unavailable,
        safeReason: "publication_live_tuple_unavailable",
      } as const;
    }
    if (
      authority.mutationEpoch === null ||
      lifecycle.lifecycleStateHash === null ||
      lifecycle.commandLedgerWatermark === null ||
      safety.decisionHash === null
    ) {
      return {
        status: ReviewV2PublicationFreshnessReadStatus.Unavailable,
        safeReason: "publication_live_tuple_unavailable",
      } as const;
    }
    return {
      status: authorizationRevoked
        ? ReviewV2PublicationFreshnessReadStatus.AuthorizationRevoked
        : ReviewV2PublicationFreshnessReadStatus.Available,
      snapshot: {
        baseSha: liveRevision.baseSha,
        mergeBaseSha: liveRevision.mergeBaseSha,
        reviewedHeadSha: liveRevision.headSha,
        reviewRevisionHash: liveRevision.reviewRevisionHash,
        lifecycleStateHash: lifecycle.lifecycleStateHash,
        commandLedgerWatermark: lifecycle.commandLedgerWatermark,
        authorizationId: currentPermit.permit.authorizationId,
        producerReleaseId: currentPermit.permit.producerReleaseId,
        permitEpoch: authority.mutationEpoch,
        publicationSafetyDecisionHash: safety.decisionHash,
        publicationNotAfter: currentPermit.permit.publicationNotAfter,
      },
    } as const;
  }
}

const conservativeCompensationPolicy: ReviewV2PublicationCompensationPolicyPort =
  {
    async decide(input) {
      return input.operation.effectStrategy ===
        ReviewPublicationEffectStrategy.MutableSingleton
        ? ReviewV2PublicationCompensationDecision.Allowed
        : ReviewV2PublicationCompensationDecision.ManualOnly;
    },
  };

class PrismaReviewV2ArtifactQuery implements ReviewV2FinalizedArtifactQueryPort {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly executions: ReviewExecutionQueryPort,
    private readonly releases: PrismaProducerReleaseRepository,
  ) {}

  async findArtifact(executionId: string) {
    const snapshot = await this.executions.findExecution(executionId);
    if (!snapshot?.artifact) return null;
    const release = await this.releases.findProducerReleaseById(
      snapshot.artifact.publicationPermit.producerReleaseId,
    );
    if (
      !release ||
      release.protocolLimitsProfileId !==
        snapshot.execution.protocolLimitsProfileId
    ) {
      return null;
    }
    const limits = await this.prisma.reviewProtocolLimitsV2.findUnique({
      where: {
        protocolLimitsProfileId: release.protocolLimitsProfileId,
      },
      select: { limitsDigest: true },
    });
    return limits
      ? {
          artifact: snapshot.artifact,
          protocolLimitsProfileId: release.protocolLimitsProfileId,
          limitsDigest: limits.limitsDigest,
        }
      : null;
  }
}

class RunControlPublicationLimitsQuery implements ReviewPublicationReleaseLimitsQueryPort {
  constructor(private readonly releases: PrismaProducerReleaseRepository) {}

  async findReleaseBoundLimits(identity: {
    readonly producerReleaseId: string;
    readonly protocolLimitsProfileId: string;
    readonly limitsDigest: string;
  }) {
    const [release, limits] = await Promise.all([
      this.releases.findProducerReleaseById(identity.producerReleaseId),
      this.releases.findProtocolLimitsProfileById(
        identity.protocolLimitsProfileId,
      ),
    ]);
    if (
      !release ||
      !limits ||
      release.state !== ProducerReleaseState.Registered ||
      release.protocolLimitsProfileId !== identity.protocolLimitsProfileId ||
      limits.limitsDigest !== identity.limitsDigest
    ) {
      return null;
    }
    return {
      producerReleaseId: identity.producerReleaseId,
      protocolLimitsProfileId: limits.protocolLimitsProfileId,
      limitsDigest: limits.limitsDigest,
      maxPublicationOperations: limits.maxPublicationOperations,
      maxPublicationChunks: limits.maxPublicationChunks,
      maxPublicationBodyBytes: limits.maxPublicationBodyBytes,
      maxReconciliationDurationMs: limits.maxReconciliationDurationMs,
    };
  }
}

class PrismaFinalizedArtifactIdentityQuery implements FinalizedArtifactIdentityQueryPort {
  constructor(private readonly prisma: PrismaClient) {}

  async findIdentity(input: {
    readonly executionId: string;
    readonly finalizedArtifactId: string;
  }) {
    const artifact =
      await this.prisma.finalizedReviewProjectionArtifactV2.findFirst({
        where: {
          executionId: input.executionId,
          artifactId: input.finalizedArtifactId,
        },
        select: { artifactId: true, executionId: true, artifactHash: true },
      });
    return artifact
      ? {
          executionId: artifact.executionId,
          finalizedArtifactId: artifact.artifactId,
          artifactHash: artifact.artifactHash,
        }
      : null;
  }
}

export class PrismaReviewSnapshotEligibility implements ReviewSnapshotCommitEligibilityPort {
  constructor(
    private readonly executions: Pick<
      ReviewExecutionQueryPort,
      "findExecution"
    >,
    private readonly attempts: ReviewPublicationAttemptQueryPort,
    private readonly artifactIdentities: FinalizedArtifactIdentityQueryPort,
  ) {}

  async resolve(input: {
    readonly sourceExecutionId: string;
    readonly sourceArtifactHash: string;
  }) {
    const snapshot = await this.executions.findExecution(
      input.sourceExecutionId,
    );
    if (!snapshot?.artifact) return null;
    const identity = await this.artifactIdentities.findIdentity({
      executionId: input.sourceExecutionId,
      finalizedArtifactId: snapshot.artifact.artifactId,
    });
    if (identity?.artifactHash !== input.sourceArtifactHash) return null;
    const publication = await this.attempts.findByPermitIdentity(
      snapshot.artifact.publicationPermit,
    );
    if (!publication) return null;
    const outcome = effectiveReviewPublicationOutcome(publication);
    return {
      sourceExecutionId: input.sourceExecutionId,
      sourceArtifactHash: input.sourceArtifactHash,
      sourceReviewRevisionHash: snapshot.artifact.reviewRevisionHash,
      sourceBaseSha: snapshot.execution.revision.baseSha,
      sourceReviewedHeadSha: snapshot.execution.revision.headSha,
      sourceCompatibilityKey: snapshot.execution.compatibilityKey,
      sourceRunId: snapshot.execution.sourceRunId,
      sourceRunAttempt: snapshot.execution.sourceRunAttempt,
      coverageState:
        reviewSnapshotSourceCoverage(snapshot.artifact) ===
        ReviewCoverageState.Completed
          ? SnapshotSourceCoverageState.Completed
          : SnapshotSourceCoverageState.Partial,
      effectivePublicationOutcome: mapSnapshotPublicationOutcome(outcome),
      publicationReceiptSetHash: reviewPublicationReceiptSetHash(publication),
    };
  }
}

class PrismaReviewV2GitHubRepositoryQuery
  implements
    ReviewV2GitHubRepositoryQueryPort,
    GitHubReviewLifecycleRepositoryQueryPort
{
  constructor(private readonly prisma: PrismaClient) {}

  async resolve(permit: ReviewPublicationScope) {
    const repository = await this.prisma.repositoryConnection.findFirst({
      where: {
        id: permit.repositoryConnectionId,
        workspaceId: permit.workspaceId,
        scmRepositoryIdentityId: permit.scmRepositoryIdentityId,
        provider: "github",
        selected: true,
        archived: false,
      },
      include: { installation: true },
    });
    if (
      !repository?.installation ||
      repository.installation.status !== "active"
    ) {
      return null;
    }
    return {
      githubInstallationId:
        repository.installation.githubInstallationId.toString(),
      githubRepositoryId: requiredGithubRepositoryId(repository),
      repositoryFullName: repository.fullName,
      owner: repository.owner,
      repo: repository.name,
    };
  }
}

function requiredGithubRepositoryId(repository: {
  readonly githubRepositoryId: bigint | null;
}): string {
  if (repository.githubRepositoryId === null) {
    throw new Error("review_lifecycle_github_repository_id_missing");
  }
  return repository.githubRepositoryId.toString();
}

function mapSnapshotPublicationOutcome(
  outcome: ReviewPublicationTerminalOutcome | null,
): SnapshotEffectivePublicationOutcome {
  switch (outcome) {
    case ReviewPublicationTerminalOutcome.Succeeded:
      return SnapshotEffectivePublicationOutcome.Succeeded;
    case ReviewPublicationTerminalOutcome.SupersededNoEffect:
      return SnapshotEffectivePublicationOutcome.SupersededNoEffect;
    case ReviewPublicationTerminalOutcome.FailedNoEffect:
      return SnapshotEffectivePublicationOutcome.FailedNoEffect;
    case ReviewPublicationTerminalOutcome.StaleCompensated:
      return SnapshotEffectivePublicationOutcome.StaleCompensated;
    case ReviewPublicationTerminalOutcome.StaleVisible:
      return SnapshotEffectivePublicationOutcome.StaleVisible;
    case ReviewPublicationTerminalOutcome.TerminalUnknown:
    case null:
      return SnapshotEffectivePublicationOutcome.TerminalUnknown;
  }
}

export function mapPersistedContextReuseProviderKind(
  value: string,
): EvidenceProviderKind {
  switch (value) {
    case EvidenceProviderKind.Codex:
      return EvidenceProviderKind.Codex;
    case EvidenceProviderKind.ClaudeCode:
      return EvidenceProviderKind.ClaudeCode;
    case EvidenceProviderKind.OpenRouter:
      return EvidenceProviderKind.OpenRouter;
    // OCR keeps its real enum identity here so downstream safety mapping
    // can answer fail-closed non-participation explicitly instead of
    // swallowing the kind into Unknown.
    case EvidenceProviderKind.Ocr:
      return EvidenceProviderKind.Ocr;
    default:
      return EvidenceProviderKind.Unknown;
  }
}

export function mapPersistedContextReuseTaskKind(
  value: string,
): EvidenceTaskKind {
  switch (value) {
    case EvidenceTaskKind.FindingDiscovery:
      return EvidenceTaskKind.FindingDiscovery;
    case EvidenceTaskKind.LifecycleRevalidation:
      return EvidenceTaskKind.LifecycleRevalidation;
    default:
      return EvidenceTaskKind.Unknown;
  }
}

export function mapPersistedContextReuseExecutionProfile(
  value: string,
): ProviderExecutionProfile {
  switch (value) {
    case ProviderExecutionProfile.PromptOnlyEnvelopeV1:
      return ProviderExecutionProfile.PromptOnlyEnvelopeV1;
    case ProviderExecutionProfile.AgenticUnboundedV1:
      return ProviderExecutionProfile.AgenticUnboundedV1;
    case ProviderExecutionProfile.ContextGatewayV1:
      return ProviderExecutionProfile.ContextGatewayV1;
    case ProviderExecutionProfile.InvestigationGatewayV1:
      return ProviderExecutionProfile.InvestigationGatewayV1;
    default:
      return ProviderExecutionProfile.Unknown;
  }
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
