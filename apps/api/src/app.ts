import { createDefaultGitHubWebhookDependencies } from "./github/github-webhook-composition.js";
import { createReviewHistoryFeature } from "@reviewrouter/features-review-history/composition";
import { createMemoryKnowledgeRuntime } from "@reviewrouter/features-memory/composition";
import { PrismaWorkspaceMemorySettings } from "@reviewrouter/features-review-config/composition";
import {
  registerActionMemoryV2Routes,
  type ActionMemoryV2Dependencies,
} from "./action-memory-v2-routes.js";
import { GitHubMemorySourceVerifier } from "./github/github-memory-source-verifier.js";
import {
  registerActionConversationRoutes,
  type ActionConversationDependencies,
} from "./action-conversation-routes.js";
import {
  createActionConversationComposition,
  createAutomaticConversationSourceCurrent,
} from "./action-conversation-composition.js";
import { registerMemoryOperatorRoutes } from "./memory-operator-routes.js";
import {
  createReviewMemoryInputAdmission,
  createInvestigationMemoryInputAdmission,
} from "./review-memory-admission.js";
import {
  ReviewMemoryRuntimeGateway,
  registerReviewMemoryRuntimeRoutes,
} from "./review-memory-runtime.js";
import { createProviderUsageSessionComposition } from "./provider-usage-session-composition.js";
import { registerProviderUsageRecovery } from "./provider-usage-artifact-recovery.js";
import { settleProviderUsageMaintenance } from "./provider-usage-maintenance.js";
import { registerProviderUsageRoutes } from "./provider-usage-routes.js";
import { registerContextToolsRoutes } from "./review-context-tools.js";
import { readPersonalAccountSharingEnabled } from "@reviewrouter/features-provider-accounts/composition";
import {
  productionDashboardGatewayProbeAccess,
  registerDashboardGatewayProbeAccessRoute,
} from "./dashboard-gateway-probe-access.js";
import {
  registerReviewRunGatewayCheckoutRoute,
  registerReviewRunCheckoutRoute,
} from "./review-run-gateway-checkout.js";
import { assertUnreservedCheckIdentity } from "@reviewrouter/features-sdk-growth-authority";
import { registerReviewRunGatewayRelayRoutes } from "./review-run-gateway-relay.js";
import { registerReviewModelDispatchRoutes } from "./review-model-dispatch.js";
import { registerReviewRunHostedModelRoute } from "./review-run-hosted-model-route.js";
import { createDefaultHostedPoolOperatorConnect } from "./hosted-pool-workflow-operator-composition.js";
import {
  createHostedPoolOperatorComposition,
  type HostedPoolOperatorConnect,
} from "./hosted-pool-operator-composition.js";
import {
  registerHostedPoolOperatorRoutes,
  type HostedPoolOperatorDependencies,
} from "./hosted-pool-operator-routes.js";
import { createHash, randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { fastifyTRPCPlugin } from "@trpc/server/adapters/fastify";
import { registerApiDemoRoutes } from "@reviewrouter/features-api-demo";
import { PrismaAuditLogRepository } from "@reviewrouter/features-audit-log/composition";
import {
  JoseActionSessionTokenService,
  JoseActionConflictReviewPostingSessionTokenService,
  JoseGitHubActionsOidcTokenVerifier,
  HmacActionLedgerKey,
  PrismaActionControlPlaneRepository,
  PrismaActionOidcReplayNonceStore,
  PrismaCodexRotatingOAuthRepository,
  CodexRotatingVersionedWritebackDispatcher,
  registerActionControlPlaneRoutes,
  StaticActionRuntimeCompatibilityPolicy,
  assertCodexRotatingNewWorkAdmitted,
  normalizeApprovedRepositories,
  type RegisterActionControlPlaneRoutesDependencies,
} from "@reviewrouter/features-action-control-plane";
import {
  registerReviewActionV2ProtocolInfoRoute,
  registerReviewContextAttestationV2Routes,
  registerReviewEvidenceV2Routes,
  registerReviewExecutionV2Routes,
  registerReviewInvestigationV2Routes,
  registerReviewPublicationRequestV2Routes,
  registerReviewRunControlV2Routes,
  registerReviewSnapshotReadV2Routes,
  type RegisterReviewContextAttestationV2RoutesDependencies,
  type RegisterReviewEvidenceV2RoutesDependencies,
  type RegisterReviewExecutionV2RoutesDependencies,
  type RegisterReviewInvestigationV2RoutesDependencies,
  type RegisterReviewPublicationRequestV2RoutesDependencies,
  type RegisterReviewRunControlV2RoutesDependencies,
  type RegisterReviewSnapshotReadV2RoutesDependencies,
} from "@reviewrouter/features-action-control-plane/v2";
import { PrismaConflictReviewRepository } from "@reviewrouter/features-conflict-review";
import {
  registerGitHubWebhookRoutes,
  type RegisterGitHubWebhookRoutesDependencies,
} from "@reviewrouter/features-github-installations";
import {
  GitLabInstallationGateway,
  GitLabMergeRequestGateway,
  JoseGitLabActionSessionTokenService,
  JoseGitLabCiIdTokenVerifier,
  InstanceGitLabCiIdTokenVerifier,
  InstanceGitLabMergeRequestGateway,
  createUserGitLabFetch,
  readGitLabInstanceDeniedCidrs,
  isManualGitLabSetupSupported,
  registerGitLabIntegrationRoutes,
  StaticGitLabRepositoryRegistry,
  normalizeGitLabSourceBaseUrl,
  defaultGitLabAudience,
  type GitLabRepositoryContext,
  type RegisterGitLabIntegrationRoutesDependencies,
} from "@reviewrouter/features-gitlab-integration";
import { PrismaOutboxEventRepository } from "@reviewrouter/features-outbox";
import {
  registerSystemHealthRoutes,
  type HealthDependencyPort,
} from "@reviewrouter/features-system-health";
import {
  registerHostedCodexRelayRoutes,
  type RegisterHostedCodexRelayRoutesDependencies,
} from "@reviewrouter/features-hosted-account-pool";
import {
  createPrismaClient,
  isDatabaseUnavailable,
  runtimeDatabaseExecutionBudget,
  resolveCommentTokenCustodyDatabaseAuthorityUrl,
  resolveCodexOAuthDatabaseEffectAuthorityUrl,
  type PrismaClient,
} from "@reviewrouter/platform-db";
import {
  assertHostedCodexProductionReadiness,
  isConflictReviewFallbackAllowedForRepository,
  isConflictReviewFallbackEnabled,
  isCodexRotatingOAuthAllowedForRepository,
  isCodexRotatingOAuthEnabled,
  readGitHubAppPrivateKey,
  readConversationQualification,
  requireReviewRouterDatabaseRecoveryWitness,
  resolveReviewRouterCodexRotatingActionRef,
  resolveReviewRouterCodexRotatingTrustedActionRefs,
  resolveReviewRouterPublicApiUrl,
} from "@reviewrouter/platform-config";
import { PrismaRateLimitStore } from "@reviewrouter/features-rate-limits";
import { type OperatorReviewConfigurationDependencies } from "@reviewrouter/features-review-config";
import {
  HashedReviewConfigurationOperatorAuthorization,
  PrismaReviewConfigurationOperatorRepository,
  PrismaReviewConfigurationRepository,
} from "@reviewrouter/features-review-config/composition";
import { PrismaReviewSnapshotRepository } from "@reviewrouter/features-review-snapshots";
import { PrismaReviewExecutionCheckpointRepository } from "@reviewrouter/features-review-execution-checkpoints";
import { PrismaReviewRequestedIntentStore } from "@reviewrouter/features-review-executions/composition";
import {
  ConsoleLogger,
  emitGitHubWebhookFailureDiagnostic,
} from "@reviewrouter/platform-logger";
import { bestEffortDiagnostic, SystemClock } from "@reviewrouter/shared";
import { AdmitLegacyReviewMutation } from "@reviewrouter/features-review-run-control";
import {
  createPrismaReviewRunControlRepositories,
  PrismaScmRepositoryIdentityRepository,
} from "@reviewrouter/features-review-run-control/composition";
import { PrismaActionEntitlementPolicy } from "./action-entitlement-policy.js";
import { ActionRateLimitPolicy } from "./action-rate-limit-policy.js";
import { ReviewRunControlLegacyMutationAdmission } from "./review-action-v1-mutation-admission.js";
import { OctokitConflictReviewPostingGateway } from "./github/octokit-conflict-review-posting-gateway.js";
import { OctokitCodexRotatingGitHubSecretGateway } from "./github/octokit-codex-rotating-github-secret-gateway.js";
import { OctokitGitHubAppCommentTokenIssuer } from "./github/octokit-github-app-comment-token-issuer.js";
import { PrismaGitHubUserReviewThreadResolver } from "./github/prisma-github-user-review-thread-resolver.js";
import { ReviewV2RequestIngressOutbox } from "./review-v2-request-ingress-outbox.js";
import { FallbackGitLabRepositoryRegistry } from "./gitlab/fallback-gitlab-repository-registry.js";
import { PrismaGitLabRepositoryRegistry } from "./gitlab/prisma-gitlab-repository-registry.js";
import {
  GitLabApiInstances,
  readGitLabApiBaseUrls,
} from "./gitlab/gitlab-api-instances.js";
import { createGitLabProtectedReviewStores } from "./gitlab/protected-review-composition.js";
import { GitLabReviewSizeAdmission } from "./gitlab/gitlab-review-size-admission.js";
import { registerGitLabReviewRunAuthorizationRoute } from "./gitlab/gitlab-review-run-authorization-route.js";
import { registerGitLabWebhookRoute } from "./gitlab/gitlab-webhook-route.js";
import { PrismaGitLabWebhookInbox } from "./gitlab/prisma-gitlab-webhook-inbox.js";
import { PrismaHealthDependency } from "./prisma-health-dependency.js";
import {
  registerActionMemoryRoutes,
  type RegisterActionMemoryRoutesDependencies,
} from "./action-memory-routes.js";
import { registerReviewV2RequestCommandRoutes } from "./review-v2-request-command-routes.js";
import { registerOperatorReviewConfigRoutes } from "./operator-review-config-routes.js";
import {
  registerWorkflowProvisioningOperatorRoutes,
  type WorkflowProvisioningOperatorDependencies,
} from "./workflow-provisioning-operator-routes.js";
import { createWorkflowProvisioningOperatorComposition } from "./workflow-provisioning-operator-composition.js";
import { PrismaReviewConfigurationOperatorMutation } from "./prisma-review-configuration-operator-mutation.js";
import { ReviewConfigurationOperatorAudit } from "./review-configuration-operator-audit.js";
import { ReviewConfigurationOperatorRateLimit } from "./review-configuration-operator-rate-limit.js";
import {
  composeReviewActionV2RunControlRoutes,
  type ReviewActionV2RunControlHandlerDependencies,
} from "./review-action-v2-run-control-composition.js";
import { composeReviewActionV2ProductionRoutes } from "./review-action-v2-production-composition.js";
import {
  composePrismaReviewInvestigationOperations,
  type ReviewInvestigationTerminalTelemetrySamplePort,
} from "./review-investigation-operations-composition.js";
import {
  registerReviewInvestigationOperatorRoutes,
  type RegisterReviewInvestigationOperatorRoutesDependencies,
} from "./review-investigation-operator-routes.js";
import { appRouter } from "./trpc.js";
import { ProductionHostedReviewPreleaseGate } from "./hosted-review-prelease-gate.js";
import {
  readHostedReviewMaxChangedLines,
  readPositiveInteger,
} from "./hosted-review-config.js";
import {
  CompositeReviewStateAccess,
  PrismaHostedReviewStateAccess,
} from "./hosted-review-state-access.js";
import { registerRuntimeGenerationCanaryRoute } from "./runtime-generation-canary-routes.js";
import {
  composeProductionHostedCodexRelayRoutes,
  readHostedCodexFeatureFlags,
} from "./hosted-codex-relay-composition.js";
import {
  type CertifiedForkLiveReviewDependencies,
  registerCertifiedForkLiveReviewRoutes,
} from "./certified-fork-live-review-routes.js";
import { composeProductionCertifiedForkLiveReview } from "./certified-fork-live-review-composition.js";
import {
  registerSdkGrowthAuthorityRoutes,
  type RegisterSdkGrowthAuthorityRoutesDependencies,
} from "./sdk-growth-authority-routes.js";
import { composeProductionSdkGrowthAuthorityRoutes } from "./sdk-growth-authority-composition.js";
import { registerHostedV4ReadRoutes } from "./hosted-v4-read-routes.js";

export type CreateApiAppOptions = {
  readonly githubWebhookSecret?: string;
  readonly githubWebhookDependencies?: RegisterGitHubWebhookRoutesDependencies;
  readonly gitLabIntegrationDependencies?: RegisterGitLabIntegrationRoutesDependencies;
  readonly actionControlPlaneDependencies?: RegisterActionControlPlaneRoutesDependencies;
  readonly reviewRunControlV2Dependencies?: RegisterReviewRunControlV2RoutesDependencies;
  readonly reviewRunControlV2HandlerDependencies?: ReviewActionV2RunControlHandlerDependencies;
  readonly reviewRunControlV2Enabled?: boolean;
  readonly reviewActionV2Env?: Readonly<Record<string, string | undefined>>;
  readonly reviewExecutionV2Dependencies?: RegisterReviewExecutionV2RoutesDependencies;
  readonly reviewInvestigationV2Dependencies?: RegisterReviewInvestigationV2RoutesDependencies;
  readonly reviewContextAttestationV2Dependencies?: RegisterReviewContextAttestationV2RoutesDependencies;
  readonly reviewEvidenceV2Dependencies?: RegisterReviewEvidenceV2RoutesDependencies;
  readonly reviewSnapshotReadV2Dependencies?: RegisterReviewSnapshotReadV2RoutesDependencies;
  readonly reviewPublicationRequestV2Dependencies?: RegisterReviewPublicationRequestV2RoutesDependencies;
  readonly actionMemoryDependencies?: RegisterActionMemoryRoutesDependencies;
  readonly actionMemoryV2Dependencies?: ActionMemoryV2Dependencies;
  readonly actionConversationDependencies?: ActionConversationDependencies;
  readonly operatorReviewConfigDependencies?: OperatorReviewConfigurationDependencies;
  readonly workflowProvisioningOperatorDependencies?: WorkflowProvisioningOperatorDependencies;
  readonly reviewInvestigationOperatorDependencies?: RegisterReviewInvestigationOperatorRoutesDependencies;
  readonly reviewInvestigationTelemetrySamples?: ReviewInvestigationTerminalTelemetrySamplePort;
  readonly actionSessionSecret?: string;
  readonly actionOidcAudience?: string;
  readonly actionControlPlaneEnabled?: boolean;
  readonly memoryServiceEnabled?: boolean;
  readonly healthDependencies?: readonly HealthDependencyPort[];
  readonly hostedPoolOperatorDependencies?: HostedPoolOperatorDependencies;
  readonly hostedPoolOperatorConnect?: HostedPoolOperatorConnect;
  readonly hostedCodexRelayDependencies?: RegisterHostedCodexRelayRoutesDependencies;
  readonly certifiedForkLiveReviewDependencies?: CertifiedForkLiveReviewDependencies;
  readonly sdkGrowthAuthorityDependencies?: RegisterSdkGrowthAuthorityRoutesDependencies;
  readonly prisma?: PrismaClient;
  readonly commentTokenCustodyPrisma?: PrismaClient;
};

export async function createApiApp(
  options: CreateApiAppOptions = {},
): Promise<FastifyInstance> {
  const logger = new ConsoleLogger();
  const app = Fastify({ logger: false });
  const defaultErrorHandler = app.errorHandler;
  app.setErrorHandler(function (error, request, reply) {
    if (isDatabaseUnavailable(error))
      return reply.header("Retry-After", "1").code(503).send({
        error: "database_unavailable",
      });
    return defaultErrorHandler.call(this, error, request, reply);
  });
  const reviewActionV2Env = options.reviewActionV2Env ?? process.env;
  const publicApiUrl = resolveReviewRouterPublicApiUrl(reviewActionV2Env);
  const operatorCredentialSha256 =
    readOperatorCredentialSha256(reviewActionV2Env);
  const investigationPromotionCredentialSha256 = readCredentialSha256(
    reviewActionV2Env.REVIEW_ROUTER_INVESTIGATION_PROMOTION_CREDENTIAL_SHA256,
    "review_router_investigation_promotion_credential_hash_invalid",
  );
  const investigationEvaluationImportCredentialSha256 = readCredentialSha256(
    reviewActionV2Env.REVIEW_ROUTER_INVESTIGATION_EVALUATION_IMPORT_CREDENTIAL_SHA256,
    "review_router_investigation_evaluation_import_credential_hash_invalid",
  );
  if (
    !operatorCredentialSha256 &&
    (investigationPromotionCredentialSha256 ||
      investigationEvaluationImportCredentialSha256)
  ) {
    throw new Error("review_router_investigation_status_credential_required");
  }
  const reviewRunControlV2Enabled =
    options.reviewRunControlV2Enabled ??
    reviewActionV2Env.REVIEW_ROUTER_REVIEW_V2_RUN_CONTROL_ENABLED === "1";
  const hostedCodexFeatureFlags =
    readHostedCodexFeatureFlags(reviewActionV2Env);
  const sdkGrowthAuthorityEnabled =
    reviewActionV2Env.REVIEW_ROUTER_SDK_GROWTH_AUTHORITY_ENABLED === "1";
  assertHostedCodexProductionReadiness(reviewActionV2Env, "api");
  const prisma =
    options.prisma ??
    (options.githubWebhookSecret ||
    options.actionSessionSecret ||
    reviewRunControlV2Enabled ||
    operatorCredentialSha256 ||
    investigationPromotionCredentialSha256 ||
    investigationEvaluationImportCredentialSha256 ||
    hostedCodexFeatureFlags.custody ||
    hostedCodexFeatureFlags.admission ||
    hostedCodexFeatureFlags.relay ||
    sdkGrowthAuthorityEnabled
      ? createPrismaClient({ executionBudget: runtimeDatabaseExecutionBudget })
      : undefined);
  const historyFeature =
    prisma && reviewActionV2Env.REVIEW_ROUTER_REVIEW_HISTORY_CAPTURE === "1"
      ? await createReviewHistoryFeature({ prisma })
      : undefined;
  const codexRotatingOAuthEnabled =
    isCodexRotatingOAuthEnabled(reviewActionV2Env);
  await registerDashboardGatewayProbeAccessRoute(
    app,
    prisma
      ? productionDashboardGatewayProbeAccess(prisma, reviewActionV2Env)
      : null,
  );
  const codexEffectAuthorityDatabaseUrl = codexRotatingOAuthEnabled
    ? resolveCodexOAuthDatabaseEffectAuthorityUrl({
        env: reviewActionV2Env,
        runtimeDatabaseUrl:
          reviewActionV2Env.DATABASE_URL ?? process.env.DATABASE_URL,
      })
    : undefined;
  const codexEffectAuthorityPrisma = codexEffectAuthorityDatabaseUrl
    ? createPrismaClient({
        databaseUrl: codexEffectAuthorityDatabaseUrl,
        executionBudget: runtimeDatabaseExecutionBudget,
        poolMax: 2,
      })
    : undefined;
  const commentTokenCustodyDatabaseUrl = hostedCodexFeatureFlags.custody
    ? resolveCommentTokenCustodyDatabaseAuthorityUrl({
        env: reviewActionV2Env,
        runtimeDatabaseUrl:
          reviewActionV2Env.DATABASE_URL ?? process.env.DATABASE_URL,
      })
    : undefined;
  const commentTokenCustodyPrisma =
    options.commentTokenCustodyPrisma ??
    (commentTokenCustodyDatabaseUrl
      ? createPrismaClient({
          databaseUrl: commentTokenCustodyDatabaseUrl,
          executionBudget: runtimeDatabaseExecutionBudget,
          poolMax: 4,
          poolMaxLifetimeSeconds: 60,
        })
      : undefined);
  const clock = new SystemClock();

  app.addHook("onSend", async (request, reply, payload) => {
    if (isPublicDemoPath(request.url)) {
      reply
        .header("Access-Control-Allow-Origin", "*")
        .header("Cache-Control", "no-store")
        .header("X-ReviewRouter-Demo", "true");
    }
    return payload;
  });

  registerApiDemoRoutes(app, {
    clock,
    ...definedOption("webUrl", process.env.REVIEW_ROUTER_WEB_URL),
    ...definedOption("apiUrl", publicApiUrl),
    ...definedOption(
      "actionVersion",
      process.env.REVIEW_ROUTER_ACTION_REF ??
        process.env.REVIEW_ROUTER_ACTION_VERSION,
    ),
    ...definedOption("model", process.env.REVIEW_ROUTER_DEFAULT_MODEL),
    ...definedOption("effort", process.env.REVIEW_ROUTER_DEFAULT_EFFORT),
  });

  const sdkGrowthAuthorityDependencies =
    options.sdkGrowthAuthorityDependencies ??
    (sdkGrowthAuthorityEnabled
      ? (() => {
          if (!prisma)
            throw new Error("sdk_growth_authority_prisma_unavailable");
          const audience =
            reviewActionV2Env.REVIEW_ROUTER_ACTION_OIDC_AUDIENCE?.trim();
          const githubAppId = reviewActionV2Env.GITHUB_APP_ID?.trim();
          const githubAppPrivateKey =
            readGitHubAppPrivateKey(reviewActionV2Env);
          if (!audience || !githubAppId || !githubAppPrivateKey)
            throw new Error("sdk_growth_authority_configuration_missing");
          return composeProductionSdkGrowthAuthorityRoutes({
            prisma,
            audience,
            githubAppId,
            githubAppPrivateKey,
          });
        })()
      : undefined);
  if (sdkGrowthAuthorityDependencies) {
    await registerSdkGrowthAuthorityRoutes(app, sdkGrowthAuthorityDependencies);
  }

  const hostedCodexRelayDependencies =
    options.hostedCodexRelayDependencies ??
    (hostedCodexFeatureFlags.custody
      ? await (async () => {
          if (!prisma) throw new Error("hosted_codex_prisma_unavailable");
          if (!commentTokenCustodyPrisma)
            throw new Error(
              "hosted_codex_comment_token_custody_authority_unavailable",
            );
          const githubAppId = reviewActionV2Env.GITHUB_APP_ID?.trim();
          const githubAppPrivateKey = readGitHubAppPrivateKey();
          if (!githubAppId || !githubAppPrivateKey) {
            throw new Error("hosted_codex_github_app_configuration_missing");
          }
          return await composeProductionHostedCodexRelayRoutes({
            prisma,
            custodyPrisma: commentTokenCustodyPrisma,
            env: reviewActionV2Env,
            ...(publicApiUrl ? { publicApiUrl } : {}),
            githubAppId,
            githubAppPrivateKey,
          });
        })()
      : undefined);
  if (hostedCodexRelayDependencies) {
    // Legacy direct hosted-pool relay; retained behind its existing gates.
    // Account Gateway/Sub2API is composed separately below, not via this branch.
    await registerHostedCodexRelayRoutes(app, hostedCodexRelayDependencies);
  }
  const certifiedForkLiveReviewDependencies =
    options.certifiedForkLiveReviewDependencies ??
    (hostedCodexFeatureFlags.custody &&
    reviewActionV2Env.REVIEW_ROUTER_CODEX_ROTATING_NEW_WORK_ADMISSION_ENABLED ===
      "1"
      ? (() => {
          if (!prisma) throw new Error("certified_fork_prisma_unavailable");
          const githubAppId = reviewActionV2Env.GITHUB_APP_ID?.trim();
          const githubAppSlug = reviewActionV2Env.GITHUB_APP_SLUG?.trim();
          const githubAppPrivateKey = readGitHubAppPrivateKey();
          if (!githubAppId || !githubAppSlug || !githubAppPrivateKey) {
            throw new Error("certified_fork_github_app_configuration_missing");
          }
          return composeProductionCertifiedForkLiveReview({
            prisma,
            env: reviewActionV2Env,
            githubAppId,
            githubAppSlug,
            githubAppPrivateKey,
          });
        })()
      : undefined);
  if (certifiedForkLiveReviewDependencies) {
    await registerCertifiedForkLiveReviewRoutes(
      app,
      certifiedForkLiveReviewDependencies,
    );
  }

  registerSystemHealthRoutes(
    app,
    clock,
    options.healthDependencies ?? [
      ...(prisma ? [new PrismaHealthDependency(prisma)] : []),
      ...(hostedCodexRelayDependencies?.custodyHealth
        ? [
            {
              async check() {
                const health = hostedCodexRelayDependencies.custodyHealth!();
                return {
                  name: "hosted-comment-token-custody",
                  status: health.status,
                  metrics: {
                    ...health.metrics,
                    ready: health.ready,
                    reason: health.reason,
                  },
                } as const;
              },
            },
          ]
        : []),
    ],
  );

  const runtimeCanaryTokenSha256 =
    reviewActionV2Env.REVIEW_ROUTER_LIVE_CANARY_TOKEN_SHA256?.trim();
  const runtimeReleaseCommitSha =
    reviewActionV2Env.REVIEW_ROUTER_RUNTIME_RELEASE_COMMIT_SHA?.trim();
  const runtimeRecoveryWitnessSha256 =
    reviewActionV2Env.REVIEW_ROUTER_EXPECTED_RECOVERY_WITNESS_SHA256?.trim();
  const runtimeRolloutStartedAt =
    reviewActionV2Env.REVIEW_ROUTER_RUNTIME_ROLLOUT_STARTED_AT?.trim();
  if (
    runtimeCanaryTokenSha256 ||
    runtimeReleaseCommitSha ||
    runtimeRecoveryWitnessSha256 ||
    runtimeRolloutStartedAt
  ) {
    if (
      !prisma ||
      !runtimeCanaryTokenSha256 ||
      !runtimeReleaseCommitSha ||
      !runtimeRecoveryWitnessSha256 ||
      !runtimeRolloutStartedAt
    )
      throw new Error("runtime_generation_canary_configuration_incomplete");
    await registerRuntimeGenerationCanaryRoute(app, {
      prisma,
      tokenSha256: runtimeCanaryTokenSha256,
      releaseCommitSha: runtimeReleaseCommitSha,
      expectedRecoveryWitnessSha256: runtimeRecoveryWitnessSha256,
      rolloutStartedAt: new Date(runtimeRolloutStartedAt),
    });
  }

  const hostedPoolOperatorDependencies =
    options.hostedPoolOperatorDependencies ??
    (prisma && operatorCredentialSha256
      ? createHostedPoolOperatorComposition({
          prisma,
          env: reviewActionV2Env,
          credentialSha256: operatorCredentialSha256,
          connect:
            options.hostedPoolOperatorConnect ??
            createDefaultHostedPoolOperatorConnect({
              prisma,
              env: reviewActionV2Env,
            }),
        })
      : undefined);
  if (hostedPoolOperatorDependencies)
    await registerHostedPoolOperatorRoutes(app, hostedPoolOperatorDependencies);

  const workflowProvisioningOperatorDependencies =
    options.workflowProvisioningOperatorDependencies ??
    (prisma && operatorCredentialSha256
      ? createWorkflowProvisioningOperatorComposition({
          prisma,
          env: reviewActionV2Env,
          credentialSha256: operatorCredentialSha256,
        })
      : undefined);
  if (workflowProvisioningOperatorDependencies)
    await registerWorkflowProvisioningOperatorRoutes(
      app,
      workflowProvisioningOperatorDependencies,
    );

  const operatorReviewConfigDependencies =
    options.operatorReviewConfigDependencies ??
    (prisma && operatorCredentialSha256
      ? {
          authorization: new HashedReviewConfigurationOperatorAuthorization(
            "reviewrouter-operator",
            operatorCredentialSha256,
          ),
          repositories: new PrismaReviewConfigurationOperatorRepository(prisma),
          // The operator API writes as the system: no signed-in user.
          configurations: new PrismaReviewConfigurationRepository(
            prisma,
            reviewActionV2Env.ACCOUNT_GATEWAY_OPERATOR_WORKSPACE_ID,
            readPersonalAccountSharingEnabled(reviewActionV2Env),
            undefined,
          ),
          mutations: new PrismaReviewConfigurationOperatorMutation(
            prisma,
            reviewActionV2Env.ACCOUNT_GATEWAY_OPERATOR_WORKSPACE_ID,
            readPersonalAccountSharingEnabled(reviewActionV2Env),
          ),
          rateLimits: new ReviewConfigurationOperatorRateLimit(
            new PrismaRateLimitStore(prisma),
            clock,
          ),
          audit: new ReviewConfigurationOperatorAudit(
            new PrismaAuditLogRepository(prisma),
          ),
        }
      : undefined);
  if (operatorReviewConfigDependencies) {
    await registerOperatorReviewConfigRoutes(
      app,
      operatorReviewConfigDependencies,
    );
  }

  const reviewInvestigationOperatorDependencies =
    options.reviewInvestigationOperatorDependencies ??
    (prisma && operatorCredentialSha256
      ? composePrismaReviewInvestigationOperations({
          prisma,
          operatorCredentialSha256,
          ...definedOption(
            "promotionCredentialSha256",
            investigationPromotionCredentialSha256,
          ),
          ...definedOption(
            "evaluationImportCredentialSha256",
            investigationEvaluationImportCredentialSha256,
          ),
          ...definedOption(
            "evaluationPublicKeysJson",
            reviewActionV2Env.REVIEW_ROUTER_INVESTIGATION_EVALUATION_PUBLIC_KEYS_JSON,
          ),
          ...definedOption(
            "promotionPolicyProfilesJson",
            reviewActionV2Env.REVIEW_ROUTER_INVESTIGATION_PROMOTION_POLICY_PROFILES_JSON,
          ),
        }).operatorRoutes
      : undefined);
  if (reviewInvestigationOperatorDependencies) {
    await registerReviewInvestigationOperatorRoutes(
      app,
      reviewInvestigationOperatorDependencies,
    );
  }

  const githubWebhookDependencies =
    options.githubWebhookDependencies ??
    (options.githubWebhookSecret && prisma
      ? createDefaultGitHubWebhookDependencies({
          webhookSecret: options.githubWebhookSecret,
          prisma,
          env: reviewActionV2Env,
        })
      : undefined);

  if (githubWebhookDependencies) {
    await registerGitHubWebhookRoutes(app, {
      ...githubWebhookDependencies,
      onProcessingDiagnostic: (error, context) => {
        bestEffortDiagnostic(() =>
          emitGitHubWebhookFailureDiagnostic(logger, error, {
            ...context,
            occurredAt: clock.now().toISOString(),
          }),
        );
        bestEffortDiagnostic(() =>
          githubWebhookDependencies.onProcessingDiagnostic?.(error, context),
        );
      },
    });
  }

  const gitLabIntegrationDependencies =
    options.gitLabIntegrationDependencies ??
    createDefaultGitLabIntegrationDependencies({
      actionSessionSecret: options.actionSessionSecret,
      clock,
      env: process.env,
      prisma,
      requestedIntents:
        prisma &&
        process.env.REVIEW_ROUTER_GITLAB_PROTECTED_REVIEW_ENABLED === "true"
          ? new PrismaReviewRequestedIntentStore(
              prisma,
              historyFeature
                ? {
                    historyCapture: {
                      register: (tx, intent, metadata) =>
                        historyFeature.writer.register(tx, intent, metadata),
                      changed: (tx, intent, previous) =>
                        historyFeature.writer.captureIntent(
                          tx,
                          intent,
                          previous,
                        ),
                    },
                  }
                : {},
            )
          : undefined,
    });

  if (gitLabIntegrationDependencies) {
    await registerGitLabIntegrationRoutes(app, {
      onSessionExchangeRejected: (diagnostic) =>
        logger.warn("GitLab session exchange rejected", diagnostic),
      ...gitLabIntegrationDependencies,
    });
  }
  if (
    prisma &&
    process.env.REVIEW_ROUTER_GITLAB_PROTECTED_REVIEW_ENABLED === "true"
  ) {
    await registerGitLabWebhookRoute(app, {
      inbox: new PrismaGitLabWebhookInbox(prisma),
      instanceBaseUrls: () => readGitLabApiBaseUrls(prisma, process.env),
      env: process.env,
      now: () => clock.now(),
    });
  }

  const actionControlPlaneDependencies =
    options.actionControlPlaneDependencies ??
    (options.actionSessionSecret && prisma
      ? (() => {
          const clock = new SystemClock();
          const githubAppPrivateKey = readGitHubAppPrivateKey();
          const conflictReviewFallbackEnabled =
            isConflictReviewFallbackEnabled();
          const codexRotatingActionRef =
            resolveReviewRouterCodexRotatingActionRef(reviewActionV2Env);
          const codexRotatingTrustedActionRefs =
            resolveReviewRouterCodexRotatingTrustedActionRefs(
              reviewActionV2Env,
            );
          const databaseRecoveryWitness = codexRotatingOAuthEnabled
            ? requireReviewRouterDatabaseRecoveryWitness(reviewActionV2Env)
            : undefined;
          const conflictPostingGatewayEnabled = Boolean(
            conflictReviewFallbackEnabled &&
            process.env.GITHUB_APP_ID &&
            githubAppPrivateKey &&
            process.env.GITHUB_APP_SLUG,
          );
          const conflictPostingGateway = conflictPostingGatewayEnabled
            ? new OctokitConflictReviewPostingGateway({
                assertCheckIdentityAllowed: (name) =>
                  assertUnreservedCheckIdentity(
                    name,
                    "conflict_posting_status_context_reserved",
                  ),
                appId: process.env.GITHUB_APP_ID,
                privateKey: githubAppPrivateKey ?? undefined,
                appSlug: process.env.GITHUB_APP_SLUG,
              })
            : undefined;
          // Also verifies managed-V2 session bootstrap; independent of legacy OAuth.
          const codexRotatingGitHubSecretGateway =
            process.env.GITHUB_APP_ID && githubAppPrivateKey
              ? new OctokitCodexRotatingGitHubSecretGateway({
                  appId: process.env.GITHUB_APP_ID,
                  privateKey: githubAppPrivateKey,
                  expectedApiUrl: publicApiUrl,
                  trustedActionRefs: codexRotatingTrustedActionRefs,
                  ...(() => {
                    const profile = readConversationQualification(
                      reviewActionV2Env.REVIEW_ROUTER_CONVERSATION_QUALIFICATION,
                    );
                    return profile
                      ? { gatewayInteractionRuntimeSha: profile.runtimeSha }
                      : {};
                  })(),
                })
              : undefined;
          if (codexRotatingOAuthEnabled && !codexEffectAuthorityPrisma) {
            throw new Error(
              "codex_oauth_database_effect_authority_unavailable",
            );
          }
          const codexRotatingOAuth = codexRotatingOAuthEnabled
            ? new PrismaCodexRotatingOAuthRepository(prisma, {
                actionRef: codexRotatingActionRef,
                allowedActionRefs: codexRotatingTrustedActionRefs,
                actionOwnerRepo: resolveActionOwnerRepo(codexRotatingActionRef),
                databaseRecoveryWitness: databaseRecoveryWitness!,
                databaseEffectAuthority: codexEffectAuthorityPrisma!,
              })
            : undefined;
          const hostedReviewStateAccess = new PrismaHostedReviewStateAccess(
            prisma,
          );
          const reviewStateAccess = codexRotatingOAuth
            ? new CompositeReviewStateAccess(
                codexRotatingOAuth,
                hostedReviewStateAccess,
              )
            : hostedReviewStateAccess;
          const codexRotatingVersionedWriteback =
            codexRotatingOAuth && codexRotatingGitHubSecretGateway
              ? new CodexRotatingVersionedWritebackDispatcher(
                  codexRotatingOAuth,
                  codexRotatingGitHubSecretGateway,
                  codexRotatingGitHubSecretGateway,
                  clock,
                )
              : undefined;
          const requestedIntentStore = new PrismaReviewRequestedIntentStore(
            prisma,
            historyFeature
              ? {
                  historyCapture: {
                    register: (tx, intent, metadata) =>
                      historyFeature.writer.register(tx, intent, metadata),
                    changed: (tx, intent, previous) =>
                      historyFeature.writer.captureIntent(tx, intent, previous),
                  },
                }
              : {},
          );
          const ledgerSecret =
            process.env.REVIEW_ROUTER_LEDGER_HMAC_KEY ??
            options.actionSessionSecret;
          const reviewRunControlRepositories =
            createPrismaReviewRunControlRepositories(prisma);
          return {
            repositories: new PrismaActionControlPlaneRepository(prisma),
            ...(conflictReviewFallbackEnabled
              ? {
                  conflictReviews: new PrismaConflictReviewRepository(prisma),
                }
              : {}),
            ...(conflictPostingGatewayEnabled
              ? {
                  conflictPostingSessions: new PrismaConflictReviewRepository(
                    prisma,
                  ),
                }
              : {}),
            conflictReviewRuntimeGate: {
              async assertConflictReviewRuntimeEnabled(input: {
                readonly repositoryFullName: string;
              }) {
                if (
                  !isConflictReviewFallbackAllowedForRepository(
                    input.repositoryFullName,
                  )
                ) {
                  throw new Error("conflict_review_runtime_disabled");
                }
              },
            },
            ...(conflictPostingGatewayEnabled
              ? { conflictReviewPostingAvailable: true }
              : {}),
            entitlements: new PrismaActionEntitlementPolicy(prisma),
            rateLimits: new ActionRateLimitPolicy(
              new PrismaRateLimitStore(prisma),
              clock,
            ),
            replayNonces: new PrismaActionOidcReplayNonceStore(prisma),
            legacyMutationAdmission:
              new ReviewRunControlLegacyMutationAdmission({
                repositoryIdentities:
                  reviewRunControlRepositories.repositoryIdentities,
                legacyAuthorityAdmission: new AdmitLegacyReviewMutation({
                  clock,
                  queries: reviewRunControlRepositories.mutationAuthorities,
                  commands: reviewRunControlRepositories.mutationAuthorities,
                }),
                ...(codexRotatingGitHubSecretGateway
                  ? {
                      workflowSourceVerifier: codexRotatingGitHubSecretGateway,
                    }
                  : {}),
              }),
            ...(codexRotatingOAuth ? { codexRotatingOAuth } : {}),
            codexRotatingReviewSnapshotAccess: reviewStateAccess,
            reviewSnapshots: new PrismaReviewSnapshotRepository(prisma),
            codexRotatingReviewExecutionCheckpointAccess: reviewStateAccess,
            reviewExecutionCheckpoints:
              new PrismaReviewExecutionCheckpointRepository(prisma),
            codexRotatingRuntimeGate: {
              assertCodexRotatingOAuthEnabled(input: {
                readonly repositoryFullName: string;
              }) {
                if (
                  !isCodexRotatingOAuthAllowedForRepository(
                    input.repositoryFullName,
                    reviewActionV2Env,
                  )
                ) {
                  throw new Error("codex_rotating_not_enabled");
                }
              },
            },
            codexRotatingMutationAdmission: {
              assertEnabled() {
                if (!codexRotatingOAuthEnabled) {
                  throw new Error("codex_rotating_not_enabled");
                }
              },
            },
            codexRotatingNewWorkAdmission: {
              assertAdmitted(input: { readonly repositoryFullName: string }) {
                assertCodexRotatingNewWorkAdmitted({
                  enabledValue:
                    reviewActionV2Env.REVIEW_ROUTER_CODEX_ROTATING_NEW_WORK_ADMISSION_ENABLED,
                  approvedRepositories: normalizeApprovedRepositories(
                    parseCommaSeparatedEnv(
                      reviewActionV2Env.REVIEW_ROUTER_CODEX_ROTATING_OAUTH_REPOSITORIES,
                    ),
                  ),
                  repositoryFullName: input.repositoryFullName,
                });
              },
            },
            ...(codexRotatingGitHubSecretGateway &&
            codexRotatingVersionedWriteback
              ? {
                  codexRotatingSecretsReadTokens:
                    codexRotatingGitHubSecretGateway,
                  codexRotatingSecretWriter: codexRotatingGitHubSecretGateway,
                  codexRotatingVersionedWriteback:
                    codexRotatingVersionedWriteback,
                  codexRotatingCheckoutTokens: codexRotatingGitHubSecretGateway,
                  codexRotatingWorkflowSourceVerifier:
                    codexRotatingGitHubSecretGateway,
                }
              : {}),
            ...(codexRotatingGitHubSecretGateway
              ? {
                  reviewIntentAdmissionRequired:
                    process.env
                      .REVIEW_ROUTER_REVIEW_V2_INTENT_ADMISSION_REQUIRED !==
                    "0",
                  hostedReviewPreleaseGate:
                    new ProductionHostedReviewPreleaseGate({
                      requestedIntentQueries: requestedIntentStore,
                      requestedIntentCommands: requestedIntentStore,
                      pullRequests: codexRotatingGitHubSecretGateway,
                      clock,
                      maxChangedLines: readHostedReviewMaxChangedLines(
                        process.env.REVIEW_ROUTER_HOSTED_MAX_CHANGED_LINES,
                      ),
                    }),
                }
              : {}),
            compatibility: new StaticActionRuntimeCompatibilityPolicy({
              blockedActionVersions: parseCommaSeparatedEnv(
                process.env.REVIEW_ROUTER_BLOCKED_ACTION_VERSIONS,
              ),
            }),
            sessions: new JoseActionSessionTokenService(
              options.actionSessionSecret,
            ),
            ...(conflictPostingGatewayEnabled
              ? {
                  postingSessions:
                    new JoseActionConflictReviewPostingSessionTokenService(
                      options.actionSessionSecret,
                    ),
                }
              : {}),
            ledgerKeys: new HmacActionLedgerKey(ledgerSecret),
            ...(codexRotatingOAuth
              ? { codexRotatingWritebackHmacKey: ledgerSecret }
              : {}),
            reviewThreadLifecycleResolver:
              new PrismaGitHubUserReviewThreadResolver(prisma),
            ...(process.env.GITHUB_APP_ID && githubAppPrivateKey
              ? {
                  commentTokens: new OctokitGitHubAppCommentTokenIssuer({
                    appId: process.env.GITHUB_APP_ID,
                    privateKey: githubAppPrivateKey,
                  }),
                  ...(conflictPostingGateway
                    ? {
                        conflictPostingGateway,
                        conflictPrePostValidator: conflictPostingGateway,
                      }
                    : {}),
                }
              : {}),
            oidcVerifier: new JoseGitHubActionsOidcTokenVerifier(),
            clock,
            ...(options.actionOidcAudience
              ? { oidcAudience: options.actionOidcAudience }
              : {}),
            ...(options.actionControlPlaneEnabled === false
              ? { controlPlaneEnabled: false }
              : {}),
          };
        })()
      : undefined);

  const disabledReviewActionV2RuntimeDependencies = prisma
    ? {
        readServerTime: () => readDatabaseServerTime(prisma),
        createRequestId: randomUUID,
        recordProtocolRejection: (diagnostic: {
          readonly operationId: string;
          readonly protocolErrorCode: string;
          readonly protocolIssues: readonly string[];
          readonly requestId: string;
          readonly statusCode: number;
          readonly internalFailureClass?: string;
          readonly internalFailureCode?: string;
          readonly internalFailureCauseCode?: string;
          readonly internalFailureStage?: string;
          readonly internalFailureIssues?: readonly string[];
        }) => logger.warn("Review Action v2 request rejected", diagnostic),
      }
    : undefined;
  if (
    reviewRunControlV2Enabled &&
    !options.reviewRunControlV2Dependencies &&
    !disabledReviewActionV2RuntimeDependencies
  ) {
    throw new Error("review_action_v2_run_control_dependencies_unavailable");
  }
  const memoryRuntime = prisma
    ? await createMemoryKnowledgeRuntime({
        prisma,
        workspaceSettings: (workspaceId, transaction) =>
          new PrismaWorkspaceMemorySettings(prisma).read(
            workspaceId,
            transaction,
          ),
        env: {
          ...reviewActionV2Env,
          ...(options.memoryServiceEnabled === undefined
            ? {}
            : {
                REVIEW_ROUTER_MEMORY_ENABLED: String(
                  options.memoryServiceEnabled,
                ),
              }),
        },
      })
    : undefined;
  const memoryAdmissionObserver = (
    event: import("./review-memory-admission.js").MemoryAdmissionDiagnostic,
  ) => logger.info("Memory admission diagnostic", event);
  const productionReviewActionV2Dependencies =
    reviewRunControlV2Enabled &&
    !options.reviewRunControlV2Dependencies &&
    !options.reviewRunControlV2HandlerDependencies &&
    !options.reviewExecutionV2Dependencies &&
    !options.reviewInvestigationV2Dependencies &&
    !options.reviewContextAttestationV2Dependencies &&
    !options.reviewEvidenceV2Dependencies &&
    !options.reviewSnapshotReadV2Dependencies &&
    !options.reviewPublicationRequestV2Dependencies &&
    disabledReviewActionV2RuntimeDependencies
      ? composeReviewActionV2ProductionRoutes({
          enabled: true,
          ...(gitLabIntegrationDependencies?.exchange &&
          gitLabIntegrationDependencies.protectedDispatches &&
          gitLabIntegrationDependencies.protectedPublisherCredentials
            ? {
                gitlab: {
                  exchange: gitLabIntegrationDependencies.exchange,
                  dispatches: gitLabIntegrationDependencies.protectedDispatches,
                  credentials:
                    gitLabIntegrationDependencies.protectedPublisherCredentials,
                },
              }
            : {}),
          ...(historyFeature ? { historyWriter: historyFeature.writer } : {}),
          ...(memoryRuntime
            ? {
                memoryInputAdmission: createReviewMemoryInputAdmission(
                  memoryRuntime,
                  memoryAdmissionObserver,
                ),
                investigationMemoryInputAdmission:
                  createInvestigationMemoryInputAdmission(memoryRuntime),
              }
            : {}),
          env: reviewActionV2Env,
          runtime: disabledReviewActionV2RuntimeDependencies,
          ...(prisma ? { prisma } : {}),
          ...(hostedCodexRelayDependencies
            ? { hostedRelay: hostedCodexRelayDependencies }
            : {}),
          ...(options.actionOidcAudience
            ? { oidcAudience: options.actionOidcAudience }
            : {}),
          ...(options.actionSessionSecret
            ? {
                ledgerHmacSecret:
                  reviewActionV2Env.REVIEW_ROUTER_LEDGER_HMAC_KEY ??
                  options.actionSessionSecret,
              }
            : {}),
          ...(options.reviewInvestigationTelemetrySamples
            ? {
                investigationTelemetrySamples:
                  options.reviewInvestigationTelemetrySamples,
              }
            : {}),
          recordInvestigationOperationsDiagnostic: (code) =>
            logger.warn("Review investigation operations diagnostic", {
              code,
            }),
          logger,
        })
      : undefined;
  if (productionReviewActionV2Dependencies?.gitlabReviewAuthorization) {
    await registerGitLabReviewRunAuthorizationRoute(app, {
      service: productionReviewActionV2Dependencies.gitlabReviewAuthorization,
      audience:
        gitLabIntegrationDependencies?.defaultAudience ?? defaultGitLabAudience,
    });
  }
  if (productionReviewActionV2Dependencies?.gitlabGatewayRuntimeConfig) {
    await registerReviewRunCheckoutRoute(
      app,
      productionReviewActionV2Dependencies.gitlabGatewayRuntimeConfig,
    );
  }
  if (productionReviewActionV2Dependencies?.gitlabReviewMetadata) {
    await registerReviewRunCheckoutRoute(
      app,
      productionReviewActionV2Dependencies.gitlabReviewMetadata,
    );
  }
  if (productionReviewActionV2Dependencies?.gitlabReviewLifecycle) {
    await registerReviewRunCheckoutRoute(
      app,
      productionReviewActionV2Dependencies.gitlabReviewLifecycle,
    );
  }
  const standaloneUsagePrivateKey =
    !productionReviewActionV2Dependencies?.providerUsage &&
    prisma &&
    actionControlPlaneDependencies
      ? readGitHubAppPrivateKey(reviewActionV2Env)
      : undefined;
  const providerUsageDependencies =
    productionReviewActionV2Dependencies?.providerUsage
      ? productionReviewActionV2Dependencies
      : prisma &&
          actionControlPlaneDependencies &&
          reviewActionV2Env.GITHUB_APP_ID &&
          standaloneUsagePrivateKey
        ? createProviderUsageSessionComposition({
            prisma,
            appId: reviewActionV2Env.GITHUB_APP_ID,
            privateKey: standaloneUsagePrivateKey,
            env: reviewActionV2Env,
          })
        : undefined;
  if (actionControlPlaneDependencies) {
    await registerActionControlPlaneRoutes(app, {
      ...actionControlPlaneDependencies,
      ...(providerUsageDependencies?.providerUsageActionSession
        ? {
            actionSessionUsageGrants:
              providerUsageDependencies.providerUsageActionSession,
          }
        : {}),
      ...(providerUsageDependencies?.providerUsageBootstrap
        ? {
            bootstrapUsageGrants:
              providerUsageDependencies.providerUsageBootstrap,
          }
        : {}),
    });
  }
  const reviewRunControlV2Dependencies =
    options.reviewRunControlV2Dependencies ??
    productionReviewActionV2Dependencies?.runControl ??
    (disabledReviewActionV2RuntimeDependencies
      ? composeReviewActionV2RunControlRoutes({
          enabled: reviewRunControlV2Enabled,
          runtime: disabledReviewActionV2RuntimeDependencies,
          ...(options.reviewRunControlV2HandlerDependencies
            ? { handlers: options.reviewRunControlV2HandlerDependencies }
            : {}),
        })
      : undefined);

  registerReviewActionV2ProtocolInfoRoute(app);
  if (reviewRunControlV2Dependencies) {
    await registerReviewRunControlV2Routes(app, reviewRunControlV2Dependencies);
  }
  if (productionReviewActionV2Dependencies?.reviewSkills) {
    await registerReviewRunSkillsRoute(
      app,
      productionReviewActionV2Dependencies.reviewSkills,
    );
  }
  if (
    providerUsageDependencies?.providerUsageRecovery ||
    providerUsageDependencies?.providerUsageNative
  ) {
    const usage = providerUsageDependencies;
    registerProviderUsageRecovery(app, {
      onFailure: () =>
        logger.warn("Provider usage maintenance failed", {
          event: "provider_usage_recovery_failed",
        }),
      runBatch: async () =>
        settleProviderUsageMaintenance([
          ...(usage.providerUsageRecovery
            ? [usage.providerUsageRecovery.runBatch()]
            : []),
          ...(usage.providerUsageNative
            ? [usage.providerUsageNative.runBatch()]
            : []),
        ]),
    });
  }
  if (providerUsageDependencies?.providerUsage) {
    await registerProviderUsageRoutes(
      app,
      providerUsageDependencies.providerUsage,
    );
  }
  if (productionReviewActionV2Dependencies?.contextTools) {
    await registerContextToolsRoutes(
      app,
      productionReviewActionV2Dependencies.contextTools,
    );
  }
  if (productionReviewActionV2Dependencies?.modelDispatch) {
    await registerReviewModelDispatchRoutes(
      app,
      productionReviewActionV2Dependencies.modelDispatch,
      (diagnostic) => logger.warn(JSON.stringify(diagnostic)),
    );
  }
  if (productionReviewActionV2Dependencies?.accountGatewayRelay) {
    // Selected production path: ReviewRouter -> Account Gateway -> Sub2API.
    // Do not silently fall back to the legacy direct hosted Codex relay.
    await registerReviewRunGatewayRelayRoutes(
      app,
      productionReviewActionV2Dependencies.accountGatewayRelay,
    );
  }
  if (productionReviewActionV2Dependencies?.accountGatewayCheckout) {
    await registerReviewRunGatewayCheckoutRoute(
      app,
      productionReviewActionV2Dependencies.accountGatewayCheckout,
    );
  }
  if (productionReviewActionV2Dependencies?.providerApiCheckout) {
    await registerReviewRunCheckoutRoute(
      app,
      productionReviewActionV2Dependencies.providerApiCheckout,
    );
  }
  if (productionReviewActionV2Dependencies?.modelRouteCheckout) {
    await registerReviewRunCheckoutRoute(
      app,
      productionReviewActionV2Dependencies.modelRouteCheckout,
    );
  }
  if (productionReviewActionV2Dependencies?.hostedModelRoute) {
    await registerReviewRunHostedModelRoute(
      app,
      productionReviewActionV2Dependencies.hostedModelRoute,
    );
  }
  await registerHostedV4ReadRoutes(
    app,
    productionReviewActionV2Dependencies?.hostedV4 ?? { enabled: false },
  );
  const reviewExecutionV2Dependencies =
    options.reviewExecutionV2Dependencies ??
    productionReviewActionV2Dependencies?.execution ??
    disabledReviewActionV2RuntimeDependencies;
  if (reviewExecutionV2Dependencies) {
    await registerReviewExecutionV2Routes(app, reviewExecutionV2Dependencies);
  }
  const reviewInvestigationV2Dependencies =
    options.reviewInvestigationV2Dependencies ??
    productionReviewActionV2Dependencies?.investigation ??
    disabledReviewActionV2RuntimeDependencies;
  if (reviewInvestigationV2Dependencies) {
    await registerReviewInvestigationV2Routes(
      app,
      reviewInvestigationV2Dependencies,
    );
  }
  const reviewContextAttestationV2Dependencies =
    options.reviewContextAttestationV2Dependencies ??
    productionReviewActionV2Dependencies?.contextAttestation ??
    disabledReviewActionV2RuntimeDependencies;
  if (reviewContextAttestationV2Dependencies) {
    await registerReviewContextAttestationV2Routes(
      app,
      reviewContextAttestationV2Dependencies,
    );
  }
  const reviewEvidenceV2Dependencies =
    options.reviewEvidenceV2Dependencies ??
    productionReviewActionV2Dependencies?.evidence ??
    disabledReviewActionV2RuntimeDependencies;
  if (reviewEvidenceV2Dependencies) {
    await registerReviewEvidenceV2Routes(app, reviewEvidenceV2Dependencies);
  }
  const reviewSnapshotReadV2Dependencies =
    options.reviewSnapshotReadV2Dependencies ??
    productionReviewActionV2Dependencies?.snapshot ??
    disabledReviewActionV2RuntimeDependencies;
  if (reviewSnapshotReadV2Dependencies) {
    await registerReviewSnapshotReadV2Routes(
      app,
      reviewSnapshotReadV2Dependencies,
    );
  }
  const reviewPublicationRequestV2Dependencies =
    options.reviewPublicationRequestV2Dependencies ??
    productionReviewActionV2Dependencies?.publication ??
    disabledReviewActionV2RuntimeDependencies;
  if (reviewPublicationRequestV2Dependencies) {
    await registerReviewPublicationRequestV2Routes(
      app,
      reviewPublicationRequestV2Dependencies,
    );
  }

  await registerActionMemoryRoutes(app);
  const actionMemoryV2 =
    options.actionMemoryV2Dependencies ??
    (actionControlPlaneDependencies && prisma && memoryRuntime
      ? {
          prisma,
          runtime: memoryRuntime,
          repositories: actionControlPlaneDependencies.repositories,
          sessions: actionControlPlaneDependencies.sessions,
          ...(actionControlPlaneDependencies.entitlements
            ? { entitlements: actionControlPlaneDependencies.entitlements }
            : {}),
          clock: actionControlPlaneDependencies.clock,
          sourceVerifier: new GitHubMemorySourceVerifier({
            prisma,
            env: reviewActionV2Env,
          }),
          enabled: options.actionControlPlaneEnabled !== false,
        }
      : undefined);
  if (actionMemoryV2) await registerActionMemoryV2Routes(app, actionMemoryV2);
  if (
    prisma &&
    memoryRuntime &&
    productionReviewActionV2Dependencies?.memoryRunAccess
  ) {
    await registerReviewMemoryRuntimeRoutes(
      app,
      new ReviewMemoryRuntimeGateway({
        prisma,
        runtime: memoryRuntime,
        access: productionReviewActionV2Dependencies.memoryRunAccess,
        ...(actionMemoryV2
          ? {
              automaticCurrent: createAutomaticConversationSourceCurrent({
                prisma,
                runtime: memoryRuntime,
                env: reviewActionV2Env,
                sourceVerifier: actionMemoryV2.sourceVerifier,
              }),
            }
          : {}),
      }),
      memoryAdmissionObserver,
    );
  }
  const actionConversation =
    options.actionConversationDependencies ??
    (actionMemoryV2 && prisma && memoryRuntime
      ? createActionConversationComposition({
          prisma,
          runtime: memoryRuntime,
          env: reviewActionV2Env,
          action: actionMemoryV2,
        })
      : undefined);
  if (actionConversation)
    await registerActionConversationRoutes(app, actionConversation);
  if (prisma && memoryRuntime)
    await registerMemoryOperatorRoutes(app, {
      prisma,
      runtime: memoryRuntime,
      operatorToken: reviewActionV2Env.REVIEW_ROUTER_MEMORY_OPERATOR_TOKEN,
    });

  if (actionControlPlaneDependencies && prisma) {
    const ingressEnabled =
      reviewActionV2Env.REVIEW_ROUTER_REVIEW_V2_INTENT_INGRESS_ENABLED === "1";
    const repositories = createPrismaReviewRunControlRepositories(prisma);
    await registerReviewV2RequestCommandRoutes(app, {
      repositories: actionControlPlaneDependencies.repositories,
      repositoryIdentities: repositories.repositoryIdentities,
      sessions: actionControlPlaneDependencies.sessions,
      ingress: new ReviewV2RequestIngressOutbox(
        new PrismaOutboxEventRepository(prisma),
        {
          async digestUtf8(value) {
            return createHash("sha256").update(value, "utf8").digest("hex");
          },
        },
      ),
      ...(actionControlPlaneDependencies.entitlements
        ? { entitlements: actionControlPlaneDependencies.entitlements }
        : {}),
      clock: actionControlPlaneDependencies.clock,
      retentionMs: readPositiveInteger(
        reviewActionV2Env.REVIEW_ROUTER_REVIEW_V2_INTENT_RETENTION_MS,
        30 * 24 * 60 * 60 * 1_000,
        "review_v2_intent_retention_invalid",
      ),
      enabled: ingressEnabled,
    });
  }

  app.register(fastifyTRPCPlugin, {
    prefix: "/trpc",
    trpcOptions: { router: appRouter },
  });

  app.addHook("onError", async (request, _reply, error) => {
    // Webhook JSON parsing precedes the route handler. Its error may contain
    // signed payload text and must never be recorded in operational logs.
    if (request.routeOptions.url === "/webhooks/github") {
      logger.error("GitHub webhook request failed", {
        code: "github_webhook_request_failed",
      });
      return;
    }
    logger.error("API request failed", { message: error.message });
  });

  if (prisma && options.prisma === undefined) {
    app.addHook("onClose", async () => {
      await prisma.$disconnect();
    });
  }
  if (codexEffectAuthorityPrisma && codexEffectAuthorityPrisma !== prisma) {
    app.addHook("onClose", async () => {
      await codexEffectAuthorityPrisma.$disconnect();
    });
  }
  if (
    options.commentTokenCustodyPrisma === undefined &&
    commentTokenCustodyPrisma &&
    commentTokenCustodyPrisma !== prisma
  ) {
    app.addHook("onClose", async () => {
      await commentTokenCustodyPrisma.$disconnect();
    });
  }

  return app;
}

function definedOption<const Key extends string>(
  key: Key,
  value: string | undefined,
): { readonly [Property in Key]: string } | Record<string, never> {
  return value
    ? ({ [key]: value } as { readonly [Property in Key]: string })
    : {};
}

function readOperatorCredentialSha256(
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  const value =
    env.REVIEW_ROUTER_REVIEW_CONFIG_OPERATOR_CREDENTIAL_SHA256?.trim();
  if (!value) return undefined;
  if (!/^[a-f0-9]{64}$/.test(value)) {
    throw new Error("review_router_operator_credential_hash_invalid");
  }
  return value;
}

function readCredentialSha256(
  raw: string | undefined,
  errorCode: string,
): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  if (!/^[a-f0-9]{64}$/.test(value)) throw new Error(errorCode);
  return value;
}

