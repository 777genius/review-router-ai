import { readGitLabRuntimeTarget } from "./gitlab/gitlab-runtime-config-target.js";
import { createGitLabReviewMetadataAccess } from "./gitlab/gitlab-review-metadata-access.js";
import { createGitLabReviewLifecycleAccess } from "./gitlab/gitlab-review-lifecycle-access.js";
import {
  assertReviewIntentRolloutConfiguration,
  reviewActionV2IntentAdmissionRequiredEnv,
} from "./review-v2-intent-rollout-configuration.js";
export {
  assertReviewIntentRolloutConfiguration,
  reviewActionV2IntentAdmissionRequiredEnv,
  reviewActionV2IntentIngressEnabledEnv,
  reviewActionV2WorkflowDispatchReadyEnv,
} from "./review-v2-intent-rollout-configuration.js";
import { createReviewRunGatewayTerminalRunReader } from "./review-run-gateway-terminal-run.js";
import { GitLabCurrentReviewRevision } from "./gitlab/gitlab-current-review-revision.js";
import { GitLabReviewRunAuthorization } from "./gitlab/gitlab-review-run-authorization.js";
import { GitLabReviewSizeAdmission } from "./gitlab/gitlab-review-size-admission.js";
import {
  GitLabRuntimeReleaseResolver,
  gitLabRuntimeReleaseBindingsEnv,
} from "./gitlab/gitlab-runtime-release.js";
import type { RegisterGitLabIntegrationRoutesDependencies } from "@reviewrouter/features-gitlab-integration";
import type { HistoryCapture } from "@reviewrouter/features-review-history/composition";
import type { Logger } from "@reviewrouter/platform-logger";
import { attestCompiledReviewActionV2ProducerContract } from "./review-action-v2-producer-contract-attestation.js";
import {
  validateReviewPublicationLifecycleVerification,
  lifecycleVerificationReviewProjectionPolicyVersion,
  LiveReviewPublicationLifecycleStatus,
} from "@reviewrouter/features-review-publishing/v2";
import {
  createReviewRunCompanionDispatchAdmission,
  assertLifecycleVerificationDispatchEvidence,
  assertReviewRunCompanionDispatchEvidence,
} from "./review-lifecycle-verification.js";
import { createReviewRunGatewayModelSettingsReader } from "./review-run-gateway-model-settings.js";
import type { ReviewModelDispatchApi } from "./review-model-dispatch.js";
import { assertReviewModelDispatchEvidence } from "./review-model-dispatch-evidence.js";
import { confirmOriginalHostedReviewBindingForCompletion } from "./review-run-hosted-binding.js";
import { createHostedModelDispatchProofReconciler } from "./review-model-dispatch-hosted-proof.js";
import {
  createReviewRunHostedModelRoute,
  type ReviewRunHostedModelRoute,
} from "./review-run-hosted-model-route.js";
import type { RegisterHostedCodexRelayRoutesDependencies } from "@reviewrouter/features-hosted-account-pool";
import { parseReviewConfigurationStrict } from "@reviewrouter/features-review-config";
import { createConsumerControlClient } from "@agent-teams/account-gateway/http";
import type { ProviderConnectionCapabilitiesV3 } from "@agent-teams/account-gateway/contracts";
import {
  createNativeGatewayRelayPolicySource,
  qualifiedGatewayRelayPolicy,
} from "./native-gateway-relay-policy";
import { PrismaProviderAccountRepository } from "@reviewrouter/features-provider-accounts";
import { createProviderUsageActionSessionIssuer } from "./provider-usage-action-session.js";
import { createProviderUsageRunCompletion } from "./provider-usage-run-completion.js";
import { createProviderUsageBootstrapIssuer } from "./provider-usage-bootstrap.js";
import { createProviderUsageActorResolver } from "./provider-usage-actor.js";
import { createProviderUsageGatewayReconciliation } from "./provider-usage-gateway-reconciliation.js";
import { createProviderUsageArtifactRecovery } from "./provider-usage-artifact-recovery-store.js";
import { ProviderUsageArtifactReader } from "./provider-usage-artifact-recovery.js";
import { createGatewayUsageRecorder } from "./provider-usage-gateway-recorder.js";
import {
  createProviderUsageApi,
  type ProviderUsageApi,
} from "./provider-usage-routes.js";
import { decryptServerToken } from "@reviewrouter/features-auth";
import {
  PrismaContextConnectionStore,
  deliverContextCredentials,
} from "@reviewrouter/features-review-context-tools";
import { createContextIssueReader } from "./github/context-issue-read.js";
import type { ContextToolsRunAccess } from "./review-context-tools.js";
import {
  accountModelCatalogResponseBytes,
  readPersonalAccountSharingEnabled,
} from "@reviewrouter/features-provider-accounts/composition";
import { createTrustedProducerReleaseMaterializer } from "@reviewrouter/features-review-run-control/composition";
export { createTrustedProducerReleaseMaterializer } from "@reviewrouter/features-review-run-control/composition";
import {
  createReviewRunGatewayCheckout,
  createGitLabReviewRunGatewayRuntimeConfig,
  createReviewRunProviderApiCheckout,
  createReviewRunModelRouteCheckout,
  type ReviewRunGatewayCheckout,
  type ReviewRunGatewayCheckoutTarget,
  type GitLabRuntimeConfigTarget,
} from "./review-run-gateway-checkout.js";
import {
  assertRelayProfilesApprovedForRuns,
  ProductionReviewRunRuntimeSnapshot,
  readServerApprovedReviewRunGatewayPolicy,
  readServerReviewRunGatewayRequestCaps,
} from "./review-run-runtime-snapshot";
import { PrismaReviewRunGatewayExecutionBinding } from "./prisma-review-run-gateway-execution-binding";
import {
  createReviewRunGatewayRelay,
  ReviewRunAuthorityUnavailableError,
  type ReviewRunGatewayRelay,
} from "./review-run-gateway-relay";
import {
  createRepositoryReleaseSelector,
  repositoryReleaseBindingsEnv,
} from "./review-action-v2-repository-release-selection";
import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import { App } from "@octokit/app";
import { ProductionHostedReviewPreleaseGate } from "./hosted-review-prelease-gate.js";
import { readHostedReviewMaxChangedLines } from "./hosted-review-config.js";
import { OctokitReviewSizeLimitNoticeGateway } from "./github/octokit-review-size-limit-notice-gateway.js";
import {
  HmacActionLedgerKey,
  JoseGitHubActionsOidcTokenVerifier,
  PrismaActionControlPlaneRepository,
} from "@reviewrouter/features-action-control-plane";
import type {
  RegisterReviewContextAttestationV2RoutesDependencies,
  RegisterReviewEvidenceV2RoutesDependencies,
  RegisterReviewExecutionV2RoutesDependencies,
  RegisterReviewInvestigationV2RoutesDependencies,
  RegisterReviewPublicationRequestV2RoutesDependencies,
  RegisterReviewRunControlV2RoutesDependencies,
  RegisterReviewSnapshotReadV2RoutesDependencies,
} from "@reviewrouter/features-action-control-plane/v2";
import { InvestigationTurnProviderKind } from "@reviewrouter/features-review-investigations";
import { HostedV4AuthorityBridge } from "@reviewrouter/features-hosted-account-pool";
import {
  investigationPrivateMaterialActiveKeyIdEnvironmentVariable,
  investigationPrivateMaterialKeysEnvironmentVariable,
  investigationPrivateMaterialTtlEnvironmentVariable,
  investigationRetentionMaintenanceEnabledEnvironmentVariable,
  loadConfiguredInvestigationPrivateMaterial,
  NodeSha256InvestigationDigest,
  PrismaInvestigationStore,
  type PrismaInvestigationStoreOptions,
} from "@reviewrouter/features-review-investigations/composition";
import {
  InvestigationRolloutCapability,
  InvestigationRolloutProvider,
  InvestigationTelemetrySource,
  ResolveInvestigationRollout,
  type InvestigationRolloutPolicy,
} from "@reviewrouter/features-review-investigation-operations";
import {
  EnvironmentInvestigationRolloutPolicyQuery,
  RunControlInvestigationEmergencyStopQuery,
  investigationContextCriticEnabledEnv,
  investigationCrossRevisionReplayEnabledEnv,
  investigationEmergencyDisabledEnv,
  investigationProductionEffectsEnabledEnv,
  investigationRecordingEnabledEnv,
  investigationRolloutSelectorsEnv,
  investigationShadowEnabledEnv,
  investigationVerifiedCleanEnabledEnv,
  readEnvironmentInvestigationRolloutPolicy,
} from "@reviewrouter/features-review-investigation-operations/composition";
import { ReviewActionV2RouteFailure } from "@reviewrouter/features-action-control-plane/v2";
import {
  ActualModelCompatibilityMode,
  ReviewProviderKind as EvidenceProviderKind,
  ReviewExecutionAttemptReportState,
  ReviewReuseEffectMode,
  canonicalizeReviewContextReusePolicyVector,
  reviewReuseEligibilityPolicyVersion,
  ReviewTaskKind as EvidenceTaskKind,
  ReviewTrustDomain as EvidenceTrustDomain,
  buildProviderInvocationIdentity,
  normalizeProviderInvocationManifest,
  serializeProviderInvocationManifestCanonicalWireJson,
  type CurrentEvidenceWriteSafetyDecisionPort,
  type CurrentReviewReusePolicyPort,
  type ReviewExecutionAttemptFactsPort,
} from "@reviewrouter/features-review-evidence";
import { VerifyAcceptedContextAttestation } from "@reviewrouter/features-review-context-attestation";
import { PrismaContextAttestationStore } from "@reviewrouter/features-review-context-attestation/composition";
import {
  PrismaInvestigationShadowEvidenceStore,
  PrismaReviewObservationStore,
  createInvestigationShadowEvidenceUseCases,
  createReviewEvidenceUseCases,
} from "@reviewrouter/features-review-evidence/composition";
import {
  CurrentReviewRevisionStatus,
  ReviewExecutionState,
  ReviewExecutionProviderKind,
  ReviewWorkSlotState,
  ReviewInvocationLeasePurpose,
  ReviewTaskKind as ExecutionTaskKind,
  projectionClaimsCompleteCoverage,
  type CurrentReviewRevisionPort,
  type ReviewExecution,
  type ReviewExecutionAuthorizationFactsPort,
  type ReviewExecutionLimits,
  type ReviewExecutionScope,
} from "@reviewrouter/features-review-executions";
import {
  PrismaReviewExecutionStore,
  type ReviewExecutionInputAdmissionPort,
  PrismaReviewRequestedIntentStore,
  createReviewExecutionsUseCases,
} from "@reviewrouter/features-review-executions/composition";
import {
  createConfiguredReviewProgressCapture,
  readReviewProgressSettings,
} from "@reviewrouter/features-review-progress/composition";
import {
  GitHubReviewPublicationLifecycleAdapter,
  GitLabReviewPublicationLifecycleAdapter,
  HmacReviewCommandLedgerVerifier,
  OctokitGitHubInstallationGraphqlClientFactory,
  resolveReviewCommandLedgerHmacSecret,
  trustedReviewCommandLedgerAuthorsFromEnv,
} from "@reviewrouter/features-review-publishing/v2/composition";
import {
  CanonicalReviewRevisionResolutionStatus,
  ProducerReleaseState,
  ProducerReleaseAttestationStatus,
  ScmProvider,
  ReviewProviderKind,
  ReviewMutationLaneKind,
  ReviewMutationMode,
  ReviewRunAuthorizationState as RunAuthorizationState,
  ReviewRunAuthorizationTokenResolutionStatus,
  ReviewSafetyDecisionKind,
  ReviewSafetyPolicyScope,
  ResolveReviewSafetyPolicy,
  ReviewTaskKind,
  canonicalJson,
  getPrimaryReviewRunReviewer,
  getReviewRunReviewer,
  parseReviewRunRuntimeSnapshot,
  reviewRunGatewayOwnedIdentity,
  reviewInvestigationCapabilityV1,
  readImplicitReviewAgentSelection,
  type CanonicalReviewRevisionResolverPort,
  type ReviewProtocolLimitsProfileQueryPort,
  type ProducerReleaseQueryPort,
  type ReviewRunAuthorization,
  type ReviewRunAuthorizationQueryPort,
  type ReviewSafetyDecisionResolverPort,
  type ScmRepositoryIdentityQueryPort,
} from "@reviewrouter/features-review-run-control";
import {
  composeProductionReviewRunAuthorizationPrerequisites,
  composeReviewRunControl,
  createPrismaReviewRunControlRepositories,
  PrismaReviewSafetyQueryRepository,
} from "@reviewrouter/features-review-run-control/composition";
import { reviewActionV2AbsoluteProtocolMaxima } from "./review-action-v2-protocol-policy.js";
import {
  readGitHubAppPrivateKey,
  resolveReviewRouterPublicApiUrl,
  resolveReviewRouterCodexRotatingActionRef,
} from "@reviewrouter/platform-config";
import {
  acquireCurrentScopeGuards,
  type PrismaClient,
} from "@reviewrouter/platform-db";
import {
  ConfiguredCapabilityKeyRing,
  JoseRotatingCapabilityCodec,
  type ConfiguredCapabilityVerificationKey,
} from "@reviewrouter/platform-signed-capabilities";
import {
  ReviewActionV2ProtocolErrorCode,
  reviewActionV2ContractSlot,
} from "@reviewrouter/protocol-review-action-v2";
import { SystemClock } from "@reviewrouter/shared";
import { ReviewActionV2ExecutionEvidenceCapabilityAdapter } from "./review-action-v2-execution-evidence-capabilities.js";
import {
  DisabledReviewActionV2InvestigationLeaseCapabilityAdapter,
  ReviewActionV2InvestigationLeaseCapabilityAdapter,
} from "./review-action-v2-investigation-lease-capabilities.js";
import { resolveReviewActionV2ProjectionPolicyVersion } from "./review-action-v2-projection-policy.js";
import { ReviewContextAttestationEvidenceAdapter } from "./review-context-attestation-evidence-adapter.js";
import { ContextAttestationInvestigationReceiptReplayAdapter } from "./review-investigation-receipt-replay-adapter.js";
import {
  composeReviewActionV2ContextAttestationRoutes,
  createInvestigationReceiptReplayPreparationPort,
  createReviewActionV2ContextReplayCoordinator,
  readReviewActionV2ContextCrypto,
} from "./review-action-v2-context-attestation-composition.js";
import {
  composeReviewActionV2EvidenceRoutes,
  composeReviewActionV2ExecutionRoutes,
  type ReviewActionV2ExecutionTimingPolicy,
  type ReviewActionV2FinalizationFactsPort,
  type ReviewActionV2LeaseSafetyPort,
} from "./review-action-v2-execution-evidence-composition.js";
import {
  composeReviewActionV2RunControlRoutes,
  createServerOwnedReviewActionV2AdmissionFacts,
  type ReviewActionV2RevisionHashPort,
  type ReviewInvestigationAuthorizationCapabilityPort,
} from "./review-action-v2-run-control-composition.js";
import { composeReviewActionV2SnapshotPublicationRoutes } from "./review-action-v2-production-composition-snapshot-publication.js";
import {
  ProductionInvestigationExecutionAuthority,
  ProductionInvestigationTurnEvidence,
  ReviewEvidenceInvestigationTerminalProjection,
  composeReviewActionV2InvestigationRoutes,
  composeReviewInvestigationUseCases,
} from "./review-action-v2-investigation-composition.js";
import { OctokitCodexRotatingGitHubSecretGateway } from "./github/octokit-codex-rotating-github-secret-gateway.js";
import { HostedV4ScmReadGateway } from "./github/hosted-v4-scm-read-gateway.js";
import { createHostedV4AuthoritySources } from "./hosted-v4-authority-sources.js";
import { composeHostedV4RelayAuthority } from "./hosted-v4-relay-authority.js";
import type { HostedV4ReadRoutesDependencies } from "./hosted-v4-read-routes.js";
import { ProductionReviewMutationAuthorityProofFacts } from "./review-action-v2-mutation-proof-facts.js";
import { OctokitReviewV2DispatchCapabilityInspector } from "./github/octokit-review-v2-dispatch-capability-inspector.js";
import { ReviewInvestigationCertificateVerificationAdapter } from "./review-investigation-certificate-verification-adapter.js";
import {
  ProductionReviewInvestigationFinalizationRolloutGuard,
  type ReviewInvestigationFinalizationRolloutGuardPort,
} from "./review-investigation-finalization-rollout-guard.js";
import {
  ReviewInvestigationRolloutGuard,
  type ReviewInvestigationRolloutCapabilityResolutionPort,
} from "./review-investigation-rollout-guard.js";
import {
  composePrismaReviewInvestigationTerminalTelemetry,
  ReviewInvestigationOperationsDiagnosticCode,
  type ReviewInvestigationOperationsDiagnosticPort,
  type ReviewInvestigationTerminalTelemetrySourcePort,
  type ReviewInvestigationTerminalTelemetrySamplePort,
} from "./review-investigation-operations-composition.js";

export const reviewActionV2CapabilityActiveKeyIdEnv =
  "REVIEW_ROUTER_REVIEW_V2_CAPABILITY_ACTIVE_KEY_ID";
export const reviewActionV2CapabilityKeysEnv =
  "REVIEW_ROUTER_REVIEW_V2_CAPABILITY_KEYS_JSON";
export const reviewInvestigationLeaseCapabilityActiveKeyIdEnv =
  "REVIEW_ROUTER_REVIEW_INVESTIGATION_LEASE_CAPABILITY_ACTIVE_KEY_ID";
export const reviewInvestigationLeaseCapabilityKeysEnv =
  "REVIEW_ROUTER_REVIEW_INVESTIGATION_LEASE_CAPABILITY_KEYS_JSON";
export const reviewActionV2ProviderVoteLanesEnv =
  "REVIEW_ROUTER_REVIEW_V2_PROVIDER_VOTE_LANES_JSON";
export const reviewActionV2ProjectionPolicyVersionEnv =
  "REVIEW_ROUTER_REVIEW_V2_PROJECTION_POLICY_VERSION";

export const reviewInvestigationRecordingEnabledEnv =
  investigationRecordingEnabledEnv;
export const reviewInvestigationShadowEnabledEnv =
  investigationShadowEnabledEnv;
export const reviewInvestigationCrossRevisionReplayEnabledEnv =
  investigationCrossRevisionReplayEnabledEnv;
export const reviewInvestigationContextCriticEnabledEnv =
  investigationContextCriticEnabledEnv;
export const reviewInvestigationVerifiedCleanEnabledEnv =
  investigationVerifiedCleanEnabledEnv;
export const reviewInvestigationProductionEffectsEnabledEnv =
  investigationProductionEffectsEnabledEnv;
export const reviewInvestigationEmergencyDisabledEnv =
  investigationEmergencyDisabledEnv;
export const reviewInvestigationRolloutSelectorsEnv =
  investigationRolloutSelectorsEnv;
export const reviewInvestigationPrivateMaterialActiveKeyIdEnv =
  investigationPrivateMaterialActiveKeyIdEnvironmentVariable;
export const reviewInvestigationPrivateMaterialKeysEnv =
  investigationPrivateMaterialKeysEnvironmentVariable;
export const reviewInvestigationPrivateMaterialTtlEnv =
  investigationPrivateMaterialTtlEnvironmentVariable;
export const reviewInvestigationMaintenanceEnabledEnv =
  investigationRetentionMaintenanceEnabledEnvironmentVariable;

type ReviewActionV2RouteRuntime = Pick<
  RegisterReviewRunControlV2RoutesDependencies,
  "readServerTime" | "createRequestId"
>;

export type ReviewActionV2ProductionRoutes = Readonly<{
  gitlabReviewAuthorization?: GitLabReviewRunAuthorization;
  gitlabGatewayRuntimeConfig?: ReturnType<
    typeof createGitLabReviewRunGatewayRuntimeConfig
  >;
  gitlabReviewMetadata?: ReturnType<typeof createGitLabReviewMetadataAccess>;
  gitlabReviewLifecycle?: ReturnType<typeof createGitLabReviewLifecycleAccess>;
  reviewSkills?: ReturnType<typeof createReviewRunSkillsReader>;
  providerUsage?: ProviderUsageApi;
  providerUsageActionSession?: ReturnType<
    typeof createProviderUsageActionSessionIssuer
  >;
  providerUsageBootstrap?: ReturnType<
    typeof createProviderUsageBootstrapIssuer
  >;
  providerUsageNative?: ReturnType<
    typeof createProviderUsageGatewayReconciliation
  >;
  providerUsageRecovery?: ReturnType<
    typeof createProviderUsageArtifactRecovery
  >;
  contextTools?: ContextToolsRunAccess;
  /** Run-wide memory is shared by the captured reviewers; tool access remains reviewer-scoped. */
  memoryRunAccess?: Readonly<{
    authorize(token: string): Promise<ReviewRunAuthorization | null>;
  }>;
  accountGatewayRelay?: ReviewRunGatewayRelay;
  modelDispatch?: ReviewModelDispatchApi;
  accountGatewayCheckout?: ReviewRunGatewayCheckout;
  providerApiCheckout?: ReviewRunGatewayCheckout;
  modelRouteCheckout?: ReviewRunGatewayCheckout;
  hostedModelRoute?: ReviewRunHostedModelRoute;
  hostedV4: HostedV4ReadRoutesDependencies;
  hostedV4Relay: Readonly<{
    enabled: false;
    resolver?: ReturnType<typeof composeHostedV4RelayAuthority>["resolver"];
  }>;
  runControl: RegisterReviewRunControlV2RoutesDependencies;
  execution: RegisterReviewExecutionV2RoutesDependencies;
  investigation: RegisterReviewInvestigationV2RoutesDependencies;
  contextAttestation: RegisterReviewContextAttestationV2RoutesDependencies;
  evidence: RegisterReviewEvidenceV2RoutesDependencies;
  snapshot: RegisterReviewSnapshotReadV2RoutesDependencies;
  publication: RegisterReviewPublicationRequestV2RoutesDependencies;
}>;

export function composeReviewActionV2ProductionRunControl(input: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly prisma: PrismaClient;
  readonly oidcAudience?: string | undefined;
  readonly nativeGatewayCatalog?: ProviderConnectionCapabilitiesV3 | undefined;
}) {
  const githubAppId = requiredEnv(input.env, "GITHUB_APP_ID");
  const githubAppPrivateKey = readGitHubAppPrivateKey(input.env);
  if (!githubAppPrivateKey) {
    throw new Error("review_action_v2_github_app_private_key_missing");
  }
  const oidcAudience =
    input.oidcAudience ??
    requiredEnv(input.env, "REVIEW_ROUTER_ACTION_OIDC_AUDIENCE");
  const providerVoteLanes = readProviderVoteLanes(input.env);
  const configuredProjectionPolicyVersion = requiredEnv(
    input.env,
    reviewActionV2ProjectionPolicyVersionEnv,
  );
  const projectionPolicyVersion = resolveReviewActionV2ProjectionPolicyVersion(
    configuredProjectionPolicyVersion,
  );
  if (projectionPolicyVersion === null) {
    throw new Error("review_action_v2_projection_policy_version_unsupported");
  }
  const clock = new SystemClock();
  const digest = new ProductionReviewActionV2Digest();
  const implicitAgent = readImplicitReviewAgentSelection(
    input.env.REVIEW_ROUTER_AGENT_PROFILE,
  );
  const gatewayRequestCaps = readServerReviewRunGatewayRequestCaps(
    input.env.REVIEW_ROUTER_GATEWAY_REQUEST_CAPS_JSON,
  );
  const accountGatewayRelayPolicy =
    input.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_RELAY_ENABLED === "1"
      ? qualifiedGatewayRelayPolicy(
          requiredEnv(input.env, "REVIEW_ROUTER_ACCOUNT_GATEWAY_RELAY_POLICY"),
          input.nativeGatewayCatalog,
        )
      : undefined;
  const nativeGatewayPolicySource = createNativeGatewayRelayPolicySource(
    input.env,
    {
      ...(input.nativeGatewayCatalog
        ? { initialCatalog: input.nativeGatewayCatalog }
        : {}),
    },
  );
  const runGatewayPolicy = readServerApprovedReviewRunGatewayPolicy(
    input.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_POLICY,
  );
  if (accountGatewayRelayPolicy)
    assertRelayProfilesApprovedForRuns(
      accountGatewayRelayPolicy.profiles.map(
        (entry) => entry.profile.profileId,
      ),
      runGatewayPolicy,
    );
  const runtimeSnapshots = new ProductionReviewRunRuntimeSnapshot(
    input.prisma,
    runGatewayPolicy,
    input.env.ACCOUNT_GATEWAY_OPERATOR_WORKSPACE_ID,
    readPersonalAccountSharingEnabled(input.env),
    implicitAgent.profileRef,
    implicitAgent.preferSkillsProfile,
    accountGatewayRelayPolicy
      ? {
          ...accountGatewayRelayPolicy,
          requestCaps: gatewayRequestCaps,
        }
      : undefined,
    nativeGatewayPolicySource,
  );
  const skillsSnapshots = new ProductionReviewSkillsSnapshot(input.prisma);
  const repositories = createPrismaReviewRunControlRepositories(
    input.prisma,
    async (transaction, candidate) =>
      (await skillsSnapshots.prelock(transaction, candidate)) &&
      (await runtimeSnapshots.matchesAdmission(transaction, candidate)) &&
      (await skillsSnapshots.matchesAdmission(transaction, candidate)),
    nativeGatewayPolicySource
      ? (candidate) => runtimeSnapshots.isAdmissionFresh(candidate)
      : undefined,
  );
  const actionRepositories = new PrismaActionControlPlaneRepository(
    input.prisma,
  );
  const prerequisites = composeProductionReviewRunAuthorizationPrerequisites({
    githubAppId,
    githubAppPrivateKey,
    env: input.env,
    releases: repositories.producerReleases,
    digest,
  });
  const mutationSafetyResolver = new ResolveReviewSafetyPolicy({
    clock,
    digest,
    policyQueries: repositories.safetyControls,
    emergencyQueries: repositories.safetyControls,
  });
  const workflowInventory = new OctokitCodexRotatingGitHubSecretGateway({
    appId: githubAppId,
    privateKey: githubAppPrivateKey,
    expectedApiUrl: resolveReviewRouterPublicApiUrl(input.env),
  });
  const dispatchCapability = new OctokitReviewV2DispatchCapabilityInspector({
    appId: githubAppId,
    privateKey: githubAppPrivateKey,
  });
  const mutationAuthorityProofFacts =
    new ProductionReviewMutationAuthorityProofFacts({
      prisma: input.prisma,
      identities: repositories.repositoryIdentities,
      authorities: repositories.mutationAuthorities,
      actionRepositories,
      releaseAttestations: prerequisites.releaseAttestations,
      producerReleases: repositories.producerReleases,
      selectedProducerActionCommitSha: () => {
        try {
          return (
            resolveReviewRouterCodexRotatingActionRef(input.env).split(
              "@",
            )[1] ?? null
          );
        } catch {
          return null;
        }
      },
      safety: mutationSafetyResolver,
      workflowInventory,
      dispatchCapability,
      completionWorkerConfigured:
        input.env.REVIEW_ROUTER_REVIEW_V2_WORKER_ENABLED === "1",
      directV2InitializationEnabled:
        input.env.REVIEW_ROUTER_REVIEW_V2_DIRECT_INITIALIZATION_ENABLED === "1",
      now: () => clock.now(),
    });
  const runControl = composeReviewRunControl({
    runtimeSnapshots,
    skillsSnapshots,
    clock,
    identifiers: { nextId: (prefix) => `${prefix}-${randomUUID()}` },
    digest,
    tokens: prerequisites.tokens,
    protocolLimitsQueries: repositories.producerReleases,
    protocolLimitsCommands: repositories.producerReleases,
    operationalSloQueries: repositories.producerReleases,
    operationalSloCommands: repositories.producerReleases,
    releaseQueries: repositories.producerReleases,
    releaseCommands: repositories.producerReleases,
    identityQueries: repositories.repositoryIdentities,
    identityCommands: repositories.repositoryIdentities,
    authorityQueries: repositories.mutationAuthorities,
    authorityCommands: repositories.mutationAuthorities,
    mutationAuthorityProofFacts,
    policyQueries: repositories.safetyControls,
    policyCommands: repositories.safetyControls,
    emergencyQueries: repositories.safetyControls,
    emergencyCommands: repositories.safetyControls,
    safetyInspections: repositories.safetyControls,
    authorizationQueries: repositories.authorizations,
    authorizationCommands: repositories.authorizations,
    absoluteProtocolMaxima: reviewActionV2AbsoluteProtocolMaxima,
  });
  return Object.freeze({
    clock,
    digest,
    repositories,
    actionRepositories,
    prerequisites,
    runtimeSnapshots,
    accountGatewayRelayPolicy,
    nativeGatewayPolicySource,
    runControl,
    oidcAudience,
    providerVoteLanes,
    projectionPolicyVersion,
    workflowInventory,
  });
}