async function readDatabaseServerTime(prisma: PrismaClient): Promise<Date> {
  const rows = await prisma.$queryRaw<Array<{ serverTime: Date }>>`
    SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') AS "serverTime"
  `;
  const serverTime = rows[0]?.serverTime;
  if (!(serverTime instanceof Date) || !Number.isFinite(serverTime.getTime())) {
    throw new Error("review_action_v2_database_time_unavailable");
  }
  return serverTime;
}

function isPublicDemoPath(url: string): boolean {
  const path = url.split("?", 1)[0];
  return (
    path === "/" ||
    path === "/health" ||
    path === "/ready" ||
    path === "/demo" ||
    path === "/demo.md" ||
    path === "/docs" ||
    path === "/openapi.json"
  );
}

function parseCommaSeparatedEnv(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function createDefaultGitLabIntegrationDependencies(input: {
  readonly actionSessionSecret?: string | undefined;
  readonly clock: SystemClock;
  readonly env: NodeJS.ProcessEnv;
  readonly prisma?: PrismaClient | undefined;
  readonly requestedIntents?: PrismaReviewRequestedIntentStore | undefined;
}): RegisterGitLabIntegrationRoutesDependencies | undefined {
  const repositories = readGitLabStaticRepositories(
    input.env.REVIEW_ROUTER_GITLAB_STATIC_REPOSITORIES_JSON,
  );
  const apiToken = input.env.REVIEW_ROUTER_GITLAB_API_TOKEN;
  const apiBaseUrl = input.env.REVIEW_ROUTER_GITLAB_API_BASE_URL;
  // gitlab.com projects connect only through the GitLab account flow.
  const installerToken = isManualGitLabSetupSupported({ apiBaseUrl })
    ? input.env.REVIEW_ROUTER_GITLAB_INSTALLER_TOKEN
    : undefined;
  const installerAdminToken =
    input.env.REVIEW_ROUTER_GITLAB_INSTALLER_ADMIN_TOKEN;
  const environmentStatus = {
    actionSessionSecretConfigured: Boolean(input.actionSessionSecret),
    installerAdminTokenConfigured: Boolean(installerAdminToken),
    installerTokenConfigured: Boolean(installerToken),
    apiTokenConfigured: Boolean(apiToken),
    staticRepositoriesConfigured:
      repositories.length > 0 || Boolean(input.prisma),
    registeredRepositoryCount: input.prisma ? null : repositories.length,
    oidcAudienceConfigured: Boolean(
      input.env.REVIEW_ROUTER_GITLAB_OIDC_AUDIENCE,
    ),
    runtimeImageConfigured: Boolean(
      input.env.REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE,
    ),
  };
  const staticRepositoryRegistry =
    repositories.length > 0
      ? new StaticGitLabRepositoryRegistry(repositories)
      : undefined;
  const prismaRepositoryRegistry = input.prisma
    ? new PrismaGitLabRepositoryRegistry(input.prisma)
    : undefined;
  const repositoryRegistry =
    prismaRepositoryRegistry && staticRepositoryRegistry
      ? new FallbackGitLabRepositoryRegistry([
          prismaRepositoryRegistry,
          staticRepositoryRegistry,
        ])
      : (prismaRepositoryRegistry ?? staticRepositoryRegistry);
  const exchange =
    input.actionSessionSecret && repositoryRegistry
      ? {
          ...createGitLabExchangeClients({
            env: input.env,
            prisma: input.prisma,
          }),
          repositories: repositoryRegistry,
          sessions: new JoseGitLabActionSessionTokenService(
            input.actionSessionSecret,
          ),
        }
      : undefined;
  const installation =
    installerToken && installerAdminToken
      ? new GitLabInstallationGateway({
          token: installerToken,
          instance: apiBaseUrl
            ? gitLabInstanceFromOperatorApiUrl(apiBaseUrl)
            : gitLabDotCom(),
        })
      : undefined;
  const protectedStores = createGitLabProtectedReviewStores({
    env: input.env,
    prisma: input.prisma,
    exchangeConfigured: !!exchange,
  });
  const protectedReviewAdmission =
    protectedStores && input.prisma && input.requestedIntents && exchange
      ? (() => {
          const intents = input.requestedIntents!;
          return new GitLabReviewSizeAdmission({
            ...exchange,
            instances: new GitLabApiInstances(input.env),
            dispatches: protectedStores.protectedDispatches,
            identities: new PrismaScmRepositoryIdentityRepository(
              input.prisma!,
            ),
            intents,
            commands: intents,
            credentials: protectedStores.protectedPublisherCredentials,
            clock: input.clock,
            maxChangedLines: readHostedReviewMaxChangedLines(
              input.env.REVIEW_ROUTER_HOSTED_MAX_CHANGED_LINES,
            ),
          });
        })()
      : undefined;
  if (!exchange && !installation && !installerAdminToken) {
    return undefined;
  }

  return {
    clock: input.clock,
    environmentStatus,
    ...(exchange ? { exchange } : {}),
    ...(protectedStores ?? {}),
    ...(protectedReviewAdmission ? { protectedReviewAdmission } : {}),
    ...(input.env.REVIEW_ROUTER_GITLAB_OIDC_AUDIENCE
      ? { defaultAudience: input.env.REVIEW_ROUTER_GITLAB_OIDC_AUDIENCE }
      : {}),
    ...(input.env.REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE
      ? { defaultRuntimeImage: input.env.REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE }
      : {}),
    ...(installation ? { installation } : {}),
    ...(installerAdminToken ? { installerAdminToken } : {}),
  };
}

/** Without user instances this is the single operator-configured issuer. */
function createGitLabExchangeClients(input: {
  readonly env: NodeJS.ProcessEnv;
  readonly prisma?: PrismaClient | undefined;
}) {
  const { env, prisma } = input;
  const issuer = env.REVIEW_ROUTER_GITLAB_OIDC_ISSUER;
  const jwksUrl = env.REVIEW_ROUTER_GITLAB_OIDC_JWKS_URL;
  const apiToken = env.REVIEW_ROUTER_GITLAB_API_TOKEN;
  const apiBaseUrl = env.REVIEW_ROUTER_GITLAB_API_BASE_URL;
  const verifier = new JoseGitLabCiIdTokenVerifier({
    ...(issuer ? { issuer } : {}),
    ...(jwksUrl ? { jwksUrl } : {}),
  });
  const mergeRequests = new GitLabMergeRequestGateway({
    ...(apiToken ? { token: apiToken } : {}),
    instance: apiBaseUrl
      ? gitLabInstanceFromOperatorApiUrl(apiBaseUrl)
      : gitLabDotCom(),
  });
  const deniedCidrs = readGitLabInstanceDeniedCidrs(env);
  if (!deniedCidrs || !prisma) return { verifier, mergeRequests };
  const instances = new GitLabApiInstances(env);
  return {
    verifier: new InstanceGitLabCiIdTokenVerifier(verifier, {
      baseUrls: () => readGitLabApiBaseUrls(prisma, process.env),
      fetch: createUserGitLabFetch({ deniedCidrs }),
    }),
    mergeRequests: new InstanceGitLabMergeRequestGateway({
      homeBaseUrl: normalizeGitLabSourceBaseUrl(verifier.issuer),
      home: mergeRequests,
      instance: (baseUrl) => instances.instance(baseUrl),
    }),
  };
}

function readGitLabStaticRepositories(
  raw: string | undefined,
): readonly GitLabRepositoryContext[] {
  if (!raw?.trim()) {
    return [];
  }
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error("gitlab_static_repositories_invalid");
  }
  return parsed.map((repository) => {
    if (!isRecord(repository)) {
      throw new Error("gitlab_static_repository_invalid");
    }
    return {
      workspaceId: readString(repository.workspaceId, "workspaceId"),
      repositoryId: readString(repository.repositoryId, "repositoryId"),
      gitlabProjectId: readNumericString(
        repository.gitlabProjectId,
        "gitlabProjectId",
      ),
      ...(repository.sourceBaseUrl !== undefined
        ? {
            sourceBaseUrl: normalizeGitLabSourceBaseUrl(
              readString(repository.sourceBaseUrl, "sourceBaseUrl"),
            ),
          }
        : {}),
      fullName: readString(repository.fullName, "fullName"),
      owner: readString(repository.owner, "owner"),
      selected: repository.selected !== false,
      installationStatus:
        typeof repository.installationStatus === "string"
          ? repository.installationStatus
          : "active",
    };
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`gitlab_static_repository_${field}_invalid`);
  }
  return value.trim();
}

function readNumericString(value: unknown, field: string): string {
  const normalized = typeof value === "number" ? String(value) : value;
  const stringValue = readString(normalized, field);
  if (!/^[1-9][0-9]*$/.test(stringValue)) {
    throw new Error(`gitlab_static_repository_${field}_invalid`);
  }
  return stringValue;
}

function resolveActionOwnerRepo(actionRef: string | undefined): string {
  const normalized = actionRef?.trim() || "777genius/review-router";
  const ownerRepo = normalized.split("@", 1)[0] ?? normalized;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(ownerRepo)) {
    return "777genius/review-router";
  }
  return ownerRepo;
}
import { registerReviewRunSkillsRoute } from "./review-run-skills";
import {
  gitLabDotCom,
  gitLabInstanceFromOperatorApiUrl,
} from "@reviewrouter/shared/scm";