export function composeReviewActionV2ProductionRoutes(input: {
  readonly gitlab?: {
    readonly exchange: NonNullable<
      RegisterGitLabIntegrationRoutesDependencies["exchange"]
    >;
    readonly dispatches: NonNullable<
      RegisterGitLabIntegrationRoutesDependencies["protectedDispatches"]
    >;
    readonly credentials: NonNullable<
      RegisterGitLabIntegrationRoutesDependencies["protectedPublisherCredentials"]
    >;
  };
  readonly nativeGatewayCatalog?: ProviderConnectionCapabilitiesV3 | undefined;
  readonly historyWriter?: HistoryCapture;
  readonly memoryInputAdmission?: ReviewExecutionInputAdmissionPort;
  readonly investigationMemoryInputAdmission?: PrismaInvestigationStoreOptions["inputAdmission"];
  readonly enabled: boolean;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly runtime: ReviewActionV2RouteRuntime;
  readonly prisma?: PrismaClient | undefined;
  readonly hostedRelay?: RegisterHostedCodexRelayRoutesDependencies;
  readonly oidcAudience?: string | undefined;
  readonly ledgerHmacSecret?: string | undefined;
  readonly investigationTelemetrySamples?:
    | ReviewInvestigationTerminalTelemetrySamplePort
    | undefined;
  readonly recordInvestigationOperationsDiagnostic?:
    | ((
        code: ReviewInvestigationOperationsDiagnosticCode,
      ) => Promise<void> | void)
    | undefined;
  readonly logger?: Pick<Logger, "warn">;
}): ReviewActionV2ProductionRoutes {
  if (!input.enabled) {
    return Object.freeze({
      hostedV4: { enabled: false },
      hostedV4Relay: { enabled: false },
      runControl: input.runtime,
      execution: input.runtime,
      investigation: input.runtime,
      contextAttestation: input.runtime,
      evidence: input.runtime,
      snapshot: input.runtime,
      publication: input.runtime,
    });
  }
  if (!input.prisma) {
    throw new Error("review_action_v2_prisma_unavailable");
  }
  const prisma = input.prisma;
  const githubAppId = requiredEnv(input.env, "GITHUB_APP_ID");
  const githubAppPrivateKey = readGitHubAppPrivateKey(input.env);
  if (!githubAppPrivateKey) {
    throw new Error("review_action_v2_github_app_private_key_missing");
  }
  const ledgerHmacSecret = resolveReviewCommandLedgerHmacSecret(
    input.env,
    input.ledgerHmacSecret,
  );
  const commandLedgers = new HmacReviewCommandLedgerVerifier(
    ledgerHmacSecret ? new HmacActionLedgerKey(ledgerHmacSecret) : null,
  );
  assertReviewIntentRolloutConfiguration(input.env);
  const investigationRollout = readInvestigationRolloutPolicy(input.env);
  const investigationRecordingEnabled = investigationCapabilityEnabled(
    investigationRollout,
    InvestigationRolloutCapability.Recording,
  );
  const investigationPrivateMaterial = investigationRecordingEnabled
    ? loadConfiguredInvestigationPrivateMaterial(input.env)
    : null;
  if (investigationRecordingEnabled && !investigationPrivateMaterial) {
    throw new Error("investigation_private_material_configuration_required");
  }
  if (
    investigationRecordingEnabled &&
    input.env[investigationRetentionMaintenanceEnabledEnvironmentVariable] !==
      "1"
  ) {
    throw new Error("investigation_retention_maintenance_required");
  }
  const {
    clock,
    digest,
    repositories,
    actionRepositories,
    prerequisites,
    runtimeSnapshots,
    accountGatewayRelayPolicy,
    nativeGatewayPolicySource,
    runControl,
    oidcAudience,
    providerVoteLanes,
    workflowInventory,
  } = composeReviewActionV2ProductionRunControl({
    env: input.env,
    prisma: input.prisma,
    nativeGatewayCatalog: input.nativeGatewayCatalog,
    ...(input.oidcAudience === undefined
      ? {}
      : { oidcAudience: input.oidcAudience }),
  });
  const schemaBoundRuntime = {
    ...input.runtime,
    async assertAuthorizationSchema(token: string, schemaDigest: string) {
      const resolved =
        await runControl.authorizations.resolveReviewRunAuthorizationToken({
          token,
        });
      if (
        resolved.status === ReviewRunAuthorizationTokenResolutionStatus.Valid &&
        resolved.authorization.schemaDigest !== schemaDigest
      ) {
        throw new ReviewActionV2RouteFailure(
          403,
          ReviewActionV2ProtocolErrorCode.Forbidden,
          ["authorization_schema_slot_mismatch"],
        );
      }
    },
  };
  const investigationRolloutGuard = new ReviewInvestigationRolloutGuard(
    new ResolveInvestigationRollout(
      new EnvironmentInvestigationRolloutPolicyQuery(input.env),
      new RunControlInvestigationEmergencyStopQuery({
        findApplicable: async (target) =>
          (
            await repositories.safetyControls.findApplicableReviewSafetyEmergencyControls(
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
  );

  const historyWriter =
    input.env.REVIEW_ROUTER_REVIEW_HISTORY_CAPTURE === "1"
      ? input.historyWriter
      : undefined;
  if (input.env.REVIEW_ROUTER_REVIEW_HISTORY_CAPTURE === "1" && !historyWriter)
    throw new Error("review_history_capture_binding_required");
  const requestedIntentStore = new PrismaReviewRequestedIntentStore(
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
  const admissionFacts = createServerOwnedReviewActionV2AdmissionFacts({
    providerApiSource: workflowInventory,
    revisionResolver: prerequisites.revisionResolver,
    releaseAttestations: prerequisites.releaseAttestations,
    providerVoteLanes,
    requestedIntents: requestedIntentStore,
    requestedIntentRequired:
      input.env[reviewActionV2IntentAdmissionRequiredEnv] === "1",
    ...(input.env[reviewActionV2IntentAdmissionRequiredEnv] === "1"
      ? {
          clock,
          requestedIntentAdmission: new ProductionHostedReviewPreleaseGate({
            requestedIntentQueries: requestedIntentStore,
            requestedIntentCommands: requestedIntentStore,
            pullRequests: workflowInventory,
            clock,
            maxChangedLines: readHostedReviewMaxChangedLines(
              input.env.REVIEW_ROUTER_HOSTED_MAX_CHANGED_LINES,
            ),
            sizeLimitNotices: new OctokitReviewSizeLimitNoticeGateway({
              appId: githubAppId,
              privateKey: githubAppPrivateKey,
            }),
          }),
        }
      : {}),
  });
  const revisionHashes: ReviewActionV2RevisionHashPort = {
    digest: (revision) => digest.digestUtf8(canonicalJson(revision)),
  };
  const investigationOperationsDiagnostics: ReviewInvestigationOperationsDiagnosticPort =
    {
      record: (code) => input.recordInvestigationOperationsDiagnostic?.(code),
    };
  const repositoryReleaseSelector = createRepositoryReleaseSelector(
    input.env[repositoryReleaseBindingsEnv],
    repositories.producerReleases,
  );
  const runControlHandlers = {
    repositoryReleaseSelector,
    oidcVerifier: new JoseGitHubActionsOidcTokenVerifier(),
    oidcAudience,
    actionRepositories,
    repositoryIdentities: repositories.repositoryIdentities,
    producerReleases: repositories.producerReleases,
    trustedProducerReleaseMaterializer:
      createTrustedProducerReleaseMaterializer({
        digest,
        producerReleases: runControl.producerReleases,
        releaseQueries: repositories.producerReleases,
        protocolLimitsQueries: repositories.producerReleases,
        operationalSloQueries: repositories.producerReleases,
      }),
    admissionFacts,
    revisionHashes,
    authorizations: runControl.authorizations,
    digest,
    absoluteProtocolMaxima: reviewActionV2AbsoluteProtocolMaxima,
    authorizationTtlMs: productionTiming.authorizationTtlMs,
    maxAuthorizationLifetimeMs: readMaxAuthorizationLifetimeMs(input.env),
    reviewInvestigationCapability:
      new ProductionReviewInvestigationAuthorizationCapability(
        investigationRolloutGuard,
        investigationOperationsDiagnostics,
      ),
  } as const;

  const progressCapture = createConfiguredReviewProgressCapture(
    readReviewProgressSettings(input.env, input.logger),
  );
  const executionStore = new PrismaReviewExecutionStore(input.prisma, {
    ...(historyWriter
      ? {
          historyCapture: (tx, execution) =>
            historyWriter.captureExecution(tx, execution),
        }
      : {}),
    ...(input.memoryInputAdmission
      ? { inputAdmission: input.memoryInputAdmission }
      : {}),
    ...(progressCapture ? { progressCapture } : {}),
  });
  const gitlabCurrentRevision =
    input.env.REVIEW_ROUTER_GITLAB_PROTECTED_REVIEW_ENABLED === "true"
      ? new GitLabCurrentReviewRevision(input.prisma, input.env)
      : undefined;
  const currentRevision = new ProductionCurrentReviewRevisionAdapter({
    prisma: input.prisma,
    identities: repositories.repositoryIdentities,
    actionRepositories,
    revisionResolver: prerequisites.revisionResolver,
    ...(gitlabCurrentRevision ? { gitlab: gitlabCurrentRevision } : {}),
  });
  const executionAuthorizations =
    new ProductionReviewExecutionAuthorizationFactsAdapter(
      repositories.authorizations,
      repositories.producerReleases,
      clock,
    );
  const executions = createReviewExecutionsUseCases({
    authorizationFacts: executionAuthorizations,
    currentRevision,
    executionQueries: executionStore,
    executionCommands: executionStore,
    invocationFlightQueries: executionStore,
    requestedIntentQueries: requestedIntentStore,
    requestedIntentCommands: requestedIntentStore,
    digest,
    clock,
    requestedIntentAdmissionRequired:
      input.env[reviewActionV2IntentAdmissionRequiredEnv] === "1",
  });

  const observationStore = new PrismaReviewObservationStore(input.prisma);
  const investigationShadowEvidenceStore =
    new PrismaInvestigationShadowEvidenceStore(input.prisma);
  const investigationShadowEvidence = createInvestigationShadowEvidenceUseCases(
    {
      commands: investigationShadowEvidenceStore,
      queries: investigationShadowEvidenceStore,
      pruner: investigationShadowEvidenceStore,
      digest,
      clock: { nowMs: () => clock.now().getTime() },
    },
  );
  const contextAttestationStore = new PrismaContextAttestationStore(
    input.prisma,
  );
  const investigationStore = new PrismaInvestigationStore(input.prisma, {
    operationalRetentionMs: productionTiming.retentionDurationMs,
    ...(input.investigationMemoryInputAdmission
      ? { inputAdmission: input.investigationMemoryInputAdmission }
      : {}),
  });
  const investigationTerminalTelemetry =
    composePrismaReviewInvestigationTerminalTelemetry({
      prisma: input.prisma,
      investigations: investigationStore,
      sources: new RolloutReviewInvestigationTerminalTelemetrySource(
        investigationRolloutGuard,
      ),
      ...(input.investigationTelemetrySamples
        ? { samples: input.investigationTelemetrySamples }
        : {}),
      diagnostics: investigationOperationsDiagnostics,
    });
  const contextAttestationVerifier = new VerifyAcceptedContextAttestation({
    store: contextAttestationStore,
    clock: { nowMs: () => clock.now().getTime() },
  });
  const safety = new ProductionReviewActionV2SafetyAdapter(
    runControl.safetyResolver,
  );
  const reusePolicy = new ProductionReviewReusePolicyAdapter({
    safety: runControl.safetyResolver,
    releases: repositories.producerReleases,
    digest,
  });
  const evidence = createReviewEvidenceUseCases({
    attempts: new ProductionReviewExecutionAttemptFactsAdapter({
      executions: executionStore,
      authorizations: repositories.authorizations,
      releases: repositories.producerReleases,
      digest,
      clock,
    }),
    writeSafety: safety,
    reusePolicy,
    observationCommands: observationStore,
    observationQueries: observationStore,
    pruner: observationStore,
    identities: { nextObservationId: () => `observation-${randomUUID()}` },
    contextAttestations: new ReviewContextAttestationEvidenceAdapter(
      contextAttestationVerifier,
    ),
    investigationCertificates:
      new ReviewInvestigationCertificateVerificationAdapter(
        investigationStore,
        new NodeSha256InvestigationDigest(),
        investigationRolloutGuard,
      ),
    investigationCertificateAcceptanceEnabled:
      input.env[reviewInvestigationShadowEnabledEnv] === "1",
    digest,
    clock: { nowMs: () => clock.now().getTime() },
    reuseTtlMs: productionTiming.evidenceReuseTtlMs,
    retainTtlMs: productionTiming.retentionDurationMs,
  });

  const capabilityKeyRing = readCapabilityKeyRing(input.env);
  const capabilities = new ReviewActionV2ExecutionEvidenceCapabilityAdapter(
    new JoseRotatingCapabilityCodec(capabilityKeyRing),
    capabilityKeyRing,
    "reviewrouter-review-action-v2",
    randomUUID,
  );
  const investigationLeaseCapabilities = investigationRecordingEnabled
    ? createInvestigationLeaseCapabilityAdapter(input.env)
    : new DisabledReviewActionV2InvestigationLeaseCapabilityAdapter();
  const contextCrypto = readReviewActionV2ContextCrypto(input.env);
  const contextAttestationHandlers = {
    authorizations: runControl.authorizations,
    executionQueries: executionStore,
    observations: observationStore,
    reusePolicy,
    store: contextAttestationStore,
    cipher: contextCrypto.cipher,
    capabilities,
    investigationLeaseQueries: investigationStore,
    investigationQueries: investigationStore,
    investigationLeaseCapabilities,
    investigationRollout: investigationRolloutGuard,
    digest,
    checkoutTrees: new ProductionReviewActionV2CheckoutTreeResolver({
      prisma,
      githubAppId,
      githubAppPrivateKey,
    }),
    producerReleases: {
      async resolve({ producerReleaseId }: { producerReleaseId: string }) {
        const release =
          await repositories.producerReleases.findProducerReleaseById(
            producerReleaseId,
          );
        return release?.state === ProducerReleaseState.Registered
          ? {
              capabilityProfile: release.capabilityProfile,
              runtimeCommitSha: release.runtimeCommitSha,
              contextGatewayPolicyVersion: release.contextGatewayPolicyVersion,
              contextGatewayEntrypointDigest:
                release.contextGatewayEntrypointDigest,
            }
          : null;
      },
    },
    now: () => clock.now(),
    nextId: (kind: "gateway_session" | "attestation" | "replay_proof") =>
      `${kind}-${randomUUID()}`,
    sessionSecretKey: contextCrypto.sessionSecretKey,
    config: {
      sessionLifetimeMs: productionTiming.maxAuthorizationLifetimeMs,
      reuseTtlMs: productionTiming.evidenceReuseTtlMs,
      replayProofLifetimeMs: 10 * 60 * 1_000,
      replayCapabilityLifetimeMs: 10 * 60 * 1_000,
      attachmentCapabilityLifetimeMs:
        executionTiming.attachmentCapabilityDurationMs,
    },
  } as const;
  const contextReplay = createReviewActionV2ContextReplayCoordinator(
    contextAttestationHandlers,
  );
  const contextAttestation = composeReviewActionV2ContextAttestationRoutes({
    enabled: true,
    runtime: schemaBoundRuntime,
    handlers: contextAttestationHandlers,
  });
  const common = {
    authorizations: runControl.authorizations,
    authorizationQueries: repositories.authorizations,
    executionQueries: executionStore,
    protocolLimits: repositories.producerReleases,
    digest,
    capabilities,
    now: () => clock.now(),
    nextId: (kind: "lease" | "attempt" | "observation_ref") =>
      `${kind}-${randomUUID()}`,
    timing: executionTiming,
    verifyLifecycleDispatchEvidence: (
      facts: Omit<
        Parameters<typeof assertLifecycleVerificationDispatchEvidence>[0],
        "prisma"
      >,
    ) => assertLifecycleVerificationDispatchEvidence({ ...facts, prisma }),
    verifyCompanionDispatchEvidence: (
      facts: Omit<
        Parameters<typeof assertReviewRunCompanionDispatchEvidence>[0],
        "prisma"
      >,
    ) => assertReviewRunCompanionDispatchEvidence({ ...facts, prisma }),
    verifyModelDispatchEvidence: (
      facts: Omit<
        Parameters<typeof assertReviewModelDispatchEvidence>[0],
        "prisma"
      >,
    ) => assertReviewModelDispatchEvidence({ ...facts, prisma }),
  } as const;
  const githubLiveLifecycle = new GitHubReviewPublicationLifecycleAdapter(
    {
      async resolve(scope) {
        const repository = await prisma.repositoryConnection.findFirst({
          where: {
            id: scope.repositoryConnectionId,
            workspaceId: scope.workspaceId,
            scmRepositoryIdentityId: scope.scmRepositoryIdentityId,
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
      },
    },
    new OctokitGitHubInstallationGraphqlClientFactory({
      appId: githubAppId,
      privateKey: githubAppPrivateKey,
    }),
    commandLedgers,
    trustedReviewCommandLedgerAuthorsFromEnv(input.env),
  );
  const gitlabLiveLifecycle = gitlabCurrentRevision
    ? new GitLabReviewPublicationLifecycleAdapter({
        resolveTarget: (scope) =>
          gitlabCurrentRevision.readLifecycleTarget(scope),
        async resolveCurrentHead(scope) {
          const result = await gitlabCurrentRevision.resolve(scope);
          return result.status === CurrentReviewRevisionStatus.Found
            ? result.revision.headSha
            : null;
        },
      })
    : undefined;
  const snapshotPublication = composeReviewActionV2SnapshotPublicationRoutes({
    runtime: schemaBoundRuntime,
    prisma: input.prisma,
    env: input.env,
    authorizations: runControl.authorizations,
    authorizationQueries: repositories.authorizations,
    releases: repositories.producerReleases,
    authorities: repositories.mutationAuthorities,
    safety: runControl.safetyResolver,
    executions: executionStore,
    capabilities,
    digest,
    liveLifecycle: {
      async resolve(scope) {
        const repository = await prisma.repositoryConnection.findFirst({
          where: {
            id: scope.repositoryConnectionId,
            workspaceId: scope.workspaceId,
            scmRepositoryIdentityId: scope.scmRepositoryIdentityId,
          },
          select: { provider: true },
        });
        if (repository?.provider === "gitlab")
          return gitlabLiveLifecycle
            ? gitlabLiveLifecycle.resolve(scope)
            : { status: LiveReviewPublicationLifecycleStatus.Unavailable };
        return githubLiveLifecycle.resolve(scope);
      },
    },
    contextPolicy: contextReplay,
    now: () => clock.now(),
  });
  const investigation = composeReviewActionV2InvestigationRoutes({
    enabled: investigationRecordingEnabled,
    runtime: schemaBoundRuntime,
    handlers: {
      authorizations: runControl.authorizations,
      authorizationQueries: repositories.authorizations,
      executionQueries: executionStore,
      producerReleases: repositories.producerReleases,
      investigations: composeReviewInvestigationUseCases({
        store: investigationStore,
        leases: investigationStore,
        authority: new ProductionInvestigationExecutionAuthority(
          executionStore,
          repositories.authorizations,
        ),
        evidence: new ProductionInvestigationTurnEvidence(
          contextAttestationStore,
          () => clock.now(),
        ),
        clock,
        terminalProjection: new ReviewEvidenceInvestigationTerminalProjection(
          digest,
        ),
        receiptReplay: new ContextAttestationInvestigationReceiptReplayAdapter(
          contextAttestationStore,
          { nowMs: () => clock.now().getTime() },
          new NodeSha256InvestigationDigest(),
          {
            async resolve(current) {
              const snapshot = await executionStore.findExecution(
                current.targetExecutionId,
              );
              const slot = snapshot?.execution.workSlots.find(
                (candidate) =>
                  candidate.workSlotId === current.targetWorkSlotId,
              );
              const authorization = snapshot
                ? await repositories.authorizations.findReviewRunAuthorizationById(
                    snapshot.execution.authorizationId,
                  )
                : null;
              if (
                !snapshot ||
                !slot ||
                !authorization ||
                !current.sourceSession ||
                slot.providerVoteIdentityHash !==
                  current.targetProviderVoteLaneId ||
                snapshot.execution.revision.reviewRevisionHash !==
                  current.targetRevision.reviewRevisionHash ||
                authorization.reviewRevisionHash !==
                  current.targetRevision.reviewRevisionHash ||
                authorization.producerReleaseId !== current.producerReleaseId
              ) {
                return null;
              }
              const [targetCheckoutTreeOid, release, policy] =
                await Promise.all([
                  contextAttestationHandlers.checkoutTrees.resolveCheckoutTreeOid(
                    authorization,
                  ),
                  contextAttestationHandlers.producerReleases.resolve({
                    producerReleaseId: current.producerReleaseId,
                  }),
                  reusePolicy.resolveReviewReusePolicy({
                    scope: {
                      workspaceId: authorization.workspaceId,
                      repositoryConnectionId:
                        authorization.repositoryConnectionId,
                      scmRepositoryIdentityId:
                        authorization.scmRepositoryIdentityId,
                      pullRequestNumber: authorization.pullRequestNumber,
                      authorizationScopeHash: await digest.digestUtf8(
                        canonicalJson({
                          workspaceId: authorization.workspaceId,
                          repositoryConnectionId:
                            authorization.repositoryConnectionId,
                          scmRepositoryIdentityId:
                            authorization.scmRepositoryIdentityId,
                          pullRequestNumber: authorization.pullRequestNumber,
                        }),
                      ),
                    },
                    revision: { ...current.targetRevision },
                    providerKind: executionEvidenceProvider(slot.providerKind),
                    taskKindSet: [executionEvidenceTask(slot.taskKind)],
                    trustDomain: evidenceTrustDomain(authorization.trustDomain),
                    producerReleaseId: current.producerReleaseId,
                  }),
                ]);
              if (
                !targetCheckoutTreeOid ||
                !release ||
                !policy ||
                !release.contextGatewayPolicyVersion ||
                !release.contextGatewayEntrypointDigest ||
                release.contextGatewayPolicyVersion !==
                  current.gatewayPolicyVersion ||
                policy.safetyDecision.contextGatewayReuseMode !==
                  ReviewReuseEffectMode.Enabled
              ) {
                return null;
              }
              const providerKind = executionEvidenceProvider(slot.providerKind);
              return Object.freeze({
                targetCheckoutTreeOid,
                replayBinaryHash: release.contextGatewayEntrypointDigest,
                replayPolicyVersion: release.contextGatewayPolicyVersion,
                reusePolicyVectorHash: await digest.digestUtf8(
                  canonicalizeReviewContextReusePolicyVector({
                    safetyDecision: policy.safetyDecision,
                    compatibility: policy.compatibility,
                    eligibilityPolicyVersion:
                      reviewReuseEligibilityPolicyVersion,
                    gatewayPolicyVersion: release.contextGatewayPolicyVersion,
                    gatewayBinaryHash: release.contextGatewayEntrypointDigest,
                    trustedCapabilityProfile: release.capabilityProfile,
                    producerReleaseId: current.producerReleaseId,
                    providerKind,
                    requestedModel: current.sourceAttestation.actualModel,
                    actualModel: current.sourceAttestation.actualModel,
                  }),
                ),
              });
            },
          },
        ),
        ...(investigationPrivateMaterial
          ? {
              privateMaterial: {
                store: investigationStore,
                cipher: investigationPrivateMaterial.cipher,
                ttlMs: investigationPrivateMaterial.ttlMs,
              },
            }
          : {}),
      }),
      investigationLeaseQueries: investigationStore,
      capabilities,
      investigationLeaseCapabilities,
      digest,
      now: () => clock.now(),
      rollout: investigationRolloutGuard,
      terminalShadowEvidence:
        investigationShadowEvidence.projectInvestigationShadowEvidence,
      terminalTelemetry: investigationTerminalTelemetry,
      crossRevisionReplayEnabled: investigationCapabilityEnabled(
        investigationRollout,
        InvestigationRolloutCapability.CrossRevisionReplay,
      ),
      nextInvestigationLeaseId: () => `investigation-lease-${randomUUID()}`,
      nextInvestigationAttemptId: () => `investigation-attempt-${randomUUID()}`,
      investigationLeaseTiming: {
        initialLeaseDurationMs: executionTiming.initialLeaseDurationMs,
        renewLeaseDurationMs: executionTiming.initialLeaseDurationMs,
        retentionDurationMs: productionTiming.retentionDurationMs,
      },
      replayPreparation: (target) =>
        createInvestigationReceiptReplayPreparationPort(
          target,
          contextAttestationHandlers,
        ),
    },
  });

  const hostedV4 = composeProductionHostedV4ReadRoutes({
    env: input.env,
    prisma,
    runControl,
    repositories,
    prerequisites,
    repositoryReleaseSelector,
    workflowInventory,
  });
  // Use the same local identity/selection rules before SCM and inside the
  // checkout-only protected confirmation; transaction readers never do HTTP.
  const readCheckoutTarget = async (
    reader: Pick<
      PrismaClient,
      "scmRepositoryIdentity" | "repositoryConnection"
    >,
    authorization: ReviewRunAuthorization,
  ): Promise<ReviewRunGatewayCheckoutTarget | null> => {
    const identity = await reader.scmRepositoryIdentity.findUnique({
      where: { scmRepositoryIdentityId: authorization.scmRepositoryIdentityId },
    });
    if (
      !identity ||
      identity.provider !== "github" ||
      identity.normalizedSourceBaseUrl !== "https://github.com" ||
      identity.currentWorkspaceId !== authorization.workspaceId ||
      identity.currentRepositoryConnectionId !==
        authorization.repositoryConnectionId ||
      !identity.boundAt ||
      identity.unboundAt
    )
      return null;
    // The older Action inventory mapper does not filter archived/selected
    // rows. Enforce the saved SCM identity and current installation here.
    const repository = await reader.repositoryConnection.findFirst({
      where: {
        id: authorization.repositoryConnectionId,
        workspaceId: authorization.workspaceId,
        scmRepositoryIdentityId: authorization.scmRepositoryIdentityId,
        provider: "github",
        sourceBaseUrl: "https://github.com",
        githubRepositoryId: BigInt(identity.externalRepositoryId),
        externalRepositoryId: identity.externalRepositoryId,
        selected: true,
        archived: false,
        installation: {
          is: { workspaceId: authorization.workspaceId, status: "active" },
        },
      },
      select: {
        fullName: true,
        githubRepositoryId: true,
        installation: { select: { githubInstallationId: true } },
      },
    });
    if (!repository?.githubRepositoryId || !repository.installation)
      return null;
    return {
      githubInstallationId:
        repository.installation.githubInstallationId.toString(),
      githubRepositoryId: repository.githubRepositoryId.toString(),
      repositoryFullName: repository.fullName,
    };
  };
  // One protected local confirmation for relay and SCM checkout. Keep the relay
  // callback's checks/order unchanged; no network operation enters this guard.
  const confirmAccountGatewayAuthority = async (
    token: string,
    authorization: ReviewRunAuthorization,
    checkoutTarget?: ReviewRunGatewayCheckoutTarget,
    gitlabTarget?: GitLabRuntimeConfigTarget,
  ): Promise<boolean> => {
    const verified = await prerequisites.tokens
      .verify({ token, now: clock.now() })
      .catch(() => undefined);
    if (!verified) return false;
    return prisma.$transaction(
      async (tx) => {
        await acquireCurrentScopeGuards(tx, [
          {
            scope: "repository",
            mode: "shared",
            workspaceId: authorization.workspaceId,
            repositoryId: authorization.repositoryConnectionId,
          },
        ]);
        const checkoutSnapshot =
          checkoutTarget || gitlabTarget
            ? parseReviewRunRuntimeSnapshot(
                authorization.runtimeSnapshotCanonicalJson,
              )
            : null;
        if (checkoutTarget) {
          const original =
            checkoutSnapshot?.snapshotVersion === 3
              ? checkoutSnapshot.gateway
              : null;
          if (!checkoutSnapshot || (original && !original.limits)) return false;
          // Checkout keeps connection-before-binding-before-authorization order;
          // all following local reads use this transaction, without HTTP.
          await tx.$queryRaw`SELECT "id" FROM "GitHubInstallation"
            WHERE "githubInstallationId" = ${BigInt(checkoutTarget.githubInstallationId)} FOR SHARE`;
          const lockedRepository = await tx.$queryRaw<
            readonly { id: string }[]
          >`
            SELECT id FROM public.rr_review_run_checkout_repository_lock(
              ${authorization.workspaceId}, ${authorization.repositoryConnectionId})`;
          if (lockedRepository.length !== 1) return false;
          if (original) {
            await tx.$queryRaw`SELECT "id" FROM "ProviderAccountConnection"
              WHERE "id" = ${original.connectionId} FOR SHARE`;
            await tx.$queryRaw`SELECT "id" FROM "WorkspaceAccountBinding"
              WHERE "id" = ${original.bindingId} AND "workspaceId" = ${authorization.workspaceId} FOR SHARE`;
          }
        }
        if (gitlabTarget) {
          if (!checkoutSnapshot || checkoutTarget) return false;
          const lockedRepository = await tx.$queryRaw<
            readonly { id: string }[]
          >`
            SELECT id FROM public.rr_review_run_checkout_repository_lock(
              ${authorization.workspaceId}, ${authorization.repositoryConnectionId})`;
          if (lockedRepository.length !== 1) return false;
          await runtimeSnapshots.lockGatewaySelection(
            tx,
            authorization.workspaceId,
            checkoutSnapshot,
          );
        }
        // Row SHARE also protects against termination/sweep writers; acquire
        // it only after scope guards, then reread on this connection.
        await tx.$queryRaw`SELECT "authorizationId" FROM "ReviewRunAuthorization"
        WHERE "authorizationId" = ${authorization.authorizationId} FOR SHARE`;
        // Existing safety query adapter/resolver, with reads bound to this
        // connection. No root queries or SCM/HTTP while guards are held.
        const safetyQueries = new PrismaReviewSafetyQueryRepository({
          reviewSafetyPolicy: tx.reviewSafetyPolicy,
          reviewSafetyPolicySelector: tx.reviewSafetyPolicySelector,
          reviewSafetyEmergencyControl: tx.reviewSafetyEmergencyControl,
        });
        const safety = new ResolveReviewSafetyPolicy({
          clock,
          digest,
          policyQueries: safetyQueries,
          emergencyQueries: safetyQueries,
        });
        const current = await tx.reviewRunAuthorization.findUnique({
          where: { authorizationId: authorization.authorizationId },
        });
        const authority = await tx.reviewMutationAuthority.findUnique({
          where: {
            scmRepositoryIdentityId_laneKind: {
              scmRepositoryIdentityId: authorization.scmRepositoryIdentityId,
              laneKind: ReviewMutationLaneKind.HostedReviewRouterApp,
            },
          },
        });
        const release = await tx.producerRelease.findUnique({
          where: { producerReleaseId: authorization.producerReleaseId },
        });
        const decision = await safety.resolveReviewSafetyPolicy({
          decisionKind: ReviewSafetyDecisionKind.RunAuthorization,
          target: safetyTarget(
            authorization,
            authorization.providerVoteLanes.map((lane) => ({
              providerKind: lane.providerKind,
              taskKind: ReviewTaskKind.CodeReview,
            })),
          ),
        });
        if (
          checkoutTarget &&
          (!checkoutSnapshot ||
            canonicalJson(await readCheckoutTarget(tx, authorization)) !==
              canonicalJson(checkoutTarget) ||
            !(await runtimeSnapshots.isLive(
              {
                snapshot: checkoutSnapshot,
                identity: authorization,
                now: clock.now(),
              },
              tx,
            )))
        )
          return false;
        if (
          gitlabTarget &&
          (!checkoutSnapshot ||
            canonicalJson(await readGitLabRuntimeTarget(tx, authorization)) !==
              canonicalJson(gitlabTarget) ||
            !(await runtimeSnapshots.isLive(
              {
                snapshot: checkoutSnapshot,
                identity: authorization,
                now: clock.now(),
              },
              tx,
            )))
        )
          return false;
        const times = await tx.$queryRaw<
          readonly { now: Date }[]
        >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
        const dbNow = times[0]?.now.getTime();
        if (dbNow === undefined) return false;
        const now = Math.max(dbNow, clock.now().getTime());
        return (
          current?.state === "active" &&
          verified.authorizationId === authorization.authorizationId &&
          current.version === authorization.version &&
          current.runtimeSnapshotCanonicalJson ===
            authorization.runtimeSnapshotCanonicalJson &&
          Object.entries(reviewRunGatewayOwnedIdentity(authorization)).every(
            ([key, value]) => Reflect.get(current, key) === value,
          ) &&
          now < verified.expiresAt.getTime() &&
          now < current.expiresAt.getTime() &&
          now < current.maxExpiresAt.getTime() &&
          authority?.mode === ReviewMutationMode.V2Active &&
          authority.epoch === authorization.mutationEpoch &&
          release?.state === ProducerReleaseState.Registered &&
          decision.effectAllowed
        );
      },
      { isolationLevel: "ReadCommitted" },
    );
  };
  const gatewayBindings = new PrismaReviewRunGatewayExecutionBinding(
    prisma,
    runtimeSnapshots,
  );
  const accountGatewayControlOrigin =
    input.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_CONTROL_ORIGIN;
  const modelDispatchAdmission = createReviewRunCompanionDispatchAdmission({
    prisma,
    verifyLease: (token, now) => capabilities.verifyLease(token, now),
    async lockSelection(transaction, authorization) {
      const snapshot = parseReviewRunRuntimeSnapshot(
        authorization.runtimeSnapshotCanonicalJson,
      );
      if (!snapshot) return false;
      const allocationId =
        snapshot.snapshotVersion === 4
          ? getPrimaryReviewRunReviewer(snapshot).transport.allocationId
          : undefined;
      if (snapshot.snapshotVersion === 4 || snapshot.gateway)
        await runtimeSnapshots.lockGatewaySelection(
          transaction,
          authorization.workspaceId,
          snapshot,
          allocationId,
        );
      const live = await runtimeSnapshots.isLive(
        { snapshot, identity: authorization, now: clock.now() },
        transaction,
      );
      return (
        live &&
        (allocationId === undefined ||
          (await runtimeSnapshots.isAllocationLive(
            {
              snapshot,
              allocationId,
              identity: authorization,
              now: clock.now(),
            },
            transaction,
          )))
      );
    },
  });
  const modelDispatch: ReviewModelDispatchApi = {
    authorizations: runControl.authorizations,
    admission: modelDispatchAdmission,
    canReadNativeRetryProof: async (dispatch) =>
      accountGatewayRelay?.canReadNativeRetryProof(dispatch) ?? false,
    reconcileNativeProof: createHostedModelDispatchProofReconciler({
      prisma,
      admission: modelDispatchAdmission,
    }),
    async checkAuthority(authorization) {
      const revision = await currentRevision.resolve(
        authorizationScope(authorization),
      );
      return (
        revision.status === CurrentReviewRevisionStatus.Found &&
        canonicalJson(revision.revision) ===
          canonicalJson(authorizationRevision(authorization))
      );
    },
  };
  const hostedModelRoute = input.hostedRelay?.enabled
    ? createReviewRunHostedModelRoute({
        prisma,
        api: modelDispatch,
        native: input.hostedRelay,
      })
    : undefined;
  const accountGatewayConsumerControl = accountGatewayRelayPolicy
    ? createConsumerControlClient({
        role: "consumer-control",
        origin:
          accountGatewayControlOrigin ??
          requiredEnv(input.env, "REVIEW_ROUTER_ACCOUNT_GATEWAY_ORIGIN"),
        token: requiredEnv(
          input.env,
          "REVIEW_ROUTER_ACCOUNT_GATEWAY_RUN_CONTROL_BEARER",
        ),
        timeoutMs: Math.min(10000, accountGatewayRelayPolicy.requestTimeoutMs),
        responseBytes: accountModelCatalogResponseBytes,
      })
    : undefined;
  const accountGatewayRelay = accountGatewayRelayPolicy
    ? createReviewRunGatewayRelay({
        policy: accountGatewayRelayPolicy,
        nativePolicySource: nativeGatewayPolicySource,
        resolveNvidiaRepository: (authorization) =>
          readCheckoutTarget(prisma, authorization),
        isSourceRunTerminal: createReviewRunGatewayTerminalRunReader({
          appId: githubAppId,
          privateKey: githubAppPrivateKey,
          resolveRepository: (authorization) =>
            readCheckoutTarget(prisma, authorization),
        }),
        readPreparationOperation: (operationId, options) =>
          accountGatewayConsumerControl!.operation(operationId, options),
        companionDispatches: modelDispatchAdmission,
        usage: createGatewayUsageRecorder(prisma, async (auth) => {
          const target = await resolveCheckoutRepository(auth);
          return target
            ? createProviderUsageActorResolver(prisma, {
                appId: githubAppId,
                privateKey: githubAppPrivateKey,
              })(auth, target)
            : null;
        }),
        runAccess: {
          ...(accountGatewayControlOrigin === undefined
            ? {}
            : { controlOrigin: accountGatewayControlOrigin }),
          origin: requiredEnv(
            input.env,
            "REVIEW_ROUTER_ACCOUNT_GATEWAY_ORIGIN",
          ),
          runControlBearer: requiredEnv(
            input.env,
            "REVIEW_ROUTER_ACCOUNT_GATEWAY_RUN_CONTROL_BEARER",
          ),
          timeoutMs: accountGatewayRelayPolicy.requestTimeoutMs,
        },
        authorizations: runControl.authorizations,
        queries: repositories.authorizations,
        checkAuthority: async (authorization, freshness) => {
          if (freshness === "local")
            return currentRevision.hasCurrentLocalScope(
              authorizationScope(authorization),
            );
          const revision = await currentRevision.resolve(
            authorizationScope(authorization),
          );
          // Only a check that could not complete is retryable; a stale or
          // revoked binding stays a final denial.
          if (
            revision.status === CurrentReviewRevisionStatus.Unavailable &&
            revision.transient
          )
            throw new ReviewRunAuthorityUnavailableError();
          return (
            revision.status === CurrentReviewRevisionStatus.Found &&
            canonicalJson(revision.revision) ===
              canonicalJson(authorizationRevision(authorization))
          );
        },
        confirmAuthority: confirmAccountGatewayAuthority,
        snapshots: runtimeSnapshots,
        bindings: gatewayBindings,
      })
    : undefined;
  const resolveCheckoutRepository = async (
    authorization: ReviewRunAuthorization,
  ) => {
    const target = await readCheckoutTarget(prisma, authorization);
    if (!target) return null;
    const revision = await currentRevision.resolve(
      authorizationScope(authorization),
    );
    if (
      revision.status !== CurrentReviewRevisionStatus.Found ||
      canonicalJson(revision.revision) !==
        canonicalJson(authorizationRevision(authorization))
    )
      return null;
    return target;
  };
  const issueReader = createContextIssueReader({
    appId: githubAppId,
    privateKey: githubAppPrivateKey,
    resolveRepository: resolveCheckoutRepository,
  });
  const authorizeRunAccess = async (
    token: string,
    request:
      | { readonly kind: "reviewer"; readonly reviewerId: string | undefined }
      | { readonly kind: "memory" },
  ): Promise<ReviewRunAuthorization | null> => {
    try {
      const resolved =
        await runControl.authorizations.resolveReviewRunAuthorizationToken({
          token,
        });
      if (resolved.status !== ReviewRunAuthorizationTokenResolutionStatus.Valid)
        return null;
      const authorization = resolved.authorization;
      if (
        authorization.state !== RunAuthorizationState.Active ||
        authorization.expiresAt <= clock.now() ||
        authorization.maxExpiresAt <= clock.now()
      )
        return null;
      const snapshot = parseReviewRunRuntimeSnapshot(
        authorization.runtimeSnapshotCanonicalJson,
      );
      if (!snapshot) return null;
      if (snapshot.snapshotVersion === 4) {
        // Tools always identify their captured reviewer. Memory is one shared run input,
        // so every captured allocation must pass the same existing binding guard.
        if (request.kind === "reviewer" && request.reviewerId === undefined)
          return null;
        const reviewers =
          request.kind === "memory"
            ? snapshot.reviewers
            : [getReviewRunReviewer(snapshot, request.reviewerId!)];
        const allocations = new Set(
          reviewers.map((reviewer) => reviewer.transport.allocationId),
        );
        for (const allocationId of allocations) {
          const selected = await gatewayBindings.read({
            authorizationId: authorization.authorizationId,
            allocationId,
            identity: reviewRunGatewayOwnedIdentity(authorization),
            runtimeSnapshotCanonicalJson:
              authorization.runtimeSnapshotCanonicalJson!,
          });
          if (selected.status !== "live") return null;
        }
      } else if (
        request.kind === "reviewer" &&
        request.reviewerId !== undefined
      )
        return null;
      // Memory is bound to the admitted immutable revision and rechecks local
      // repository/identity/installation authority. Canonical SCM freshness stays
      // with execution and paid dispatch; its remote reads cannot fit the memory
      // receipt preflight budget. Tools retain their full SCM check.
      const target =
        request.kind === "memory"
          ? await readCheckoutTarget(prisma, authorization)
          : await resolveCheckoutRepository(authorization);
      return target &&
        (await confirmAccountGatewayAuthority(token, authorization, target))
        ? authorization
        : null;
    } catch {
      return null;
    }
  };
  const contextTools: ContextToolsRunAccess = {
    authorize: (token, reviewerId) =>
      authorizeRunAccess(token, { kind: "reviewer", reviewerId }),
    deliver: (workspaceId, plan) =>
      deliverContextCredentials(workspaceId, plan, {
        store: new PrismaContextConnectionStore(prisma),
        crypto: {
          encrypt: () => {
            throw new Error("context_encrypt_not_allowed");
          },
          decrypt: (value) => decryptServerToken(value, input.env),
        },
      }),
    assertIssueAccess: (authorization) =>
      issueReader.assertAvailable(authorization),
    readIssue: (authorization, issueNumber) =>
      issueReader.read(authorization, issueNumber),
  };
  const memoryRunAccess = {
    authorize: (token: string) => authorizeRunAccess(token, { kind: "memory" }),
  };
  const checkoutDependencies = {
    lifecycleObservationAuthors: [
      ...trustedReviewCommandLedgerAuthorsFromEnv(input.env),
    ],
    authorizations: runControl.authorizations,
    confirmAuthority: confirmAccountGatewayAuthority,
    issuer: workflowInventory,
    maxInFlight: 4,
    timeoutMs: 30_000,
    resolveRepository: resolveCheckoutRepository,
  };
  const providerApiCheckout =
    createReviewRunProviderApiCheckout(checkoutDependencies);
  const modelRouteCheckout = createReviewRunModelRouteCheckout({
    ...checkoutDependencies,
    async confirmHostedRoute({ authorization, snapshot }) {
      if (!snapshot.hosted) return false;
      return confirmOriginalHostedReviewBindingForCompletion({
        reader: prisma,
        identity: authorization,
        configuration: parseReviewConfigurationStrict(
          JSON.parse(snapshot.configurationCanonicalJson),
        ),
        configurationVersion: snapshot.configurationVersion,
        now: clock.now(),
        original: snapshot.hosted,
      });
    },
  });
  const readSelectedModelSettings = accountGatewayRelayPolicy
    ? createReviewRunGatewayModelSettingsReader({
        accounts: new PrismaProviderAccountRepository(
          prisma,
          input.env.ACCOUNT_GATEWAY_OPERATOR_WORKSPACE_ID,
          readPersonalAccountSharingEnabled(input.env),
        ),
        control: accountGatewayConsumerControl!,
        profiles: accountGatewayRelayPolicy.profiles.map(
          (entry) => entry.profile,
        ),
        nativePolicySource: nativeGatewayPolicySource,
        ...(input.env.ACCOUNT_GATEWAY_OPERATOR_WORKSPACE_ID
          ? {
              operatorWorkspaceId:
                input.env.ACCOUNT_GATEWAY_OPERATOR_WORKSPACE_ID,
            }
          : {}),
      })
    : undefined;
  const accountGatewayCheckout = accountGatewayRelayPolicy
    ? createReviewRunGatewayCheckout({
        ...checkoutDependencies,
        ...(readSelectedModelSettings ? { readSelectedModelSettings } : {}),
        bindings: gatewayBindings,
        maxInFlight: Math.min(4, accountGatewayRelayPolicy.maxInFlight),
        timeoutMs: Math.min(30_000, accountGatewayRelayPolicy.requestTimeoutMs),
      })
    : undefined;
  const providerUsage = createProviderUsageApi({
    prisma,
    resolveRunClosedAt: createProviderUsageRunCompletion({
      appId: githubAppId,
      privateKey: githubAppPrivateKey,
    }),
    resolveActor: createProviderUsageActorResolver(prisma, {
      appId: githubAppId,
      privateKey: githubAppPrivateKey,
    }),
    authorizations: runControl.authorizations,
    resolveRepository: resolveCheckoutRepository,
    confirmAuthority: confirmAccountGatewayAuthority,
  });
  const providerUsageRecovery = createProviderUsageArtifactRecovery({
    prisma,
    api: providerUsage,
    reader: new ProviderUsageArtifactReader({
      appId: githubAppId,
      privateKey: githubAppPrivateKey,
    }),
  });
  const gitlabBindings = input.env[gitLabRuntimeReleaseBindingsEnv];
  const gitlabReviewAuthorization =
    input.gitlab &&
    accountGatewayRelay &&
    input.env.REVIEW_ROUTER_GITLAB_PROTECTED_REVIEW_ENABLED === "true" &&
    gitlabBindings
      ? (() => {
          const facts = {
            ...input.gitlab!.exchange,
            dispatches: input.gitlab!.dispatches,
            identities: repositories.repositoryIdentities,
            clock,
          };
          return new GitLabReviewRunAuthorization({
            facts,
            admission: new GitLabReviewSizeAdmission({
              ...facts,
              intents: requestedIntentStore,
              commands: requestedIntentStore,
              credentials: input.gitlab!.credentials,
              maxChangedLines: readHostedReviewMaxChangedLines(
                input.env.REVIEW_ROUTER_HOSTED_MAX_CHANGED_LINES,
              ),
            }),
            intents: requestedIntentStore,
            releases: new GitLabRuntimeReleaseResolver(
              gitlabBindings,
              prerequisites.releaseAttestations,
              runControlHandlers.trustedProducerReleaseMaterializer,
            ),
            authorizations: runControl.authorizations,
            providerVoteLanes,
            authorizationTtlMs: productionTiming.authorizationTtlMs,
            maxAuthorizationLifetimeMs: readMaxAuthorizationLifetimeMs(
              input.env,
            ),
          });
        })()
      : undefined;
  const gitlabGatewayRuntimeConfig =
    gitlabReviewAuthorization && accountGatewayRelayPolicy
      ? createGitLabReviewRunGatewayRuntimeConfig({
          authorizations: runControl.authorizations,
          bindings: gatewayBindings,
          ...(readSelectedModelSettings ? { readSelectedModelSettings } : {}),
          maxInFlight: Math.min(4, accountGatewayRelayPolicy.maxInFlight),
          timeoutMs: Math.min(
            30_000,
            accountGatewayRelayPolicy.requestTimeoutMs,
          ),
          async resolveRepository(authorization) {
            const target = await readGitLabRuntimeTarget(prisma, authorization);
            if (!target) return null;
            const revision = await currentRevision.resolve(
              authorizationScope(authorization),
            );
            if (
              revision.status !== CurrentReviewRevisionStatus.Found ||
              canonicalJson(revision.revision) !==
                canonicalJson(authorizationRevision(authorization))
            )
              return null;
            return target;
          },
          confirmAuthority: (token, authorization, target) =>
            confirmAccountGatewayAuthority(
              token,
              authorization,
              undefined,
              target,
            ),
        })
      : undefined;
  const gitlabReviewMetadata =
    gitlabReviewAuthorization &&
    gitlabCurrentRevision &&
    accountGatewayRelayPolicy
      ? createGitLabReviewMetadataAccess({
          authorizations: runControl.authorizations,
          readTarget: (authorization) =>
            readGitLabRuntimeTarget(prisma, authorization),
          confirmAuthority: (token, authorization, target) =>
            confirmAccountGatewayAuthority(
              token,
              authorization,
              undefined,
              target,
            ),
          readMetadata: (scope) =>
            gitlabCurrentRevision.readReviewMetadata(scope),
          maxInFlight: Math.min(4, accountGatewayRelayPolicy.maxInFlight),
          timeoutMs: Math.min(
            30_000,
            accountGatewayRelayPolicy.requestTimeoutMs,
          ),
        })
      : undefined;
  const gitlabReviewLifecycle =
    gitlabReviewAuthorization &&
    gitlabLiveLifecycle &&
    accountGatewayRelayPolicy
      ? createGitLabReviewLifecycleAccess({
          authorizations: runControl.authorizations,
          readTarget: (authorization) =>
            readGitLabRuntimeTarget(prisma, authorization),
          confirmAuthority: (token, authorization, target) =>
            confirmAccountGatewayAuthority(
              token,
              authorization,
              undefined,
              target,
            ),
          readInventory: (scope) => gitlabLiveLifecycle.resolveForReview(scope),
          maxInFlight: Math.min(4, accountGatewayRelayPolicy.maxInFlight),
          timeoutMs: Math.min(
            30_000,
            accountGatewayRelayPolicy.requestTimeoutMs,
          ),
        })
      : undefined;
  return Object.freeze({
    ...(gitlabReviewAuthorization ? { gitlabReviewAuthorization } : {}),
    ...(gitlabGatewayRuntimeConfig ? { gitlabGatewayRuntimeConfig } : {}),
    ...(gitlabReviewMetadata ? { gitlabReviewMetadata } : {}),
    ...(gitlabReviewLifecycle ? { gitlabReviewLifecycle } : {}),
    providerUsage,
    providerUsageNative: createProviderUsageGatewayReconciliation(
      prisma,
      input.env,
    ),
    providerUsageRecovery,
    providerUsageActionSession: createProviderUsageActionSessionIssuer({
      prisma,
      api: providerUsage,
      appId: githubAppId,
      privateKey: githubAppPrivateKey,
    }),
    providerUsageBootstrap: createProviderUsageBootstrapIssuer({
      prisma,
      api: providerUsage,
      appId: githubAppId,
      privateKey: githubAppPrivateKey,
    }),
    providerApiCheckout,
    modelRouteCheckout,
    modelDispatch,
    ...(hostedModelRoute ? { hostedModelRoute } : {}),
    reviewSkills: createReviewRunSkillsReader(runControl.authorizations),
    contextTools,
    memoryRunAccess,
    ...(accountGatewayRelay ? { accountGatewayRelay } : {}),
    ...(accountGatewayCheckout ? { accountGatewayCheckout } : {}),
    hostedV4,
    hostedV4Relay: hostedV4.bridge
      ? composeHostedV4RelayAuthority({ prisma, bridge: hostedV4.bridge })
      : { enabled: false as const },
    runControl: composeReviewActionV2RunControlRoutes({
      enabled: true,
      runtime: schemaBoundRuntime,
      handlers: runControlHandlers,
    }),
    execution: composeReviewActionV2ExecutionRoutes({
      enabled: true,
      runtime: schemaBoundRuntime,
      handlers: {
        ...common,
        readServerTime: input.runtime.readServerTime,
        executions,
        evidence,
        observations: observationStore,
        leaseSafety: safety,
        contextReplay,
        finalizationFacts: new ProductionFinalizationFactsAdapter({
          safety: runControl.safetyResolver,
          releases: repositories.producerReleases,
          digest,
          gatewayBindings,
          investigationRollout:
            new ProductionReviewInvestigationFinalizationRolloutGuard({
              observations: observationStore,
              investigations: investigationStore,
              rollout: investigationRolloutGuard,
            }),
        }),
      },
    }),
    investigation,
    contextAttestation,
    evidence: composeReviewActionV2EvidenceRoutes({
      enabled: true,
      runtime: schemaBoundRuntime,
      handlers: {
        ...common,
        evidence,
        observations: observationStore,
        contextReplay,
      },
    }),
    snapshot: snapshotPublication.snapshot,
    publication: snapshotPublication.publication,
  });
}

export const hostedV4ReadEnabledEnv = "REVIEW_ROUTER_HOSTED_V4_READ_ENABLED";
export const hostedV4ReadSigningKeyEnv =
  "REVIEW_ROUTER_HOSTED_V4_READ_SIGNING_KEY";

function composeProductionHostedV4ReadRoutes(input: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly prisma: PrismaClient;
  readonly runControl: ReturnType<typeof composeReviewRunControl>;
  readonly repositories: ReturnType<
    typeof createPrismaReviewRunControlRepositories
  >;
  readonly prerequisites: ReturnType<
    typeof composeProductionReviewRunAuthorizationPrerequisites
  >;
  readonly repositoryReleaseSelector: ReturnType<
    typeof createRepositoryReleaseSelector
  >;
  readonly workflowInventory: OctokitCodexRotatingGitHubSecretGateway;
}): HostedV4ReadRoutesDependencies {
  if (input.env[hostedV4ReadEnabledEnv] !== "1") return { enabled: false };
  const encodedKey = input.env[hostedV4ReadSigningKeyEnv] ?? "";
  const signingKey = Buffer.from(encodedKey, "base64url");
  if (
    signingKey.length < 32 ||
    signingKey.length > 64 ||
    signingKey.toString("base64url") !== encodedKey
  ) {
    throw new Error("hosted_v4_read_signing_key_invalid");
  }
  const scm = new HostedV4ScmReadGateway(input.workflowInventory);
  const sources = createHostedV4AuthoritySources({
    prisma: input.prisma,
    authorizations: input.runControl.authorizations,
    authorizationQueries: input.repositories.authorizations,
    releases: input.repositories.producerReleases,
    scm,
    currentProducerReleaseId: async (authorization, actionCommitSha) => {
      const storedAuthorization =
        await input.repositories.authorizations.findReviewRunAuthorizationById(
          authorization.authorizationId,
        );
      if (!storedAuthorization) return null;
      const attested = await attestCompiledReviewActionV2ProducerContract(
        input.prerequisites.releaseAttestations,
        actionCommitSha,
        storedAuthorization.schemaDigest,
      );
      if (
        attested.status !== ProducerReleaseAttestationStatus.Attested ||
        attested.release.state !== ProducerReleaseState.Registered
      )
        return null;
      const selected = await input.repositoryReleaseSelector.select({
        workspaceId: authorization.workspaceId,
        repositoryConnectionId: authorization.repositoryConnectionId,
        scmRepositoryIdentityId: authorization.scmRepositoryIdentityId,
        actionCommitSha,
        baseRelease: attested.release,
      });
      return selected.state === ProducerReleaseState.Registered &&
        selected.actionCommitSha === actionCommitSha &&
        selected.schemaDigest === storedAuthorization.schemaDigest
        ? selected.producerReleaseId
        : null;
    },
  });
  return {
    enabled: true,
    bridge: new HostedV4AuthorityBridge(sources, signingKey, () => new Date()),
    scm,
  };
}

function requiredGithubRepositoryId(repository: {
  readonly githubRepositoryId: bigint | null;
}): string {
  if (repository.githubRepositoryId === null) {
    throw new Error("review_lifecycle_github_repository_id_missing");
  }
  return repository.githubRepositoryId.toString();
}

export class ProductionReviewInvestigationAuthorizationCapability implements ReviewInvestigationAuthorizationCapabilityPort {
  constructor(
    private readonly rollout: Pick<
      ReviewInvestigationRolloutCapabilityResolutionPort,
      "resolveAllowedCapabilitiesForTargets"
    >,
    private readonly diagnostics: ReviewInvestigationOperationsDiagnosticPort = {
      record: () => undefined,
    },
  ) {}

  async resolve(
    input: Parameters<
      ReviewInvestigationAuthorizationCapabilityPort["resolve"]
    >[0],
  ) {
    if (
      input.protocolContract.schemaDigest !== input.producerRelease.schemaDigest
    )
      return null;
    const extension = reviewActionV2ContractSlot(
      input.producerRelease.schemaDigest,
      input.protocolContract.canonicalizerDigest,
    )?.reviewInvestigationExtensionV1;
    if (!extension) return null;
    const profile = input.producerRelease.reviewInvestigationProfile;
    if (
      profile === null ||
      profile.capability !== reviewInvestigationCapabilityV1
    ) {
      this.recordDiagnostic(
        ReviewInvestigationOperationsDiagnosticCode.AuthorizationReleaseProfileMissing,
      );
      return null;
    }
    const providerCapabilities: {
      providerKind: "codex" | "claude_code";
      capabilities: readonly InvestigationRolloutCapability[];
    }[] = [];
    const providerKinds = [
      ...new Set(
        input.target.providerVoteLanes.map((lane) => lane.providerKind),
      ),
    ].sort();
    const providers = providerKinds
      .map(investigationAuthorizationProvider)
      .filter((provider) => provider !== null);
    if (providers.length === 0) {
      this.recordDiagnostic(
        ReviewInvestigationOperationsDiagnosticCode.AuthorizationProviderUnsupported,
      );
      return null;
    }
    const targets = providers.map((provider) => ({
      workspaceId: input.target.workspaceId,
      repositoryConnectionId: input.target.repositoryConnectionId,
      scmRepositoryIdentityId: input.target.scmRepositoryIdentityId,
      provider: provider.rollout,
      trustDomain: input.target.trustDomain,
      producerReleaseId: input.target.producerReleaseId,
    }));
    let resolvedCapabilities: readonly (readonly InvestigationRolloutCapability[])[];
    try {
      resolvedCapabilities =
        await this.rollout.resolveAllowedCapabilitiesForTargets({ targets });
    } catch {
      this.recordDiagnostic(
        ReviewInvestigationOperationsDiagnosticCode.AuthorizationRolloutUnavailable,
      );
      return null;
    }
    for (const [index, provider] of providers.entries()) {
      const capabilities = resolvedCapabilities[index];
      if (
        capabilities === undefined ||
        !capabilities.includes(InvestigationRolloutCapability.Recording)
      ) {
        continue;
      }
      providerCapabilities.push(
        Object.freeze({
          providerKind: provider.authorization,
          capabilities: Object.freeze([...capabilities]),
        }),
      );
    }
    if (providerCapabilities.length === 0) {
      this.recordDiagnostic(
        ReviewInvestigationOperationsDiagnosticCode.AuthorizationRecordingNotGranted,
      );
      return null;
    }
    return Object.freeze({
      authorizationDescriptorVersion: 3,
      capability: reviewInvestigationCapabilityV1,
      coverageProfileHash: profile.coverageProfileHash,
      extensionCanonicalizerDigest: extension.canonicalizerDigest,
      extensionId: extension.extensionId,
      extensionSchemaDigest: extension.schemaDigest,
      policyHash: profile.policyHash,
      providerCapabilities: Object.freeze(providerCapabilities),
    });
  }

  private recordDiagnostic(
    code: ReviewInvestigationOperationsDiagnosticCode,
  ): void {
    try {
      void Promise.resolve(this.diagnostics.record(code)).catch(
        () => undefined,
      );
    } catch {
      // Diagnostics must not change the fail-closed authorization result.
    }
  }
}

class RolloutReviewInvestigationTerminalTelemetrySource implements ReviewInvestigationTerminalTelemetrySourcePort {
  constructor(private readonly rollout: ReviewInvestigationRolloutGuard) {}

  async resolveSource(
    investigation: Parameters<
      ReviewInvestigationTerminalTelemetrySourcePort["resolveSource"]
    >[0],
  ): Promise<InvestigationTelemetrySource> {
    const provider = terminalTelemetryRolloutProvider(
      investigation.certificate?.terminalProviderKind ?? null,
    );
    if (provider === null) return InvestigationTelemetrySource.Shadow;
    try {
      await this.rollout.assertAllowed({
        capability: InvestigationRolloutCapability.ProductionEffects,
        target: {
          workspaceId: investigation.scope.workspaceId,
          repositoryConnectionId: investigation.scope.repositoryConnectionId,
          scmRepositoryIdentityId: investigation.scope.scmRepositoryIdentityId,
          provider,
          trustDomain: investigation.scope.trustDomain,
          producerReleaseId: investigation.contract.producerReleaseId,
        },
      });
      return InvestigationTelemetrySource.Allowlisted;
    } catch {
      return InvestigationTelemetrySource.Shadow;
    }
  }
}

function terminalTelemetryRolloutProvider(
  provider: InvestigationTurnProviderKind | null,
): InvestigationRolloutProvider | null {
  switch (provider) {
    case InvestigationTurnProviderKind.Codex:
      return InvestigationRolloutProvider.Codex;
    case InvestigationTurnProviderKind.ClaudeCode:
      return InvestigationRolloutProvider.Claude;
    case null:
      return null;
  }
}

function investigationAuthorizationProvider(
  provider: ReviewProviderKind,
): Readonly<{
  rollout: InvestigationRolloutProvider;
  authorization: "codex" | "claude_code";
}> | null {
  switch (provider) {
    case ReviewProviderKind.Codex:
      return {
        rollout: InvestigationRolloutProvider.Codex,
        authorization: "codex",
      };
    case ReviewProviderKind.ClaudeCode:
      return {
        rollout: InvestigationRolloutProvider.Claude,
        authorization: "claude_code",
      };
    // These engines have no RR investigation descriptor or authorization.
    case ReviewProviderKind.OpenRouter:
    case ReviewProviderKind.Ocr:
      return null;
  }
}

export function readInvestigationRolloutPolicy(
  env: Readonly<Record<string, string | undefined>>,
): InvestigationRolloutPolicy {
  return readEnvironmentInvestigationRolloutPolicy(env);
}

function investigationCapabilityEnabled(
  policy: InvestigationRolloutPolicy,
  capability: InvestigationRolloutCapability,
): boolean {
  return (
    !policy.emergencyDisabled && policy.enabledCapabilities.has(capability)
  );
}

class ProductionReviewActionV2Digest {
  async digestUtf8(value: string): Promise<string> {
    return createHash("sha256").update(value, "utf8").digest("hex");
  }

  async digest(value: Uint8Array): Promise<string> {
    return createHash("sha256").update(value).digest("hex");
  }
}

class ProductionReviewActionV2CheckoutTreeResolver {
  private readonly app: App;

  constructor(
    private readonly dependencies: Readonly<{
      prisma: PrismaClient;
      githubAppId: string;
      githubAppPrivateKey: string;
    }>,
  ) {
    this.app = new App({
      appId: dependencies.githubAppId,
      privateKey: dependencies.githubAppPrivateKey,
    });
  }

  async resolveCheckoutTreeOid(
    authorization: ReviewRunAuthorization,
  ): Promise<string | null> {
    const repository =
      await this.dependencies.prisma.repositoryConnection.findFirst({
        where: {
          id: authorization.repositoryConnectionId,
          workspaceId: authorization.workspaceId,
          scmRepositoryIdentityId: authorization.scmRepositoryIdentityId,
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
    const octokit = await this.app.getInstallationOctokit(
      Number(repository.installation.githubInstallationId),
    );
    try {
      const response = await octokit.request(
        "GET /repos/{owner}/{repo}/git/commits/{commit_sha}",
        {
          owner: repository.owner,
          repo: repository.name,
          commit_sha: authorization.headSha,
        },
      );
      const data = response.data as {
        readonly sha?: unknown;
        readonly tree?: { readonly sha?: unknown };
      };
      return data.sha === authorization.headSha &&
        typeof data.tree?.sha === "string" &&
        /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(data.tree.sha)
        ? data.tree.sha
        : null;
    } catch {
      return null;
    }
  }
}

class ProductionReviewExecutionAuthorizationFactsAdapter implements ReviewExecutionAuthorizationFactsPort {
  constructor(
    private readonly authorizations: ReviewRunAuthorizationQueryPort,
    private readonly protocolLimits: ReviewProtocolLimitsProfileQueryPort,
    private readonly clock: SystemClock,
  ) {}

  async find(authorizationId: string) {
    const authorization =
      await this.authorizations.findReviewRunAuthorizationById(authorizationId);
    if (!authorization) return null;
    const limits = await this.protocolLimits.findProtocolLimitsProfileById(
      authorization.protocolLimitsProfileId,
    );
    if (!limits) return null;
    return {
      authorizationId: authorization.authorizationId,
      scope: authorizationScope(authorization),
      revision: authorizationRevision(authorization),
      producerReleaseId: authorization.producerReleaseId,
      mutationEpoch: authorization.mutationEpoch,
      admissionSafetyDecisionHash:
        authorization.authorizationSafetyDecisionHash,
      limits: executionLimits(limits),
      expiresAt: new Date(authorization.expiresAt),
      active:
        authorization.state === RunAuthorizationState.Active &&
        authorization.expiresAt > this.clock.now(),
    };
  }
}

class ProductionCurrentReviewRevisionAdapter implements CurrentReviewRevisionPort {
  constructor(
    private readonly dependencies: Readonly<{
      prisma: PrismaClient;
      identities: ScmRepositoryIdentityQueryPort;
      actionRepositories: PrismaActionControlPlaneRepository;
      revisionResolver: CanonicalReviewRevisionResolverPort;
      gitlab?: GitLabCurrentReviewRevision;
    }>,
  ) {}

  private async resolveLocalScope(scope: ReviewExecutionScope) {
    const identity =
      await this.dependencies.identities.findScmRepositoryIdentityById(
        scope.scmRepositoryIdentityId,
      );
    if (
      !identity ||
      identity.provider !== ScmProvider.GitHub ||
      identity.currentWorkspaceId !== scope.workspaceId ||
      identity.currentRepositoryConnectionId !== scope.repositoryConnectionId
    ) {
      return null;
    }
    const repository =
      await this.dependencies.actionRepositories.findSelectedRepositoryByGithubId(
        identity.externalRepositoryId,
      );
    if (
      !repository ||
      repository.repositoryId !== scope.repositoryConnectionId
    ) {
      return null;
    }
    const source =
      await this.dependencies.prisma.reviewRunAuthorization.findFirst({
        where: {
          workspaceId: scope.workspaceId,
          repositoryConnectionId: scope.repositoryConnectionId,
          scmRepositoryIdentityId: scope.scmRepositoryIdentityId,
          pullRequestNumber: scope.pullRequestNumber,
        },
        orderBy: [{ createdAt: "desc" }, { authorizationId: "asc" }],
        select: { sourceRunId: true },
      });
    if (!source) {
      return null;
    }
    return repository;
  }

  async hasCurrentLocalScope(scope: ReviewExecutionScope): Promise<boolean> {
    const identity =
      await this.dependencies.identities.findScmRepositoryIdentityById(
        scope.scmRepositoryIdentityId,
      );
    if (identity?.provider === ScmProvider.GitLab)
      return (
        (await this.dependencies.gitlab?.hasCurrentLocalScope(scope)) ?? false
      );
    return (await this.resolveLocalScope(scope)) !== null;
  }

  async resolve(
    scope: ReviewExecutionScope,
  ): ReturnType<CurrentReviewRevisionPort["resolve"]> {
    const identity =
      await this.dependencies.identities.findScmRepositoryIdentityById(
        scope.scmRepositoryIdentityId,
      );
    if (identity?.provider === ScmProvider.GitLab)
      return (
        (await this.dependencies.gitlab?.resolve(scope)) ??
        ({ status: CurrentReviewRevisionStatus.Unavailable } as const)
      );
    const repository = await this.resolveLocalScope(scope);
    if (!repository)
      return { status: CurrentReviewRevisionStatus.Unavailable } as const;
    const repositoryName = splitRepositoryName(repository.fullName);
    const resolved = await this.dependencies.revisionResolver.resolve({
      workspaceId: scope.workspaceId,
      repositoryConnectionId: scope.repositoryConnectionId,
      scmRepositoryIdentityId: scope.scmRepositoryIdentityId,
      githubInstallationId: repository.githubInstallationId,
      owner: repositoryName.owner,
      repo: repositoryName.repo,
      sourceRunId: null,
      pullRequestNumberHint: scope.pullRequestNumber,
    });
    if (resolved.status !== CanonicalReviewRevisionResolutionStatus.Resolved) {
      return { status: CurrentReviewRevisionStatus.Unavailable } as const;
    }
    return {
      status: CurrentReviewRevisionStatus.Found,
      revision: {
        baseSha: resolved.baseSha,
        mergeBaseSha: resolved.mergeBaseSha,
        headSha: resolved.headSha,
        reviewRevisionHash: resolved.reviewRevisionHash,
      },
    } as const;
  }
}

class ProductionReviewActionV2SafetyAdapter
  implements
    ReviewActionV2LeaseSafetyPort,
    CurrentEvidenceWriteSafetyDecisionPort
{
  constructor(private readonly safety: ReviewSafetyDecisionResolverPort) {}

  async resolve(input: {
    readonly authorization: ReviewRunAuthorization;
    readonly execution: ReviewExecution;
    readonly workSlotId: string;
  }) {
    const slot = input.execution.workSlots.find(
      (candidate) => candidate.workSlotId === input.workSlotId,
    );
    if (!slot) return { allowed: false, decisionHash: zeroHash };
    const decision = await this.safety.resolveReviewSafetyPolicy({
      decisionKind: ReviewSafetyDecisionKind.InvocationLeaseAdmission,
      target: safetyTarget(input.authorization, [
        executionProviderTask(slot.providerKind, slot.taskKind),
      ]),
    });
    return {
      allowed: decision.effectAllowed,
      decisionHash: decision.safetyDecisionHash,
    };
  }

  async resolveEvidenceWriteDecision(
    input: Parameters<
      CurrentEvidenceWriteSafetyDecisionPort["resolveEvidenceWriteDecision"]
    >[0],
  ) {
    const decision = await this.safety.resolveReviewSafetyPolicy({
      decisionKind: ReviewSafetyDecisionKind.ObservationAcceptance,
      target: {
        workspaceId: input.scope.workspaceId,
        repositoryConnectionId: input.scope.repositoryConnectionId,
        scmRepositoryIdentityId: input.scope.scmRepositoryIdentityId,
        providerTasks: input.taskKindSet.map((taskKind) => ({
          providerKind: evidenceProvider(input.providerKind),
          taskKind: evidenceTask(taskKind),
        })),
      },
    });
    return {
      effectAllowed: decision.effectAllowed,
      safetyDecisionHash: decision.safetyDecisionHash,
    };
  }
}

class ProductionReviewReusePolicyAdapter implements CurrentReviewReusePolicyPort {
  constructor(
    private readonly dependencies: Readonly<{
      safety: ReviewSafetyDecisionResolverPort;
      releases: ProducerReleaseQueryPort;
      digest: ProductionReviewActionV2Digest;
    }>,
  ) {}

  async resolveReviewReusePolicy(
    input: Parameters<
      CurrentReviewReusePolicyPort["resolveReviewReusePolicy"]
    >[0],
  ) {
    const release = await this.dependencies.releases.findProducerReleaseById(
      input.producerReleaseId,
    );
    if (!release || release.state !== ProducerReleaseState.Registered) {
      return null;
    }
    const providerTasks = input.taskKindSet.map((taskKind) => ({
      providerKind: evidenceProvider(input.providerKind),
      taskKind: evidenceTask(taskKind),
    }));
    const target = {
      workspaceId: input.scope.workspaceId,
      repositoryConnectionId: input.scope.repositoryConnectionId,
      scmRepositoryIdentityId: input.scope.scmRepositoryIdentityId,
      providerTasks,
    };
    const [exact, prompt, context] = await Promise.all([
      this.dependencies.safety.resolveReviewSafetyPolicy({
        decisionKind: ReviewSafetyDecisionKind.ExactRevisionCrossExecutionReuse,
        target,
      }),
      this.dependencies.safety.resolveReviewSafetyPolicy({
        decisionKind: ReviewSafetyDecisionKind.PromptOnlyCrossRevisionReuse,
        target,
      }),
      this.dependencies.safety.resolveReviewSafetyPolicy({
        decisionKind: ReviewSafetyDecisionKind.ContextGatewayCrossRevisionReuse,
        target,
      }),
    ]);
    return Object.freeze({
      safetyDecision: {
        evidenceReuseMode: reuseEffectMode(exact),
        promptOnlyReuseMode: reuseEffectMode(prompt),
        contextGatewayReuseMode: reuseEffectMode(context),
        safetyDecisionHash: await this.dependencies.digest.digestUtf8(
          canonicalJson({
            exact: exact.safetyDecisionHash,
            prompt: prompt.safetyDecisionHash,
            context: context.safetyDecisionHash,
          }),
        ),
      },
      compatibility: {
        registeredProducerReleaseIds: [release.producerReleaseId],
        trustedCapabilityProfiles: [release.capabilityProfile],
        compatibleProviderRuntimeVersions: [release.runtimeCommitSha],
        actualModelMode: ActualModelCompatibilityMode.Exact,
        compatibleActualModels: [],
      },
    });
  }
}

class ProductionReviewExecutionAttemptFactsAdapter implements ReviewExecutionAttemptFactsPort {
  constructor(
    private readonly dependencies: Readonly<{
      executions: PrismaReviewExecutionStore;
      authorizations: ReviewRunAuthorizationQueryPort;
      releases: ProducerReleaseQueryPort;
      digest: ProductionReviewActionV2Digest;
      clock: SystemClock;
    }>,
  ) {}

  async findAttemptFacts(input: {
    readonly attemptId: string;
    readonly leaseCapabilityId: string;
  }) {
    const lease =
      await this.dependencies.executions.findProviderExecutionLeaseByAttemptId(
        input.attemptId,
      );
    if (!lease) return null;
    const snapshot = await this.dependencies.executions.findExecution(
      lease.executionId,
    );
    const authorization =
      await this.dependencies.authorizations.findReviewRunAuthorizationById(
        lease.authorizationId,
      );
    const release = await this.dependencies.releases.findProducerReleaseById(
      lease.producerReleaseId,
    );
    if (!snapshot || !authorization || !release) return null;
    if (
      lease.preparedManifestCanonicalJson === null ||
      lease.preparedManifestKey === null ||
      lease.attemptId !== input.attemptId ||
      lease.leaseCapabilityId !== input.leaseCapabilityId ||
      lease.purpose !== ReviewInvocationLeasePurpose.ProviderExecution
    ) {
      throw new Error("review_attempt_persisted_identity_incomplete");
    }
    const manifest = parsePersistedManifest(
      lease.preparedManifestCanonicalJson,
    );
    const identity = await buildProviderInvocationIdentity(
      this.dependencies.digest,
      {
        manifest,
        providerVoteIdentityHash: lease.providerVoteIdentityHash,
      },
    );
    if (
      identity.manifestKey !== lease.preparedManifestKey ||
      identity.providerInvocationKey !== lease.providerInvocationKey
    ) {
      throw new Error("review_attempt_persisted_manifest_identity_corrupted");
    }
    const execution = snapshot.execution;
    const slot = execution.workSlots.find(
      (candidate) => candidate.workSlotId === lease.workSlotId,
    );
    if (
      !slot ||
      lease.executionGeneration !== execution.generation ||
      lease.authorizationId !== execution.authorizationId ||
      lease.producerReleaseId !== execution.producerReleaseId ||
      lease.reviewRevisionHash !== execution.revision.reviewRevisionHash ||
      lease.providerVoteIdentityHash !== slot.providerVoteIdentityHash ||
      manifest.scopeHash !==
        (await authorizationEvidenceScopeHash(
          authorization,
          this.dependencies.digest,
        )) ||
      manifest.providerKind !== executionEvidenceProvider(slot.providerKind) ||
      !manifest.taskKindSet.includes(executionEvidenceTask(slot.taskKind)) ||
      manifest.producerReleaseId !== authorization.producerReleaseId ||
      manifest.selectedProtocolVersion !==
        authorization.selectedProtocolVersion ||
      !sameExecutionAuthority(execution, authorization) ||
      authorization.reviewRevisionHash !== lease.reviewRevisionHash ||
      !authorization.providerVoteLanes.some(
        (lane) =>
          lane.providerKind ===
            executionProviderTask(slot.providerKind, slot.taskKind)
              .providerKind &&
          lane.providerVoteIdentityHash === lease.providerVoteIdentityHash,
      )
    ) {
      throw new Error("review_attempt_persisted_authority_mismatch");
    }
    const reportState = attemptReportState({
      authorization,
      releaseState: release.state,
      executionState: execution.state,
      resultReportUntil: lease.resultReportUntil,
      now: this.dependencies.clock.now(),
    });
    return Object.freeze({
      attemptId: input.attemptId,
      scope: {
        ...authorizationScope(authorization),
        authorizationScopeHash: manifest.scopeHash,
      },
      revision: authorizationRevision(authorization),
      planHash: execution.planHash,
      sourceExecutionId: execution.executionId,
      sourceWorkSlotId: slot.workSlotId,
      sourceAuthorizationId: authorization.authorizationId,
      sourceRunId: authorization.sourceRunId,
      sourceRunAttempt: authorization.sourceRunAttempt,
      manifest,
      manifestKey: identity.manifestKey,
      providerInvocationKey: identity.providerInvocationKey,
      providerVoteIdentityHash: lease.providerVoteIdentityHash,
      providerKind: manifest.providerKind,
      taskKindSet: manifest.taskKindSet,
      requestedModel: manifest.requestedModel,
      providerRuntimeVersion: release.runtimeCommitSha,
      producerReleaseId: release.producerReleaseId,
      selectedProtocolVersion: manifest.selectedProtocolVersion,
      trustedCapabilityProfile: release.capabilityProfile,
      executionProfile: manifest.executionProfile,
      trustDomain: evidenceTrustDomain(authorization.trustDomain),
      sourceLeaseId: lease.leaseId,
      leaseCapabilityId: lease.leaseCapabilityId,
      ownerIdHash: lease.ownerIdHash,
      sourceFencingToken: lease.fencingToken.toString(10),
      resultReportUntilMs: lease.resultReportUntil.getTime(),
      reportState,
    });
  }
}

class ProductionFinalizationFactsAdapter implements ReviewActionV2FinalizationFactsPort {
  constructor(
    private readonly dependencies: Readonly<{
      safety: ReviewSafetyDecisionResolverPort;
      releases: ProducerReleaseQueryPort;
      digest: ProductionReviewActionV2Digest;
      investigationRollout: ReviewInvestigationFinalizationRolloutGuardPort;
      gatewayBindings: Pick<
        PrismaReviewRunGatewayExecutionBinding,
        "providerQuotaExhaustedAllocations"
      >;
    }>,
  ) {}

  async resolve(
    input: Parameters<ReviewActionV2FinalizationFactsPort["resolve"]>[0],
  ) {
    if (
      canonicalJson(input.projectionEnvelope as never) !==
      input.projectionCanonicalJson
    ) {
      throw finalizationFailure("projection_not_canonical");
    }
    const envelope = finalizationRecord(
      input.projectionEnvelope,
      [
        "envelopeVersion",
        "projectionPolicyVersion",
        "scope",
        "coverage",
        "lifecycleStateHash",
        "commandLedgerWatermark",
        "occurrences",
        "mergeGate",
        "publishing",
        "snapshot",
      ],
      "projection_envelope_shape_invalid",
      ["authoritativeObservationIds"],
    );
    const scope = finalizationRecord(
      envelope.scope,
      [
        "scmRepositoryIdentityId",
        "pullRequestNumber",
        "baseSha",
        "reviewedHeadSha",
        "reviewRevisionHash",
      ],
      "projection_scope_shape_invalid",
    );
    const projectionPolicyVersion =
      resolveReviewActionV2ProjectionPolicyVersion(
        envelope.projectionPolicyVersion,
      );
    if (
      input.projectionEnvelopeVersion !== 1 ||
      envelope.envelopeVersion !== "review_projection.v1" ||
      projectionPolicyVersion === null ||
      scope.scmRepositoryIdentityId !==
        input.authorization.scmRepositoryIdentityId ||
      scope.pullRequestNumber !== input.authorization.pullRequestNumber ||
      scope.baseSha !== input.authorization.baseSha ||
      scope.reviewedHeadSha !== input.authorization.headSha ||
      scope.reviewRevisionHash !== input.authorization.reviewRevisionHash ||
      envelope.lifecycleStateHash !== input.lifecycleStateHash ||
      envelope.commandLedgerWatermark !==
        input.commandLedgerWatermark.toString(10) ||
      input.execution.revision.reviewRevisionHash !==
        input.authorization.reviewRevisionHash ||
      input.execution.revision.headSha !== input.authorization.headSha ||
      !sameExecutionAuthority(input.execution, input.authorization)
    ) {
      throw finalizationFailure("projection_authority_mismatch");
    }
    if (!Array.isArray(envelope.occurrences)) {
      throw finalizationFailure("projection_occurrences_invalid");
    }
    const byteCount = Buffer.byteLength(input.projectionCanonicalJson, "utf8");
    const findingCount = envelope.occurrences.length;
    if (
      byteCount > input.limits.maxProjectionBytes ||
      findingCount > input.limits.maxFindingCount
    ) {
      throw new ReviewActionV2RouteFailure(
        413,
        ReviewActionV2ProtocolErrorCode.LimitExceeded,
        ["projection_limit_exceeded"],
      );
    }
    const release = await this.dependencies.releases.findProducerReleaseById(
      input.authorization.producerReleaseId,
    );
    if (
      input.authorization.state !== RunAuthorizationState.Active ||
      input.authorization.expiresAt <= input.now ||
      !release ||
      release.state !== ProducerReleaseState.Registered ||
      release.producerReleaseId !== input.execution.producerReleaseId
    ) {
      throw new ReviewActionV2RouteFailure(
        403,
        ReviewActionV2ProtocolErrorCode.Forbidden,
        ["finalization_authority_inactive"],
      );
    }
    await this.dependencies.investigationRollout.assertAllowed({
      authorization: input.authorization,
      observationRefs: input.observationRefs,
      projectionEnvelope: input.projectionEnvelope,
    });
    const target = safetyTarget(
      input.authorization,
      input.execution.workSlots.map((slot) =>
        executionProviderTask(slot.providerKind, slot.taskKind),
      ),
    );
    const [finalizationSafety, publicationSafety] = await Promise.all([
      this.dependencies.safety.resolveReviewSafetyPolicy({
        decisionKind: ReviewSafetyDecisionKind.ExecutionFinalizationWithPermit,
        target,
      }),
      this.dependencies.safety.resolveReviewSafetyPolicy({
        decisionKind: ReviewSafetyDecisionKind.PublicationMutation,
        target: authorizationScope(input.authorization),
      }),
    ]);
    if (!finalizationSafety.effectAllowed || !publicationSafety.effectAllowed) {
      throw new ReviewActionV2RouteFailure(
        403,
        ReviewActionV2ProtocolErrorCode.Forbidden,
        ["finalization_safety_rejected"],
      );
    }
    assertLifecycleProjectionWire(input, envelope, projectionPolicyVersion);
    const operationsCanonicalJson = canonicalJson(envelope.publishing as never);
    const expectedArtifactHash = await this.dependencies.digest.digestUtf8(
      `rr.review-artifact.v1\0${canonicalJson({
        operationsCanonicalJson,
        projectionHash: input.projectionHash,
      })}`,
    );
    if (input.artifactId !== `rr:artifact:${expectedArtifactHash}`) {
      throw finalizationFailure("artifact_id_mismatch");
    }
    const publicationNotAfter = new Date(
      Math.min(
        input.authorization.expiresAt.getTime(),
        input.now.getTime() + input.maxReconciliationDurationMs,
      ),
    );
    if (publicationNotAfter <= input.now) {
      throw finalizationFailure("publication_window_exhausted");
    }
    return Object.freeze({
      expectedArtifactHash,
      byteCount,
      findingCount,
      projectionPolicyVersion,
      publicationSafetyDecisionHash: publicationSafety.safetyDecisionHash,
      publicationNotAfter,
      retainUntil: new Date(input.execution.retainUntil),
      coverageExceptions: await this.coverageExceptions(input, envelope),
    });
  }

  /** Reads the recorded quota facts only when an open slot could need them. */
  private async coverageExceptions(
    input: Parameters<ReviewActionV2FinalizationFactsPort["resolve"]>[0],
    envelope: Record<string, unknown>,
  ) {
    const producerCoverageComplete = projectionClaimsCompleteCoverage(envelope);
    const snapshot = parseReviewRunRuntimeSnapshot(
      input.authorization.runtimeSnapshotCanonicalJson,
    );
    return {
      producerCoverageComplete,
      // The ordered fallback is a captured admission fact, never a request.
      ...(snapshot?.snapshotVersion === 4 &&
      snapshot.providerMode === "fallback"
        ? {
            orderedFallbackVotes: new Set(
              snapshot.reviewers.map(
                (reviewer) => reviewer.providerVoteIdentityHash,
              ),
            ),
          }
        : {}),
      providerQuotaExhaustedVotes:
        producerCoverageComplete &&
        input.execution.workSlots.some(
          (slot) =>
            slot.required && slot.state !== ReviewWorkSlotState.Satisfied,
        )
          ? await this.providerQuotaExhaustedVotes(input.authorization)
          : new Set<string>(),
    };
  }

  /** Reviewer votes whose allocation quota the relay recorded (plan 69). */
  private async providerQuotaExhaustedVotes(
    authorization: ReviewRunAuthorization,
  ): Promise<ReadonlySet<string>> {
    const snapshot = parseReviewRunRuntimeSnapshot(
      authorization.runtimeSnapshotCanonicalJson,
    );
    if (snapshot?.snapshotVersion !== 4) return new Set();
    const allocations = new Set(
      await this.dependencies.gatewayBindings.providerQuotaExhaustedAllocations(
        authorization.authorizationId,
      ),
    );
    return new Set(
      snapshot.reviewers
        .filter((reviewer) => allocations.has(reviewer.transport.allocationId))
        .map((reviewer) => reviewer.providerVoteIdentityHash),
    );
  }
}

/** Optional verification fields are authoritative wire data, never renderer hints. */
function assertLifecycleProjectionWire(
  input: Parameters<ReviewActionV2FinalizationFactsPort["resolve"]>[0],
  envelope: Record<string, unknown>,
  policyVersion: string,
): void {
  const publishing = envelope.publishing;
  const mergeGate = envelope.mergeGate;
  const rows =
    publishing && typeof publishing === "object" && !Array.isArray(publishing)
      ? (publishing as Record<string, unknown>).lifecycle
      : undefined;
  const blocking =
    mergeGate && typeof mergeGate === "object" && !Array.isArray(mergeGate)
      ? (mergeGate as Record<string, unknown>)
          .blockingConfirmedLifecycleTargetIds
      : undefined;
  const confirmedOpen = new Set<string>();
  let hasVerification = false;
  let hasModelConfirmation = false;
  if (Array.isArray(rows))
    for (const value of rows) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const row = value as Record<string, unknown>;
      if (!Object.hasOwn(row, "verification")) continue;
      hasVerification = true;
      if (typeof row.targetId !== "string")
        throw finalizationFailure("projection_verification_target_invalid");
      try {
        validateReviewPublicationLifecycleVerification(
          row.verification,
          row.targetId,
        );
      } catch {
        throw finalizationFailure("projection_verification_invalid");
      }
      const fact = row.verification;
      if (
        fact.confirmationState === "confirmed_open" ||
        fact.confirmationState === "fix_confirmed_thread_open"
      )
        hasModelConfirmation = true;
      if (fact.confirmationState === "confirmed_open")
        confirmedOpen.add(fact.targetId);
      for (const observationId of fact.observationIds) {
        const ref = input.observationRefs.find(
          (item) => item.observationId === observationId,
        );
        if (
          !ref ||
          input.execution.workSlots.find(
            (slot) => slot.workSlotId === ref.workSlotId,
          )?.taskKind !== ExecutionTaskKind.LifecycleRevalidation
        )
          throw finalizationFailure(
            "projection_verification_observation_unattached",
          );
      }
    }
  if (
    blocking !== undefined &&
    (!Array.isArray(blocking) ||
      new Set(blocking).size !== blocking.length ||
      blocking.some(
        (id) =>
          typeof id !== "string" ||
          !id ||
          id.length > 512 ||
          !confirmedOpen.has(id),
      ))
  )
    throw finalizationFailure(
      "projection_verification_blocking_targets_invalid",
    );
  if (
    (hasVerification || blocking !== undefined) &&
    policyVersion !== lifecycleVerificationReviewProjectionPolicyVersion
  )
    throw finalizationFailure("projection_verification_policy_required");
  if (
    hasModelConfirmation &&
    !parseReviewRunRuntimeSnapshot(
      input.authorization.runtimeSnapshotCanonicalJson,
    )?.lifecycleVerificationCapability
  )
    throw finalizationFailure("projection_verification_capability_required");
}

function readProviderVoteLanes(
  env: Readonly<Record<string, string | undefined>>,
) {
  const parsed = parseJsonArray(
    requiredEnv(env, reviewActionV2ProviderVoteLanesEnv),
    "review_action_v2_provider_vote_lanes_invalid",
  );
  if (parsed.length === 0 || parsed.length > 16) {
    throw new Error("review_action_v2_provider_vote_lanes_invalid");
  }
  const providers = new Set<ReviewProviderKind>();
  return Object.freeze(
    parsed.map((value) => {
      const row = exactRecord(value, [
        "providerKind",
        "providerVoteIdentityHash",
      ]);
      if (
        !Object.values(ReviewProviderKind).includes(
          row.providerKind as ReviewProviderKind,
        )
      ) {
        throw new Error("review_action_v2_provider_vote_lane_invalid");
      }
      const providerKind = row.providerKind as ReviewProviderKind;
      if (
        providers.has(providerKind) ||
        !isSha256(row.providerVoteIdentityHash)
      ) {
        throw new Error("review_action_v2_provider_vote_lane_invalid");
      }
      providers.add(providerKind);
      return {
        providerKind,
        providerVoteIdentityHash: row.providerVoteIdentityHash,
      };
    }),
  );
}

function readCapabilityKeyRing(
  env: Readonly<Record<string, string | undefined>>,
): ConfiguredCapabilityKeyRing {
  return readCapabilityKeyRingFromEnv(
    env,
    reviewActionV2CapabilityActiveKeyIdEnv,
    reviewActionV2CapabilityKeysEnv,
    "review_action_v2_capability",
  );
}

function createInvestigationLeaseCapabilityAdapter(
  env: Readonly<Record<string, string | undefined>>,
): ReviewActionV2InvestigationLeaseCapabilityAdapter {
  const keyRing = readCapabilityKeyRingFromEnv(
    env,
    reviewInvestigationLeaseCapabilityActiveKeyIdEnv,
    reviewInvestigationLeaseCapabilityKeysEnv,
    "review_investigation_lease_capability",
  );
  return new ReviewActionV2InvestigationLeaseCapabilityAdapter(
    new JoseRotatingCapabilityCodec(keyRing),
    keyRing,
    "reviewrouter-review-investigation-shadow-lease-v1",
    randomUUID,
  );
}

function readCapabilityKeyRingFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  activeKeyIdEnv: string,
  keysEnv: string,
  errorPrefix: string,
): ConfiguredCapabilityKeyRing {
  const activeKeyId = requiredEnv(env, activeKeyIdEnv);
  const values = parseJsonArray(
    requiredEnv(env, keysEnv),
    `${errorPrefix}_keys_invalid`,
  );
  if (values.length === 0 || values.length > 10) {
    throw new Error(`${errorPrefix}_keys_invalid`);
  }
  return new ConfiguredCapabilityKeyRing({
    activeKeyId,
    keys: values.map(parseCapabilityKey),
  });
}

function parseCapabilityKey(
  value: unknown,
): ConfiguredCapabilityVerificationKey {
  const row = exactRecord(value, ["keyId", "secretBase64", "verifyUntil"]);
  if (
    typeof row.keyId !== "string" ||
    typeof row.secretBase64 !== "string" ||
    (row.verifyUntil !== null && typeof row.verifyUntil !== "string")
  ) {
    throw new Error("review_action_v2_capability_key_invalid");
  }
  const secret = Buffer.from(row.secretBase64, "base64");
  if (
    secret.byteLength < 32 ||
    secret.toString("base64") !== row.secretBase64
  ) {
    throw new Error("review_action_v2_capability_key_invalid");
  }
  const verifyUntil =
    row.verifyUntil === null ? null : new Date(row.verifyUntil);
  if (
    verifyUntil !== null &&
    (!Number.isFinite(verifyUntil.getTime()) ||
      verifyUntil.toISOString() !== row.verifyUntil)
  ) {
    throw new Error("review_action_v2_capability_key_invalid");
  }
  return {
    keyId: row.keyId,
    secret: new Uint8Array(secret),
    verifyUntil,
  };
}

function authorizationScope(authorization: ReviewRunAuthorization) {
  return {
    workspaceId: authorization.workspaceId,
    repositoryConnectionId: authorization.repositoryConnectionId,
    scmRepositoryIdentityId: authorization.scmRepositoryIdentityId,
    pullRequestNumber: authorization.pullRequestNumber,
  };
}

function authorizationRevision(authorization: ReviewRunAuthorization) {
  return {
    baseSha: authorization.baseSha,
    mergeBaseSha: authorization.mergeBaseSha,
    headSha: authorization.headSha,
    reviewRevisionHash: authorization.reviewRevisionHash,
  };
}

function executionLimits(
  limits: Awaited<
    ReturnType<
      ReviewProtocolLimitsProfileQueryPort["findProtocolLimitsProfileById"]
    >
  > & {},
): ReviewExecutionLimits {
  return {
    profileId: limits.protocolLimitsProfileId,
    maxWorkSlots: limits.maxWorkSlots,
    maxAttemptBudget: limits.maxAttemptsPerSlot,
    maxProjectionBytes: limits.maxProjectionBytes,
    maxFindingCount: limits.maxProjectionFindings,
    maxLeaseDurationMs: limits.maxLeaseDurationMs,
    maxResultReportDurationMs: limits.maxResultReportDurationMs,
  };
}

function safetyTarget(
  authorization: ReviewRunAuthorization,
  providerTasks: readonly {
    readonly providerKind: ReviewProviderKind;
    readonly taskKind: ReviewTaskKind;
  }[],
) {
  return {
    workspaceId: authorization.workspaceId,
    repositoryConnectionId: authorization.repositoryConnectionId,
    scmRepositoryIdentityId: authorization.scmRepositoryIdentityId,
    providerTasks,
  };
}

function executionProviderTask(
  provider: ReviewExecutionProviderKind,
  task: ExecutionTaskKind,
) {
  return {
    providerKind: provider as unknown as ReviewProviderKind,
    taskKind:
      task === ExecutionTaskKind.PrDescription
        ? ReviewTaskKind.PrDescription
        : task === ExecutionTaskKind.FindingDiscovery
          ? ReviewTaskKind.CodeReview
          : ReviewTaskKind.FindingRevalidation,
  };
}

function evidenceProvider(provider: EvidenceProviderKind): ReviewProviderKind {
  switch (provider) {
    case EvidenceProviderKind.Codex:
      return ReviewProviderKind.Codex;
    case EvidenceProviderKind.ClaudeCode:
      return ReviewProviderKind.ClaudeCode;
    case EvidenceProviderKind.OpenRouter:
      return ReviewProviderKind.OpenRouter;
    case EvidenceProviderKind.Ocr:
      return ReviewProviderKind.Ocr;
    case EvidenceProviderKind.Unknown:
      throw new Error("review_action_v2_evidence_provider_unknown");
  }
}

function evidenceTask(task: EvidenceTaskKind): ReviewTaskKind {
  switch (task) {
    case EvidenceTaskKind.FindingDiscovery:
      return ReviewTaskKind.CodeReview;
    case EvidenceTaskKind.LifecycleRevalidation:
      return ReviewTaskKind.FindingRevalidation;
    case EvidenceTaskKind.PrDescription:
      throw new Error("review_action_v2_auxiliary_task_is_not_evidence");
    case EvidenceTaskKind.Unknown:
      throw new Error("review_action_v2_evidence_task_unknown");
  }
}

function executionEvidenceProvider(
  provider: ReviewExecutionProviderKind,
): EvidenceProviderKind {
  switch (provider) {
    case ReviewExecutionProviderKind.Codex:
      return EvidenceProviderKind.Codex;
    case ReviewExecutionProviderKind.ClaudeCode:
      return EvidenceProviderKind.ClaudeCode;
    case ReviewExecutionProviderKind.OpenRouter:
      return EvidenceProviderKind.OpenRouter;
    case ReviewExecutionProviderKind.Ocr:
      return EvidenceProviderKind.Ocr;
  }
}

function executionEvidenceTask(task: ExecutionTaskKind): EvidenceTaskKind {
  switch (task) {
    case ExecutionTaskKind.FindingDiscovery:
      return EvidenceTaskKind.FindingDiscovery;
    case ExecutionTaskKind.LifecycleRevalidation:
      return EvidenceTaskKind.LifecycleRevalidation;
    case ExecutionTaskKind.PrDescription:
      return EvidenceTaskKind.PrDescription;
  }
}

function evidenceTrustDomain(
  trustDomain: ReviewRunAuthorization["trustDomain"],
): EvidenceTrustDomain {
  switch (trustDomain) {
    case "trusted_managed":
      return EvidenceTrustDomain.TrustedManaged;
    case "trusted_local":
      return EvidenceTrustDomain.TrustedLocal;
    case "untrusted_contribution":
      return EvidenceTrustDomain.UntrustedContribution;
    default:
      throw new Error("review_attempt_trust_domain_unknown");
  }
}

function parsePersistedManifest(value: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("review_attempt_persisted_manifest_json_corrupted");
  }
  const manifest = normalizeProviderInvocationManifest(parsed);
  if (
    serializeProviderInvocationManifestCanonicalWireJson(manifest) !== value
  ) {
    throw new Error("review_attempt_persisted_manifest_not_canonical");
  }
  return manifest;
}

async function authorizationEvidenceScopeHash(
  authorization: ReviewRunAuthorization,
  digest: ProductionReviewActionV2Digest,
) {
  return digest.digestUtf8(canonicalJson(authorizationScope(authorization)));
}

function sameExecutionAuthority(
  execution: ReviewExecution,
  authorization: ReviewRunAuthorization,
) {
  return (
    execution.authorizationId === authorization.authorizationId &&
    execution.workspaceId === authorization.workspaceId &&
    execution.repositoryConnectionId === authorization.repositoryConnectionId &&
    execution.scmRepositoryIdentityId ===
      authorization.scmRepositoryIdentityId &&
    execution.pullRequestNumber === authorization.pullRequestNumber &&
    execution.revision.baseSha === authorization.baseSha &&
    execution.revision.mergeBaseSha === authorization.mergeBaseSha &&
    execution.revision.headSha === authorization.headSha &&
    execution.revision.reviewRevisionHash === authorization.reviewRevisionHash
  );
}

function attemptReportState(input: {
  readonly authorization: ReviewRunAuthorization;
  readonly releaseState: ProducerReleaseState;
  readonly executionState: ReviewExecutionState;
  readonly resultReportUntil: Date;
  readonly now: Date;
}): ReviewExecutionAttemptReportState {
  if (
    input.authorization.state !== RunAuthorizationState.Active ||
    input.authorization.expiresAt <= input.now
  ) {
    return ReviewExecutionAttemptReportState.AuthorizationRevoked;
  }
  if (input.releaseState !== ProducerReleaseState.Registered) {
    return ReviewExecutionAttemptReportState.ProducerReleaseRevoked;
  }
  if (input.resultReportUntil <= input.now) {
    return ReviewExecutionAttemptReportState.ReportWindowExpired;
  }
  if (input.executionState === ReviewExecutionState.Superseded) {
    return ReviewExecutionAttemptReportState.SupersededHistoricalOnly;
  }
  return ReviewExecutionAttemptReportState.Reportable;
}

function reuseEffectMode(input: {
  readonly effectAllowed: boolean;
  readonly shadow: boolean;
}): ReviewReuseEffectMode {
  if (!input.effectAllowed) return ReviewReuseEffectMode.Disabled;
  return input.shadow
    ? ReviewReuseEffectMode.Shadow
    : ReviewReuseEffectMode.Enabled;
}

function splitRepositoryName(fullName: string) {
  const segments = fullName.split("/");
  if (segments.length !== 2 || !segments[0] || !segments[1]) {
    throw new Error("review_action_v2_repository_name_invalid");
  }
  return { owner: segments[0], repo: segments[1] };
}

function requiredEnv(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`review_action_v2_env_missing:${name}`);
  return value;
}

function readMaxAuthorizationLifetimeMs(
  env: Readonly<Record<string, string | undefined>>,
): number {
  const raw = env.REVIEW_ROUTER_REVIEW_V2_MAX_AUTHORIZATION_LIFETIME_MS;
  if (raw === undefined) return productionTiming.maxAuthorizationLifetimeMs;
  const value = Number(raw);
  if (
    !/^[0-9]+$/.test(raw) ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > productionTiming.maxAuthorizationLifetimeMs
  ) {
    throw new Error("review_action_v2_max_authorization_lifetime_invalid");
  }
  return value;
}

function parseJsonArray(value: string, errorCode: string): unknown[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // Normalized below without leaking the configured value.
  }
  throw new Error(errorCode);
}

function exactRecord(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("review_action_v2_config_record_invalid");
  }
  const row = value as Record<string, unknown>;
  if (Object.keys(row).sort().join(",") !== [...keys].sort().join(",")) {
    throw new Error("review_action_v2_config_record_invalid");
  }
  return row;
}

function finalizationRecord(
  value: unknown,
  requiredKeys: readonly string[],
  issue: string,
  optionalKeys: readonly string[] = [],
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw finalizationFailure(issue);
  }
  const row = value as Record<string, unknown>;
  const actualKeys = Object.keys(row);
  const allowedKeys = new Set([...requiredKeys, ...optionalKeys]);
  if (
    requiredKeys.some((key) => !Object.hasOwn(row, key)) ||
    actualKeys.some((key) => !allowedKeys.has(key))
  ) {
    throw finalizationFailure(issue);
  }
  return row;
}

function finalizationFailure(issue: string): ReviewActionV2RouteFailure {
  return new ReviewActionV2RouteFailure(
    422,
    ReviewActionV2ProtocolErrorCode.InvariantViolation,
    [issue],
  );
}

function isSha256(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

const executionTiming: ReviewActionV2ExecutionTimingPolicy = Object.freeze({
  admissionDurationMs: 30_000,
  executionDurationMs: 6 * 60 * 60 * 1_000,
  initialLeaseDurationMs: 10 * 60 * 1_000,
  retentionDurationMs: 30 * 24 * 60 * 60 * 1_000,
  attachmentCapabilityDurationMs: 10 * 60 * 1_000,
});

const productionTiming = Object.freeze({
  authorizationTtlMs: 60 * 60 * 1_000,
  maxAuthorizationLifetimeMs: 6 * 60 * 60 * 1_000,
  evidenceReuseTtlMs: 7 * 24 * 60 * 60 * 1_000,
  retentionDurationMs: executionTiming.retentionDurationMs,
});

const zeroHash = "0".repeat(64);
import { ProductionReviewSkillsSnapshot } from "./review-run-skills-snapshot";
import { createReviewRunSkillsReader } from "./review-run-skills";
