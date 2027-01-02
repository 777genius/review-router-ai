import {
  gatewayProfileAcceptsRequestedModel,
  gatewayProfileMatchesCapturedNativeContext,
  type GatewayModelQualificationProfile,
} from "./review-run-gateway-model-qualification";
import type {
  NativeGatewayRelayPolicyObservation,
  NativeGatewayRelayPolicySource,
} from "./native-gateway-relay-policy";
import { providerApiModeForAuthMode } from "@reviewrouter/features-review-providers";
import { parseReviewReviewerInvestigationDescriptorV3 } from "@reviewrouter/shared";
import type { ProviderApiAuthMode } from "@reviewrouter/shared";
import {
  lifecycleVerificationContract,
  lifecycleVerificationDescriptorDigest,
  lifecycleVerificationContractV2,
  lifecycleVerificationDescriptorDigestV2,
  parseReviewModelDispatchProfile,
  parseReviewModelDispatchCapability,
  selectReviewModelRoutePolicy,
  reviewModelDispatchContract,
  reviewModelDispatchCapacity128Contract,
  reviewModelDispatchNativeRetryContract,
  type LifecycleVerificationCapability,
  type ReviewModelDispatchCapability,
  type ReviewModelDispatchProfile,
} from "@reviewrouter/shared";
import {
  captureContextToolsPlan,
  PrismaContextConnectionStore,
  supportsContextToolsV1,
  type ContextToolsPlan,
} from "@reviewrouter/features-review-context-tools";
import type { Prisma, PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";
import * as c from "@agent-teams/account-gateway/contracts";
import { z } from "zod";
import { PrismaActionControlPlaneRepository } from "@reviewrouter/features-action-control-plane";
import {
  PrismaProviderAccountRepository,
  selectBinding,
  lockProviderAccountBindingUses,
  ProviderAccountError,
  assertOpaqueReference,
} from "@reviewrouter/features-provider-accounts";
import {
  parseReviewConfigurationStrict,
  type ReviewConfiguration,
} from "@reviewrouter/features-review-config/review-configuration";
import { providerProfileIdentityKey } from "@reviewrouter/features-review-config";
import { assertProviderApiDirectConfigurationSupported } from "@reviewrouter/features-review-config";
import {
  canonicalJson,
  canonicalReviewRunReviewerIdentity,
  canonicalReviewRunReviewerVoteIdentity,
  supportsProducerReviewerFallback,
  supportsProducerReviewerPlans,
  getReviewRunGatewayAllocation,
  parseProducerReviewerPlanProfile,
  parseProducerRelatedTargetProfile,
  type ReviewRunRuntimeSnapshotV3,
  type ReviewRunReviewerV4,
  type ReviewRunGatewayAllocation,
  parseReviewRunRuntimeSnapshot,
  parseReviewRunAdmissionSnapshot,
  parseProducerPrDescriptionProfile,
  parseProducerLifecycleVerificationProfile,
  reviewAgentExecutionProviderKind,
  parseReviewAgentProfiles,
  parseProducerContextToolsProfile,
  selectModelDispatchReviewAgentProfile,
  selectReviewRunAgentProfile,
  readImplicitReviewAgentSelection,
  type ReviewRunAuthorizationCandidate,
  type ReviewRunGatewaySelection,
  type ReviewRunGatewayLimits,
  type ReviewRunRuntimeSnapshot,
  type ReviewAgentProfile,
  type ReviewRunRuntimeSnapshotPort,
  type ReviewRunRuntimeCaptureDenial,
  type VerifiedScmRunIdentity,
} from "@reviewrouter/features-review-run-control";

import { reviewRunGatewayMaxResponseBytes } from "./account-gateway-run-access";
import { findingPairSnapshotMatchesProfile } from "./review-finding-pair-capability";
import {
  captureOriginalHostedReviewBinding,
  confirmOriginalHostedReviewBindingForCompletion,
  type HostedReviewBindingReader,
} from "./review-run-hosted-binding";

type RuntimeReader = Pick<
  PrismaClient,
  | "$queryRaw"
  | "reviewConfiguration"
  | "workspaceProviderProfile"
  | "workspaceAccountBinding"
> &
  Partial<Pick<PrismaClient, "reviewContextConnection" | "producerRelease">> &
  Partial<HostedReviewBindingReader>;

// Exact profile identity is resolved against the admitted producer, never guessed.
const defaultReviewAgentProfileRef = "ocr-managed-v2";

export function readServerReviewAgentProfileRef(
  raw: string | undefined,
): string {
  return readImplicitReviewAgentSelection(raw).profileRef;
}

/** Backend configuration only. Never sourced from CI/OIDC/request DTOs. */
export type ServerApprovedReviewRunGatewayPolicy = {
  readonly profiles: readonly {
    readonly profileRef: string;
    readonly limits: ReviewRunGatewayLimits;
  }[];
};

/** Trusted backend configuration. Absence never supplies a default allowance. */
export function readServerApprovedReviewRunGatewayPolicy(
  raw: string | undefined,
): ServerApprovedReviewRunGatewayPolicy | undefined {
  if (raw === undefined) return undefined;
  try {
    if (new TextEncoder().encode(raw).byteLength > 32_768) throw new Error();
    return z
      .strictObject({
        profiles: z
          .array(
            z.strictObject({
              profileRef: c.reference,
              limits: c.limits.refine(
                (limits) =>
                  limits.outputBytes <= reviewRunGatewayMaxResponseBytes,
              ),
            }),
          )
          .min(1)
          .max(128),
      })
      .parse(JSON.parse(raw));
  } catch {
    throw new Error("review_run_gateway_policy_invalid");
  }
}

/**
 * A relay profile missing from the run policy can be routed but never
 * authorized, so every review that uses it fails at admission. Refuse that
 * configuration at startup. Profile IDs are public names, not secrets.
 */
export function assertRelayProfilesApprovedForRuns(
  relayProfileIds: readonly string[],
  runPolicy: ServerApprovedReviewRunGatewayPolicy | undefined,
): void {
  if (!runPolicy) return;
  const approved = new Set(runPolicy.profiles.map((p) => p.profileRef));
  const missing = [
    ...new Set(relayProfileIds.filter((id) => !approved.has(id))),
  ].sort();
  if (missing.length)
    throw new Error(
      `review_run_gateway_relay_profile_unapproved:${missing.join(",")}`,
    );
}

export type ServerReviewRunGatewayRequestCap = Readonly<{
  workspaceId: string;
  repositoryConnectionId: string;
  scmRepositoryIdentityId: string;
  pullRequestNumber: number;
  profileRef: string;
  bindingId: string;
  maxRequests: number;
}>;

/** Server-owned cost ceilings for an exact saved connection and PR. No caller input. */
export function readServerReviewRunGatewayRequestCaps(
  raw: string | undefined,
): readonly ServerReviewRunGatewayRequestCap[] {
  if (raw === undefined) return [];
  try {
    if (new TextEncoder().encode(raw).byteLength > 32768) throw new Error();
    const rules = z
      .array(
        z.strictObject({
          workspaceId: c.reference,
          repositoryConnectionId: c.reference,
          scmRepositoryIdentityId: c.reference,
          pullRequestNumber: z.number().int().min(1).max(2147483647),
          profileRef: c.reference,
          bindingId: c.reference,
          maxRequests: c.limits.shape.requests,
        }),
      )
      .max(128)
      .parse(JSON.parse(raw));
    const identities = rules.map(({ maxRequests: _cap, ...scope }) => {
      void _cap;
      return canonicalJson(scope);
    });
    if (new Set(identities).size !== identities.length) throw new Error();
    return Object.freeze(rules.map((rule) => Object.freeze(rule)));
  } catch {
    throw new Error("review_run_gateway_request_caps_invalid");
  }
}

/** System-owned selection after real OIDC admission policy, without a user actor.
 * Native discovery is captured before the transaction; credentials, account
 * epochs and allowances stay with their existing authorities.
 */
export class ProductionReviewRunRuntimeSnapshot implements ReviewRunRuntimeSnapshotPort {
  private readonly repositories: PrismaActionControlPlaneRepository;
  private readonly accounts: PrismaProviderAccountRepository;
  private readonly approvedLimits: ReadonlyMap<string, ReviewRunGatewayLimits>;
  private readonly requestCaps: readonly ServerReviewRunGatewayRequestCap[];
  // Request-local qualification only. The durable authorization remains the
  // authority; eviction or expiry can only deny a not-yet-committed candidate.
  private readonly nativeAdmissions = new Map<
    string,
    NativeGatewayRelayPolicyObservation
  >();
  private lastNativeAdmissionObservation?: NativeGatewayRelayPolicyObservation;
  constructor(
    private readonly prisma: PrismaClient,
    policy?: ServerApprovedReviewRunGatewayPolicy,
    private readonly operatorWorkspaceId?: string,
    private readonly personalAccountsEnabled = false,
    private readonly agentProfileRef = defaultReviewAgentProfileRef,
    private readonly preferSkillsProfile = false,
    private readonly qualifiedRelayPolicy?: {
      readonly profiles: readonly {
        readonly profile: GatewayModelQualificationProfile;
        readonly outputTokens: number;
      }[];
      readonly ingressBytes: number;
      readonly requestTimeoutMs: number;
      readonly requestCaps?: readonly ServerReviewRunGatewayRequestCap[];
    },
    private readonly nativePolicySource?: NativeGatewayRelayPolicySource,
  ) {
    assertOpaqueReference(agentProfileRef);
    if (operatorWorkspaceId !== undefined)
      assertOpaqueReference(operatorWorkspaceId);
    const profiles = new Map<string, ReviewRunGatewayLimits>();
    try {
      if (
        policy &&
        (policy.profiles.length < 1 || policy.profiles.length > 128)
      )
        throw new Error();
      for (const entry of policy?.profiles ?? []) {
        const profileRef = c.reference.parse(entry.profileRef);
        if (profiles.has(profileRef)) throw new Error();
        const limits = c.limits.parse(entry.limits);
        if (limits.outputBytes > reviewRunGatewayMaxResponseBytes)
          throw new Error();
        profiles.set(profileRef, Object.freeze(limits));
      }
    } catch {
      throw new Error("review_run_gateway_policy_invalid");
    }
    this.approvedLimits = profiles;
    this.requestCaps = readServerReviewRunGatewayRequestCaps(
      JSON.stringify(qualifiedRelayPolicy?.requestCaps ?? []),
    );
    this.repositories = new PrismaActionControlPlaneRepository(prisma);
    this.accounts = new PrismaProviderAccountRepository(
      prisma,
      operatorWorkspaceId,
      personalAccountsEnabled,
    );
  }

  private cappedRequests(
    identity: Pick<
      VerifiedScmRunIdentity,
      | "workspaceId"
      | "repositoryConnectionId"
      | "scmRepositoryIdentityId"
      | "pullRequestNumber"
    >,
    profileRef: string,
    bindingId: string,
    approvedRequests: number,
  ): number {
    const rule = this.requestCaps.find(
      (rule) =>
        rule.workspaceId === identity.workspaceId &&
        rule.repositoryConnectionId === identity.repositoryConnectionId &&
        rule.scmRepositoryIdentityId === identity.scmRepositoryIdentityId &&
        rule.pullRequestNumber === identity.pullRequestNumber &&
        rule.profileRef === profileRef &&
        rule.bindingId === bindingId,
    );
    return Math.min(approvedRequests, rule?.maxRequests ?? approvedRequests);
  }

  async capture(
    input: Parameters<ReviewRunRuntimeSnapshotPort["capture"]>[0],
    reader: RuntimeReader = this.prisma,
    reviewerIndex?: number,
    nativeObservation?: NativeGatewayRelayPolicyObservation,
  ): Promise<ReviewRunRuntimeSnapshot | ReviewRunRuntimeCaptureDenial | null> {
    const admissionId = input.admissionId;
    // Retain primitives across all reads; never retain the caller's nested identity.
    const identity = {
      ...input.identity,
      ...(input.identity.contextToolGithubSecrets
        ? {
            contextToolGithubSecrets: {
              ...input.identity.contextToolGithubSecrets,
            },
          }
        : {}),
    };
    const modelTransport = input.modelTransport;
    const providerApiAuthMode = input.providerApiAuthMode;
    const subscriptionAuthMode = input.subscriptionAuthMode;
    const deadline = new Date(input.deadline).toISOString();
    const producer = {
      producerReleaseId: input.producerRelease.producerReleaseId,
      actionCommitSha: input.producerRelease.actionCommitSha,
      runtimeCommitSha: input.producerRelease.runtimeCommitSha,
    };
    if (!input.producerRelease.agentProfiles) return null;
    const agentProfiles = parseReviewAgentProfiles(
      input.producerRelease.agentProfiles,
    );
    if (this.nativePolicySource && modelTransport === "account_gateway") {
      const freshCapture = nativeObservation === undefined;
      if (!nativeObservation) {
        // Admission I/O belongs before the transaction. Recapture must receive
        // the exact observation selected by this candidate's unique identity.
        if (reader !== this.prisma || !admissionId) return null;
        nativeObservation = await this.nativePolicySource.read();
      }
      if (
        !nativeObservation ||
        !this.nativePolicySource.isFresh(nativeObservation)
      )
        return null;
      if (freshCapture) {
        // Prune on catalog generations, not every admission. Expired candidates
        // can no longer commit, and must not retain many historical catalogs.
        if (this.lastNativeAdmissionObservation !== nativeObservation) {
          for (const [id, previous] of this.nativeAdmissions) {
            if (!this.nativePolicySource.isFresh(previous))
              this.nativeAdmissions.delete(id);
          }
          this.lastNativeAdmissionObservation = nativeObservation;
        }
        this.nativeAdmissions.set(admissionId!, nativeObservation);
        while (
          this.nativeAdmissions.size > nativeObservation.policy.maxSessions
        ) {
          this.nativeAdmissions.delete(
            this.nativeAdmissions.keys().next().value!,
          );
        }
      }
    }
    const qualifiedRelayPolicy =
      nativeObservation?.policy ?? this.qualifiedRelayPolicy;
    let current: Awaited<
      ReturnType<
        PrismaActionControlPlaneRepository["findRuntimeReviewConfiguration"]
      >
    >;
    try {
      current = await this.repositories.findRuntimeReviewConfiguration(
        {
          workspaceId: identity.workspaceId,
          repositoryId: identity.repositoryConnectionId,
        },
        reader,
      );
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "review_policy_resave_required"
      )
        return null;
      throw error;
    }
    if (!current || current.workspaceVersion === null) return null;
    let configuration: ReviewConfiguration;
    try {
      configuration = parseReviewConfigurationStrict(current.config);
    } catch {
      return null;
    }
    // A finite direct selection requires its verified canonical caller. A
    // legacy reusable path or repository key presence is not that proof.
    if (
      modelTransport === "provider_api" &&
      providerApiAuthMode === undefined &&
      providerApiModeForAuthMode(configuration.providers[0]?.authMode ?? "") !==
        undefined
    )
      return null;
    if (providerApiAuthMode !== undefined) {
      if (modelTransport !== "provider_api") return null;
      try {
        if (
          assertProviderApiDirectConfigurationSupported(configuration) !==
          providerApiAuthMode
        )
          return null;
      } catch {
        return null;
      }
    }
    if (
      subscriptionAuthMode !== undefined &&
      (subscriptionAuthMode !== "claude-oauth" ||
        providerApiAuthMode !== undefined ||
        modelTransport !== "provider_api" ||
        configuration.providers.length !== 1 ||
        configuration.providers[0]?.authMode !== "claude_code_oauth")
    )
      return null;
    // Related-target releases require the V4, lane-bound dispatch contract.
    // Direct transports currently have no such contract and must not silently
    // fall back to a legacy V3 snapshot.
    if (
      reviewerIndex === undefined &&
      input.producerRelease.relatedTargetProfile != null &&
      modelTransport !== "account_gateway"
    )
      return { captureDenied: "agent_profile_incompatible" };
    const selectedProviders = configuration.providers
      .map((provider, providerIndex) => ({ provider, providerIndex }))
      .filter(({ provider }) => provider.authMode === "codex_account_gateway");
    // A related-target release requires reviewer-scoped authority even with a
    // single reviewer. Older single-reviewer releases retain their V3 snapshot.
    if (
      reviewerIndex === undefined &&
      (selectedProviders.length > 1 ||
        (selectedProviders.length === 1 &&
          input.producerRelease.relatedTargetProfile != null))
    )
      return this.captureMultiple(
        {
          ...input,
          identity,
          deadline: new Date(deadline),
          producerRelease: { ...input.producerRelease, agentProfiles },
          ...(input.providerVoteLanes
            ? {
                providerVoteLanes: input.providerVoteLanes.map((lane) => ({
                  ...lane,
                })),
              }
            : {}),
        },
        reader,
        configuration,
        nativeObservation,
      );
    const selected =
      reviewerIndex === undefined
        ? selectedProviders[0]
        : selectedProviders.find((row) => row.providerIndex === reviewerIndex);
    if (reviewerIndex !== undefined && !selected) return null;
    const modelDispatchProfile =
      input.producerRelease.modelDispatchProfile == null
        ? undefined
        : parseReviewModelDispatchProfile(
            input.producerRelease.modelDispatchProfile,
          );
    const preparedRoute = modelDispatchProfile
      ? selectReviewModelRoutePolicy(
          modelDispatchProfile,
          reviewerIndex === undefined
            ? configuration.providers
            : [selected!.provider],
        )
      : undefined;
    if (modelDispatchProfile && !preparedRoute)
      return { captureDenied: "agent_profile_unavailable" };
    if (
      (subscriptionAuthMode !== undefined && !modelDispatchProfile) ||
      (preparedRoute?.transport === "runner_local_anthropic" &&
        subscriptionAuthMode !== "claude-oauth")
    )
      return { captureDenied: "agent_profile_unavailable" };
    // An explicit agentProfileRef is saved policy for Account Gateway rows only
    // and resolves ONLY against the exact producer's approved profiles. An
    // invalid/disabled/incompatible explicit ref is a configuration error with
    // no fallback to the process default.
    const explicitAgentProfileRef =
      selected?.provider.authMode === "codex_account_gateway"
        ? selected.provider.agentProfileRef
        : undefined;
    // A stale workflow transport is changed admission facts, not a bad engine.
    if (
      configuration.providers.some(
        (provider) =>
          (provider.authMode === "codex_account_gateway"
            ? "account_gateway"
            : "provider_api") !== modelTransport,
      )
    )
      return null;
    let agent: ReviewAgentProfile;
    try {
      agent = preparedRoute
        ? selectModelDispatchReviewAgentProfile({
            agentProfiles,
            modelTransport,
            preparedRouteDefaultRef: preparedRoute.defaultAgentProfileRef,
            ...(explicitAgentProfileRef === undefined
              ? {}
              : { explicitAgentProfileRef }),
            agenticContext: (selected?.provider ?? configuration.providers[0])!
              .agenticContext,
            reviewSkillsDelivery: reviewerIndex === undefined,
          })
        : selectReviewRunAgentProfile({
            profiles: agentProfiles,
            modelTransport,
            ...(explicitAgentProfileRef !== undefined
              ? { explicitProfileRef: explicitAgentProfileRef }
              : {}),
            suppliedDiffOnly: selected?.provider.agenticContext === false,
            defaultProfileRef: this.agentProfileRef,
            preferSkillsProfile: this.preferSkillsProfile,
            reviewSkillsDelivery: providerApiAuthMode !== undefined,
          });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "review_agent_profile_incompatible"
      )
        return { captureDenied: "agent_profile_incompatible" };
      return preparedRoute !== undefined ||
        explicitAgentProfileRef !== undefined ||
        modelTransport === "account_gateway"
        ? { captureDenied: "agent_profile_unavailable" }
        : null;
    }
    if (providerApiAuthMode !== undefined && agent.reviewSkillsVersion !== 1)
      return { captureDenied: "agent_profile_unavailable" };
    // Native Messages is qualified only for OCR. Preserve an old/internal
    // supplied-diff preference by rejecting the incompatible route, never by
    // silently enabling context or running Codex with a different transport.
    if (
      preparedRoute?.transport === "runner_local_anthropic" &&
      agent.agentKind !== "ocr"
    )
      return { captureDenied: "agent_profile_incompatible" };
    // The first OCR profile requires agenticContext=true (native context
    // tools); explicit OCR with agenticContext=false is an actionable
    // configuration error before any inference.
    if (
      agent.agentKind === "ocr" &&
      (selected?.provider ?? configuration.providers[0])?.agenticContext ===
        false
    )
      return { captureDenied: "agent_profile_incompatible" };
    let contextToolsPlan: ContextToolsPlan | undefined;
    try {
      contextToolsPlan = await captureTools(
        configuration,
        identity.workspaceId,
        reader,
      );
      if (
        contextToolsPlan &&
        agent.agentKind !== "ocr" &&
        reviewerIndex === undefined
      )
        return { captureDenied: "agent_profile_incompatible" };
      if (
        contextToolsPlan &&
        !supportsContextToolsV1(input.producerRelease.contextToolsProfile)
      )
        return { captureDenied: "context_tools_unavailable" };
      if (contextToolsPlan)
        assertContextGithubBindings(
          contextToolsPlan,
          identity.contextToolGithubSecrets,
        );
    } catch {
      return { captureDenied: "context_tools_unavailable" };
    }
    const agentProfileDigest = createHash("sha256")
      .update(canonicalJson(agent))
      .digest("hex");
    let gateway: ReviewRunGatewaySelection | null = null;
    if (selected?.provider.authMode === "codex_account_gateway") {
      const limits = this.approvedLimits.get(
        selected.provider.gatewayProfileRef,
      );
      // Saved policy may name any connected profile; only the server policy
      // grants a run allowance. This is a configuration error, never a race.
      if (!limits) return { captureDenied: "gateway_profile_unapproved" };
      const bindingId = selected.provider.gatewayBindingId;
      const selection = await this.accounts.findBinding(
        { workspaceId: identity.workspaceId, bindingId },
        reader,
      );
      let binding: ReturnType<typeof selectBinding>;
      try {
        binding = selectBinding(
          identity.workspaceId,
          bindingId,
          selection,
          this.operatorWorkspaceId,
        );
      } catch (error) {
        if (error instanceof ProviderAccountError) return null;
        throw error;
      }
      // The saved reviewer names a profile its connection does not have: the
      // same actionable configuration error, not a changed admission fact.
      if (binding.profileRef !== selected.provider.gatewayProfileRef)
        return { captureDenied: "gateway_profile_unapproved" };
      const qualifiedEntries = qualifiedRelayPolicy?.profiles.filter(
        (entry) =>
          entry.profile.profileId === selected.provider.gatewayProfileRef,
      );
      // A configured relay can serve exactly one qualification per profile.
      // An absent policy retains the legacy non-relay behavior.
      if (qualifiedEntries && qualifiedEntries.length !== 1)
        return { captureDenied: "gateway_profile_unapproved" };
      const qualifiedEntry = qualifiedEntries?.[0];
      // The relay rejects a run allowance above its qualified output bound.
      // Check the same policy observation before admitting an unusable run.
      if (qualifiedEntry && limits.tokens > qualifiedEntry.outputTokens)
        return { captureDenied: "gateway_profile_unapproved" };
      const qualifiedProfile = qualifiedEntry?.profile;
      const nativeContext = qualifiedProfile?.nativeContext;
      if (
        this.nativePolicySource &&
        (!qualifiedProfile ||
          !nativeContext ||
          qualifiedProfile.protocol !== "openai-responses" ||
          !gatewayProfileAcceptsRequestedModel(
            qualifiedProfile,
            selected.provider.model,
          ))
      )
        return null;
      gateway = {
        providerIndex: selected.providerIndex,
        bindingId: binding.bindingId,
        connectionId: binding.connectionId,
        bindingRevision: binding.bindingRevision,
        policySubject: binding.policySubject,
        policyRevision: binding.policyRevision,
        permittedAccountRef: binding.gatewayAccountRef,
        profileRef: selected.provider.gatewayProfileRef,
        ...(nativeContext ? { nativeContext: { ...nativeContext } } : {}),
        ...(binding.expectedAuthorizationEpoch !== undefined
          ? { expectedAuthorizationEpoch: binding.expectedAuthorizationEpoch }
          : {}),
        ...reviewRunGatewayPreparationIdentity(identity),
        limits: {
          ...limits,
          requests: this.cappedRequests(
            identity,
            selected.provider.gatewayProfileRef,
            bindingId,
            limits.requests,
          ),
        },
      };
    }
    const hosted =
      preparedRoute?.transport === "hosted_pool"
        ? await captureOriginalHostedReviewBinding({
            reader: reader as HostedReviewBindingReader,
            identity,
            configuration,
            configurationVersion: current.version,
            now: new Date(),
          })
        : undefined;
    if (preparedRoute?.transport === "hosted_pool" && !hosted)
      return { captureDenied: "agent_profile_unavailable" };
    let modelDispatchCapability: ReviewModelDispatchCapability | undefined;
    if (modelDispatchProfile && preparedRoute && reviewerIndex === undefined) {
      const nativeRetryPolicy =
        modelDispatchProfile.policyVersion ===
        reviewModelDispatchNativeRetryContract.policyVersion;
      const nativeRetry =
        nativeRetryPolicy && preparedRoute.transport === "account_gateway";
      const capacity128 =
        nativeRetryPolicy ||
        modelDispatchProfile.policyVersion ===
          reviewModelDispatchCapacity128Contract.policyVersion;
      // The admission owns one exact model route, shared by all paid roles.
      // Credential bytes remain with their existing adapter and never enter it.
      modelDispatchCapability = {
        ...modelDispatchProfile.limits,
        maxRequests: Math.min(
          modelDispatchProfile.limits.maxRequests,
          gateway?.limits.requests ?? Infinity,
        ),
        maxRequestBytes: Math.min(
          modelDispatchProfile.limits.maxRequestBytes,
          gateway?.limits.requestBytes ?? Infinity,
        ),
        maxResponseBytes: Math.min(
          modelDispatchProfile.limits.maxResponseBytes,
          gateway?.limits.outputBytes ?? Infinity,
        ),
        maxOutputTokens: Math.min(
          modelDispatchProfile.limits.maxOutputTokens,
          gateway?.limits.tokens ?? Infinity,
        ),
        extensionId: reviewModelDispatchContract.extensionId,
        version: 2,
        ...(nativeRetry
          ? { retryPolicy: reviewModelDispatchNativeRetryContract.retryPolicy }
          : {}),
        ...(capacity128
          ? {
              capacityPolicy:
                reviewModelDispatchCapacity128Contract.capacityPolicy,
            }
          : {}),
        routeIdentityHash: createHash("sha256")
          .update(
            canonicalJson({
              version: 2,
              ...(nativeRetry
                ? {
                    retryPolicy:
                      reviewModelDispatchNativeRetryContract.retryPolicy,
                  }
                : {}),
              ...(capacity128
                ? {
                    capacityPolicy:
                      reviewModelDispatchCapacity128Contract.capacityPolicy,
                    modelDispatchDescriptorDigest:
                      modelDispatchProfile.descriptorDigest,
                    modelDispatchLimits: modelDispatchProfile.limits,
                  }
                : {}),
              producer,
              effectivePolicyDigest: current.effectivePolicyDigest,
              agentProfileDigest,
              transport: preparedRoute.transport,
              wireProtocol: preparedRoute.wireProtocol,
              outputTokenLimit: preparedRoute.outputTokenLimit,
              providerIndex: preparedRoute.providerIndex,
              model: preparedRoute.model,
              ...(preparedRoute.configuredModel
                ? { configuredModel: preparedRoute.configuredModel }
                : {}),
              gateway,
              ...(hosted ? { hosted } : {}),
            }),
          )
          .digest("hex"),
        transport: preparedRoute.transport,
        wireProtocol: preparedRoute.wireProtocol,
        outputTokenLimit: preparedRoute.outputTokenLimit,
        providerIndex: preparedRoute.providerIndex,
        model: preparedRoute.model,
        ...(preparedRoute.configuredModel
          ? { configuredModel: preparedRoute.configuredModel }
          : {}),
        deadline: hosted
          ? new Date(
              Math.min(
                Date.parse(deadline),
                Date.parse(hosted.expiresAt) - 60_000,
              ),
            ).toISOString()
          : deadline,
      };
    }
    let lifecycleVerificationUnavailableReason: ReviewRunRuntimeSnapshot["lifecycleVerificationUnavailableReason"];
    if (input.producerRelease.lifecycleVerificationProfile != null)
      lifecycleVerificationUnavailableReason = "verification_unavailable";
    let lifecycleVerificationCapability:
      | LifecycleVerificationCapability
      | undefined;
    if (
      input.producerRelease.lifecycleVerificationProfile != null &&
      gateway &&
      (agent.agentKind === "ocr" || agent.agentKind === "codex")
    ) {
      // Model/account selection stays exclusively in saved policy; qualification
      // supplies a bound for that model, never a fallback route.
      try {
        const profile = parseProducerLifecycleVerificationProfile(
          input.producerRelease.lifecycleVerificationProfile,
        );
        if (profile.descriptorDigest !== lifecycleVerificationDescriptorDigest)
          throw new Error("verification_configuration_invalid");
        const provider = selected!.provider;
        const qualified = (qualifiedRelayPolicy?.profiles ?? []).filter(
          (entry) =>
            entry.profile.profileId === gateway!.profileRef &&
            entry.profile.protocol === "openai-responses" &&
            gatewayProfileAcceptsRequestedModel(entry.profile, provider.model),
        );
        if (qualified.length > 1)
          throw new Error("verification_configuration_invalid");
        if (qualified.length === 1) {
          for (const bound of [
            qualified[0]!.outputTokens,
            qualifiedRelayPolicy!.ingressBytes,
            qualifiedRelayPolicy!.requestTimeoutMs,
          ]) {
            if (!Number.isSafeInteger(bound) || bound < 1)
              throw new Error("verification_configuration_invalid");
          }
          const maxOutputTokens = Math.min(
            lifecycleVerificationContract.maxOutputTokens,
            gateway.limits.tokens,
            qualified[0]!.outputTokens,
          );
          if (
            Number.isSafeInteger(maxOutputTokens) &&
            maxOutputTokens >=
              lifecycleVerificationContract.minOutputTokensPerTarget
          ) {
            lifecycleVerificationUnavailableReason = undefined;
            lifecycleVerificationCapability = {
              ...profile,
              executor: lifecycleVerificationContract.executor,
              modelTransport: "account_gateway",
              providerIndex: gateway.providerIndex,
              providerKind: reviewAgentExecutionProviderKind(agent),
              model: provider.model,
              maxDispatches: 2,
              maxPromptBytes: Math.min(
                lifecycleVerificationContract.maxPromptBytes,
                gateway.limits.requestBytes,
                qualifiedRelayPolicy!.ingressBytes,
              ),
              maxResponseBytes: Math.min(
                lifecycleVerificationContract.maxResponseBytes,
                gateway.limits.outputBytes,
              ),
              maxOutputTokens,
              deadlineMs: Math.min(
                lifecycleVerificationContract.deadlineMs,
                qualifiedRelayPolicy!.requestTimeoutMs,
              ),
              attemptBudget: 1,
            };
          }
        }
      } catch {
        lifecycleVerificationUnavailableReason =
          "verification_configuration_invalid";
      }
    }
    if (modelDispatchCapability) {
      const cap = modelDispatchCapability;
      const qualified =
        cap.transport === "account_gateway"
          ? (qualifiedRelayPolicy?.profiles ?? []).filter(
              (entry) =>
                entry.profile.profileId === gateway!.profileRef &&
                entry.profile.protocol === "openai-responses" &&
                gatewayProfileAcceptsRequestedModel(entry.profile, cap.model),
            )
          : undefined;
      // A new producer must qualify the selected native route. No verifier
      // silently chooses another account, model or fallback protocol.
      if (qualified && qualified.length !== 1) {
        lifecycleVerificationCapability = undefined;
        lifecycleVerificationUnavailableReason = "verification_unavailable";
      } else {
        const maxOutputTokens = Math.min(
          lifecycleVerificationContract.maxOutputTokens,
          cap.maxOutputTokens,
          qualified?.[0]?.outputTokens ?? Infinity,
        );
        if (
          maxOutputTokens <
          lifecycleVerificationContract.minOutputTokensPerTarget
        ) {
          lifecycleVerificationCapability = undefined;
          lifecycleVerificationUnavailableReason = "verification_unavailable";
        } else {
          lifecycleVerificationCapability = {
            extensionId: lifecycleVerificationContractV2.extensionId,
            descriptorDigest: lifecycleVerificationDescriptorDigestV2,
            executor: lifecycleVerificationContract.executor,
            version: 2,
            modelTransport: cap.transport,
            routeIdentityHash: cap.routeIdentityHash,
            protocol: cap.wireProtocol,
            providerIndex: cap.providerIndex,
            providerKind: reviewAgentExecutionProviderKind(agent),
            model: cap.model,
            maxDispatches: lifecycleVerificationContract.maxPackets,
            maxPromptBytes: Math.min(
              lifecycleVerificationContract.maxPromptBytes,
              cap.maxRequestBytes,
              qualified ? qualifiedRelayPolicy!.ingressBytes : Infinity,
            ),
            maxResponseBytes: Math.min(
              lifecycleVerificationContract.maxResponseBytes,
              cap.maxResponseBytes,
            ),
            maxOutputTokens,
            deadlineMs: Math.min(
              lifecycleVerificationContract.deadlineMs,
              qualified ? qualifiedRelayPolicy!.requestTimeoutMs : Infinity,
            ),
            attemptBudget: 1,
          };
          lifecycleVerificationUnavailableReason = undefined;
        }
      }
    }
    try {
      return parseReviewRunRuntimeSnapshot(
        canonicalJson({
          ...(input.producerRelease.prDescriptionProfile != null &&
          (gateway !== null ||
            (modelTransport === "provider_api" &&
              configuration.providers.length === 1 &&
              configuration.providers[0]?.authMode === "openrouter_api_key"))
            ? {
                prDescriptionCapability: parseProducerPrDescriptionProfile(
                  input.producerRelease.prDescriptionProfile,
                ),
              }
            : {}),
          ...(lifecycleVerificationCapability
            ? { lifecycleVerificationCapability }
            : {}),
          ...(modelDispatchCapability ? { modelDispatchCapability } : {}),
          ...(lifecycleVerificationUnavailableReason
            ? { lifecycleVerificationUnavailableReason }
            : {}),
          snapshotVersion: 3,
          configurationSource: current.source,
          configurationVersion: current.version,
          workspaceConfigurationVersion: current.workspaceVersion,
          repositoryConfigurationVersion: current.repositoryVersion,
          effectivePolicyDigest: current.effectivePolicyDigest,
          producer,
          agent,
          agentProfileDigest,
          configurationCanonicalJson: canonicalJson(configuration),
          ...(contextToolsPlan
            ? { contextToolsPlanCanonicalJson: canonicalJson(contextToolsPlan) }
            : {}),
          deadline,
          gateway,
          ...(hosted ? { hosted } : {}),
        }),
      );
    } catch {
      return null;
    }
  }

  private async captureMultiple(
    input: Parameters<ProductionReviewRunRuntimeSnapshot["capture"]>[0],
    reader: RuntimeReader,
    configuration: ReviewConfiguration,
    nativeObservation?: NativeGatewayRelayPolicyObservation,
  ): Promise<ReviewRunRuntimeSnapshot | ReviewRunRuntimeCaptureDenial | null> {
    // A producer without reviewer plan version 2 would run an ordered fallback
    // as a parallel review, or not at all: refuse it explicitly.
    if (
      input.modelTransport === "account_gateway" &&
      configuration.providerMode === "fallback" &&
      !supportsProducerReviewerFallback(
        input.producerRelease.reviewerPlanProfile,
      )
    )
      return { captureDenied: "reviewer_fallback_unsupported" };
    if (
      input.modelTransport !== "account_gateway" ||
      !supportsProducerReviewerPlans(
        input.producerRelease.reviewerPlanProfile,
      ) ||
      configuration.providers.some(
        (provider) => provider.authMode !== "codex_account_gateway",
      ) ||
      !input.providerVoteLanes
    )
      return null;
    const digest = (value: string) =>
      createHash("sha256").update(value).digest("hex");
    const allocations = new Map<string, ReviewRunGatewayAllocation>();
    const identities = new Set<string>();
    const reviewers: ReviewRunReviewerV4[] = [];
    let first: ReviewRunRuntimeSnapshotV3 | undefined;
    let descriptor:
      | ReturnType<typeof parseReviewReviewerInvestigationDescriptorV3>
      | undefined;
    if (input.reviewInvestigationAuthorizationDescriptorCanonicalJson) {
      try {
        descriptor = parseReviewReviewerInvestigationDescriptorV3(
          JSON.parse(
            input.reviewInvestigationAuthorizationDescriptorCanonicalJson,
          ),
        );
      } catch {
        return null;
      }
    }
    for (const [providerIndex, provider] of configuration.providers.entries()) {
      if (provider.authMode !== "codex_account_gateway") return null;
      const one = await this.capture(
        input,
        reader,
        providerIndex,
        nativeObservation,
      );
      if (!one || "captureDenied" in one) return one;
      if (one.snapshotVersion !== 3 || !one.gateway) return null;
      if (!first) first = one;
      if (
        one.configurationCanonicalJson !== first.configurationCanonicalJson ||
        one.effectivePolicyDigest !== first.effectivePolicyDigest ||
        one.configurationVersion !== first.configurationVersion ||
        one.workspaceConfigurationVersion !==
          first.workspaceConfigurationVersion ||
        one.repositoryConfigurationVersion !==
          first.repositoryConfigurationVersion ||
        one.contextToolsPlanCanonicalJson !==
          first.contextToolsPlanCanonicalJson
      )
        return null;
      const profileIdentity = providerProfileIdentityKey(
        {
          kind: "gateway_binding",
          authMode: "codex_account_gateway",
          bindingId: one.gateway.bindingId,
          gatewayProfileRef: one.gateway.profileRef,
        },
        provider.model,
      );
      const identity = canonicalReviewRunReviewerIdentity({
        providerProfileIdentityKey: profileIdentity,
        agentProfileRef: one.agent.profileRef,
        agentProfileDigest: one.agentProfileDigest,
      });
      if (identities.has(identity)) return null;
      identities.add(identity);
      const reviewerId = `rr-reviewer-${digest(identity)}`;
      const providerKind = reviewAgentExecutionProviderKind(one.agent);
      const seeds = input.providerVoteLanes.filter(
        (lane) => lane.providerKind === providerKind,
      );
      if (seeds.length !== 1) return null;
      const providerVoteIdentityHash = digest(
        canonicalReviewRunReviewerVoteIdentity({
          providerVoteIdentityHash: seeds[0]!.providerVoteIdentityHash,
          reviewerId,
        }),
      );
      const {
        providerIndex: _index,
        invocationId: _invocation,
        attemptId: _attempt,
        operationId: _operation,
        ...authority
      } = one.gateway;
      void _index;
      void _invocation;
      void _attempt;
      void _operation;
      // Full original preparation authority plus exact run/deadline forms the group.
      // Models differ per reviewer; they never duplicate this finite allowance.
      const allocationId = `rr-allocation-${digest(
        canonicalJson([
          "review-run-gateway-allocation-v1",
          input.identity,
          one.deadline,
          authority,
        ]),
      )}`;
      if (!allocations.has(allocationId))
        allocations.set(allocationId, {
          allocationId,
          ...authority,
          ...reviewRunGatewayAllocationPreparationIdentity(
            input.identity,
            allocationId,
          ),
        });
      const capability =
        one.agent.agentKind !== "ocr" && provider.agenticContext
          ? descriptor?.providerCapabilities.find(
              (row) => row.providerKind === providerKind,
            )
          : undefined;
      reviewers.push({
        reviewerId,
        providerIndex,
        providerVoteIdentityHash,
        required: true,
        transport: { kind: "account_gateway", allocationId },
        requestedModel: provider.model,
        ...(provider.reasoningEffort === undefined
          ? {}
          : { reasoningEffort: provider.reasoningEffort }),
        agenticContext: provider.agenticContext,
        fastMode: provider.fastMode,
        agentProfile: one.agent,
        agentProfileDigest: one.agentProfileDigest,
        concurrencyGroupId: allocationId,
        investigationGrant:
          capability && descriptor
            ? {
                reviewerId,
                providerVoteIdentityHash,
                requestedModel: provider.model,
                agentProfileDigest: one.agentProfileDigest,
                descriptor: {
                  ...descriptor,
                  providerCapabilities: [capability],
                },
              }
            : null,
      });
    }
    if (!first) return null;
    if (
      first.contextToolsPlanCanonicalJson &&
      !reviewers.some((reviewer) => reviewer.agentProfile.agentKind === "ocr")
    )
      return { captureDenied: "agent_profile_incompatible" };
    let modelDispatchCapabilities:
      | Record<string, ReviewModelDispatchCapability>
      | undefined;
    if (input.producerRelease.relatedTargetProfile != null) {
      if (!input.producerRelease.modelDispatchProfile)
        return { captureDenied: "agent_profile_unavailable" };
      const profile = parseReviewModelDispatchProfile(
        input.producerRelease.modelDispatchProfile,
      );
      const capabilities = buildV4ModelDispatchCapabilities({
        producer: first.producer,
        effectivePolicyDigest: first.effectivePolicyDigest,
        deadline: first.deadline,
        configuration,
        reviewers,
        allocations: [...allocations.values()],
        profile,
      });
      if (!capabilities) return { captureDenied: "agent_profile_unavailable" };
      modelDispatchCapabilities = capabilities;
    }
    // The per-reviewer capture is V3 only as an internal building block and
    // deliberately has no singular dispatch authority. Bind the primary
    // lifecycle verifier to the final V4 lane, not to an interim route.
    let primaryLifecycle = first.lifecycleVerificationCapability;
    if (modelDispatchCapabilities && primaryLifecycle) {
      const primaryDispatch =
        modelDispatchCapabilities[reviewers[0]!.reviewerId]!;
      const maxOutputTokens = Math.min(
        primaryLifecycle.maxOutputTokens,
        primaryDispatch.maxOutputTokens,
      );
      primaryLifecycle =
        maxOutputTokens < lifecycleVerificationContract.minOutputTokensPerTarget
          ? undefined
          : {
              extensionId: lifecycleVerificationContractV2.extensionId,
              descriptorDigest: lifecycleVerificationDescriptorDigestV2,
              executor: lifecycleVerificationContract.executor,
              version: 2,
              modelTransport: primaryDispatch.transport,
              routeIdentityHash: primaryDispatch.routeIdentityHash,
              protocol: primaryDispatch.wireProtocol,
              providerIndex: primaryDispatch.providerIndex,
              providerKind: reviewAgentExecutionProviderKind(
                reviewers[0]!.agentProfile,
              ),
              model: primaryDispatch.model,
              maxDispatches: lifecycleVerificationContract.maxPackets,
              maxPromptBytes: Math.min(
                primaryLifecycle.maxPromptBytes,
                primaryDispatch.maxRequestBytes,
              ),
              maxResponseBytes: Math.min(
                primaryLifecycle.maxResponseBytes,
                primaryDispatch.maxResponseBytes,
              ),
              maxOutputTokens,
              deadlineMs: primaryLifecycle.deadlineMs,
              attemptBudget: 1,
            };
    }
    const {
      lifecycleVerificationCapability: _lifecycle,
      lifecycleVerificationUnavailableReason: _lifecycleReason,
      modelDispatchCapability: _singularDispatch,
      snapshotVersion: _version,
      agent: _agent,
      agentProfileDigest: _profileDigest,
      gateway: _gateway,
      ...common
    } = first;
    void _lifecycle;
    void _lifecycleReason;
    void _singularDispatch;
    void _version;
    void _agent;
    void _profileDigest;
    void _gateway;
    try {
      return parseReviewRunRuntimeSnapshot(
        canonicalJson({
          ...common,
          ...(primaryLifecycle
            ? { lifecycleVerificationCapability: primaryLifecycle }
            : {}),
          ...(!primaryLifecycle && first.lifecycleVerificationUnavailableReason
            ? {
                lifecycleVerificationUnavailableReason:
                  first.lifecycleVerificationUnavailableReason,
              }
            : !primaryLifecycle && first.lifecycleVerificationCapability
              ? {
                  lifecycleVerificationUnavailableReason:
                    "verification_unavailable",
                }
              : {}),
          snapshotVersion: 4,
          ...(configuration.providerMode
            ? { providerMode: configuration.providerMode }
            : {}),
          primaryReviewerId: reviewers[0]!.reviewerId,
          maxParallelReviewers: configuration.execution.providerMaxParallel,
          inlineMinAgreement: configuration.execution.inlineMinAgreement,
          reviewers,
          allocations: [...allocations.values()],
          ...(modelDispatchCapabilities ? { modelDispatchCapabilities } : {}),
        }),
      );
    } catch {
      return null;
    }
  }

  async isLive(
    input: {
      readonly snapshot: ReviewRunRuntimeSnapshot;
      readonly identity: VerifiedScmRunIdentity;
      readonly now: Date;
    },
    reader: RuntimeReader = this.prisma,
  ): Promise<boolean> {
    const identity = { ...input.identity };
    const snapshot = parseReviewRunRuntimeSnapshot(
      canonicalJson(input.snapshot),
    );
    if (!snapshot) return false;
    const agents =
      snapshot.snapshotVersion === 4
        ? snapshot.reviewers.map((reviewer) => ({
            agent: reviewer.agentProfile,
            digest: reviewer.agentProfileDigest,
          }))
        : [{ agent: snapshot.agent, digest: snapshot.agentProfileDigest }];
    if (
      agents.some(
        ({ agent, digest }) =>
          createHash("sha256").update(canonicalJson(agent)).digest("hex") !==
          digest,
      )
    )
      return false;
    if (
      `sha256:${createHash("sha256").update(snapshot.configurationCanonicalJson).digest("hex")}` !==
      snapshot.effectivePolicyDigest
    )
      return false;
    const configuration = parseReviewConfigurationStrict(
      JSON.parse(snapshot.configurationCanonicalJson),
    );
    if (canonicalJson(configuration) !== snapshot.configurationCanonicalJson)
      return false;
    try {
      const plan = await captureTools(
        configuration,
        identity.workspaceId,
        reader,
      );
      if (
        (plan ? canonicalJson(plan) : undefined) !==
        snapshot.contextToolsPlanCanonicalJson
      )
        return false;
      if (plan) {
        const producer = await reader.producerRelease?.findUnique({
          where: { producerReleaseId: snapshot.producer.producerReleaseId },
          select: {
            state: true,
            actionCommitSha: true,
            runtimeCommitSha: true,
            contextToolsProfile: true,
          },
        });
        if (
          !producer ||
          producer.state !== "registered" ||
          producer.actionCommitSha !== snapshot.producer.actionCommitSha ||
          producer.runtimeCommitSha !== snapshot.producer.runtimeCommitSha ||
          !supportsContextToolsV1(
            parseProducerContextToolsProfile(producer.contextToolsProfile),
          )
        )
          return false;
      }
    } catch {
      return false;
    }
    const gatewayProviders = configuration.providers.filter(
      (provider) => provider.authMode === "codex_account_gateway",
    );
    if (input.now >= new Date(snapshot.deadline)) return false;
    if (snapshot.snapshotVersion === 4) {
      const producer = await reader.producerRelease?.findUnique({
        where: { producerReleaseId: snapshot.producer.producerReleaseId },
        select: {
          state: true,
          actionCommitSha: true,
          runtimeCommitSha: true,
          agentProfilesJson: true,
          reviewerPlanProfile: true,
          relatedTargetProfile: true,
          modelDispatchProfile: true,
        },
      });
      if (
        !producer ||
        producer.state !== "registered" ||
        producer.actionCommitSha !== snapshot.producer.actionCommitSha ||
        producer.runtimeCommitSha !== snapshot.producer.runtimeCommitSha ||
        !producer.agentProfilesJson ||
        !supportsProducerReviewerPlans(
          parseProducerReviewerPlanProfile(producer.reviewerPlanProfile),
        )
      )
        return false;
      try {
        const requiresDispatch = producer.relatedTargetProfile != null;
        if (requiresDispatch !== (snapshot.modelDispatchCapabilities != null))
          return false;
        if (requiresDispatch) {
          parseProducerRelatedTargetProfile(producer.relatedTargetProfile);
          if (producer.modelDispatchProfile == null) return false;
          const expected = buildV4ModelDispatchCapabilities({
            producer: snapshot.producer,
            effectivePolicyDigest: snapshot.effectivePolicyDigest,
            deadline: snapshot.deadline,
            configuration,
            reviewers: snapshot.reviewers,
            allocations: snapshot.allocations,
            profile: parseReviewModelDispatchProfile(
              producer.modelDispatchProfile,
            ),
          });
          if (
            !expected ||
            canonicalJson(expected) !==
              canonicalJson(snapshot.modelDispatchCapabilities)
          )
            return false;
        }
      } catch {
        return false;
      }
      const approved = parseReviewAgentProfiles(
        JSON.parse(producer.agentProfilesJson),
      );
      return agents.every(({ agent }) =>
        approved.some(
          (profile) => canonicalJson(profile) === canonicalJson(agent),
        ),
      );
    }
    if (gatewayProviders.length > 1) return false;
    if (
      snapshot.hosted &&
      !(await confirmOriginalHostedReviewBindingForCompletion({
        reader: reader as HostedReviewBindingReader,
        identity,
        configuration,
        configurationVersion: snapshot.configurationVersion,
        original: snapshot.hosted,
        now: input.now,
      }))
    )
      return false;
    const original = snapshot.gateway;
    if (!original) return gatewayProviders.length === 0;
    // A new lower ceiling revokes an over-budget old grant in exactly this scope.
    // Removing/raising a ceiling never enlarges an already captured finite grant.
    if (
      original.limits.requests !==
      this.cappedRequests(
        identity,
        original.profileRef,
        original.bindingId,
        original.limits.requests,
      )
    )
      return false;
    const provider = configuration.providers[original.providerIndex];
    if (
      gatewayProviders.length !== 1 ||
      provider?.authMode !== "codex_account_gateway" ||
      provider.gatewayBindingId !== original.bindingId ||
      provider.gatewayProfileRef !== original.profileRef
    )
      return false;
    // Keep the original binding lifetime and epoch. A fresh BX2/config/epoch
    // never repairs an old run; Gateway also enforces its actual authority.
    try {
      const live = selectBinding(
        identity.workspaceId,
        original.bindingId,
        await this.accounts.findBinding(
          {
            workspaceId: identity.workspaceId,
            bindingId: original.bindingId,
          },
          reader,
        ),
        this.operatorWorkspaceId,
      );
      const stable = reviewRunGatewayPreparationIdentity(identity);
      return (
        live.connectionId === original.connectionId &&
        live.bindingRevision === original.bindingRevision &&
        live.policyRevision === original.policyRevision &&
        live.policySubject === original.policySubject &&
        live.gatewayAccountRef === original.permittedAccountRef &&
        live.profileRef === original.profileRef &&
        live.expectedAuthorizationEpoch ===
          original.expectedAuthorizationEpoch &&
        stable.invocationId === original.invocationId &&
        stable.attemptId === original.attemptId &&
        stable.operationId === original.operationId
      );
    } catch (error) {
      if (error instanceof ProviderAccountError) return false;
      throw error;
    }
  }

  async isAllocationLive(
    input: {
      readonly snapshot: ReviewRunRuntimeSnapshot;
      readonly allocationId: string;
      readonly identity: VerifiedScmRunIdentity;
      readonly now: Date;
    },
    reader: RuntimeReader = this.prisma,
  ): Promise<boolean> {
    if (input.snapshot.snapshotVersion === 3) return this.isLive(input, reader);
    const snapshot = parseReviewRunRuntimeSnapshot(
      canonicalJson(input.snapshot),
    );
    if (
      !snapshot ||
      snapshot.snapshotVersion !== 4 ||
      input.now >= new Date(snapshot.deadline)
    )
      return false;
    const original = getReviewRunGatewayAllocation(
      snapshot,
      input.allocationId,
    );
    if (
      original.limits.requests !==
      this.cappedRequests(
        input.identity,
        original.profileRef,
        original.bindingId,
        original.limits.requests,
      )
    )
      return false;
    try {
      const live = selectBinding(
        input.identity.workspaceId,
        original.bindingId,
        await this.accounts.findBinding(
          {
            workspaceId: input.identity.workspaceId,
            bindingId: original.bindingId,
          },
          reader,
        ),
        this.operatorWorkspaceId,
      );
      const stable = reviewRunGatewayAllocationPreparationIdentity(
        input.identity,
        original.allocationId,
      );
      return (
        live.connectionId === original.connectionId &&
        live.bindingRevision === original.bindingRevision &&
        live.policyRevision === original.policyRevision &&
        live.policySubject === original.policySubject &&
        live.gatewayAccountRef === original.permittedAccountRef &&
        live.profileRef === original.profileRef &&
        live.expectedAuthorizationEpoch ===
          original.expectedAuthorizationEpoch &&
        stable.invocationId === original.invocationId &&
        stable.attemptId === original.attemptId &&
        stable.operationId === original.operationId
      );
    } catch (error) {
      if (error instanceof ProviderAccountError) return false;
      throw error;
    }
  }

  /** Staged checkout only: caller holds current-scope and allocation selection
   * locks. Request-local native catalog qualification is checked separately.
   * No remote calls and no replica-local admission cache are used here. */
  async matchesStagedCheckout(
    transaction: Prisma.TransactionClient,
    input: {
      snapshot: ReviewRunRuntimeSnapshot;
      identity: VerifiedScmRunIdentity;
      now: Date;
    },
  ): Promise<boolean> {
    const original = input.snapshot;
    if (original.snapshotVersion !== 4) return false;
    try {
      const current = await this.repositories.findRuntimeReviewConfiguration(
        {
          workspaceId: input.identity.workspaceId,
          repositoryId: input.identity.repositoryConnectionId,
        },
        transaction,
      );
      if (
        !current ||
        current.version !== original.configurationVersion ||
        current.workspaceVersion !== original.workspaceConfigurationVersion ||
        current.repositoryVersion !== original.repositoryConfigurationVersion ||
        current.source !== original.configurationSource ||
        current.effectivePolicyDigest !== original.effectivePolicyDigest ||
        canonicalJson(parseReviewConfigurationStrict(current.config)) !==
          original.configurationCanonicalJson ||
        !(await this.isLive(input, transaction))
      )
        return false;
      for (const allocation of original.allocations)
        if (
          !(await this.isAllocationLive(
            { ...input, allocationId: allocation.allocationId },
            transaction,
          ))
        )
          return false;
      return true;
    } catch {
      return false;
    }
  }

  /** Admission and saved-execution reads use the same lock order and private gate. */
  async lockGatewaySelection(
    transaction: Prisma.TransactionClient,
    workspaceId: string,
    snapshot: ReviewRunRuntimeSnapshot,
    allocationId?: string,
  ): Promise<void> {
    const bindings =
      snapshot.snapshotVersion === 4
        ? [
            ...new Set(
              snapshot.allocations
                .filter(
                  (allocation) =>
                    allocationId === undefined ||
                    allocation.allocationId === allocationId,
                )
                .map((allocation) => allocation.bindingId),
            ),
          ].sort()
        : snapshot.gateway
          ? [snapshot.gateway.bindingId]
          : [];
    if (bindings.length)
      await lockProviderAccountBindingUses(
        transaction,
        workspaceId,
        bindings,
        this.personalAccountsEnabled,
      );
  }

  /** Final local check after all admission SQL has settled, before commit. */
  isAdmissionFresh(candidate: ReviewRunAuthorizationCandidate): boolean {
    if (!this.nativePolicySource) return true;
    try {
      const snapshot = parseReviewRunAdmissionSnapshot(
        candidate.runtimeSnapshotCanonicalJson,
      );
      if (!snapshot) return false;
      if (snapshot.snapshotVersion === 3 && !snapshot.gateway) return true;
      const observation = this.nativeAdmissions.get(candidate.authorizationId);
      return (
        observation !== undefined &&
        this.nativePolicySource.isFresh(observation)
      );
    } catch {
      return false;
    }
  }

  /** Called inside the EXISTING serializable row+outbox admission transaction.
   * Parent locks fence inserts even when repository override/default is absent.
   * Connection then binding locks match C1's mutation order and retain pending fences.
   */
  async matchesAdmission(
    transaction: Prisma.TransactionClient,
    candidate: ReviewRunAuthorizationCandidate,
  ): Promise<boolean> {
    const original = parseReviewRunAdmissionSnapshot(
      candidate.runtimeSnapshotCanonicalJson,
    );
    if (!original) return false;
    if (original.producer.producerReleaseId !== candidate.producerReleaseId)
      return false;
    const nativeObservation = this.nativeAdmissions.get(
      candidate.authorizationId,
    );
    const nativeIsFresh = () =>
      !this.nativePolicySource ||
      (nativeObservation !== undefined &&
        this.nativePolicySource.isFresh(nativeObservation));
    if (
      this.nativePolicySource &&
      (original.snapshotVersion === 4 || original.gateway)
    ) {
      if (!nativeIsFresh()) return false;
      const selections =
        original.snapshotVersion === 4
          ? original.allocations
          : [original.gateway!];
      if (
        selections.some(
          (selection) =>
            !nativeObservation!.policy.profiles.some(
              (entry) =>
                entry.profile.profileId === selection.profileRef &&
                gatewayProfileMatchesCapturedNativeContext(
                  entry.profile,
                  selection.nativeContext,
                ),
            ),
        )
      )
        return false;
    }
    let providerApiAuthMode: ProviderApiAuthMode | undefined;
    // The fence replays the original delivery capability, never a fresh caller
    // flag or configuration-only guess. A non-Gateway Skills profile was
    // admitted only through the verified direct provider-API route.
    if (
      original.snapshotVersion === 3 &&
      !original.gateway &&
      original.agent.reviewSkillsVersion === 1 &&
      (!original.modelDispatchCapability ||
        providerApiModeForAuthMode(
          JSON.parse(original.configurationCanonicalJson).providers[0]
            ?.authMode ?? "",
        ) !== undefined)
    ) {
      try {
        providerApiAuthMode = assertProviderApiDirectConfigurationSupported(
          parseReviewConfigurationStrict(
            JSON.parse(original.configurationCanonicalJson),
          ),
        );
      } catch {
        return false;
      }
    }
    const producer = await transaction.producerRelease.findUnique({
      where: { producerReleaseId: candidate.producerReleaseId },
      select: {
        producerReleaseId: true,
        actionCommitSha: true,
        runtimeCommitSha: true,
        agentProfilesJson: true,
        contextToolsProfile: true,
        prDescriptionProfile: true,
        lifecycleVerificationProfile: true,
        modelDispatchProfile: true,
        reviewerPlanProfile: true,
      },
    });
    if (
      !producer ||
      !producer.agentProfilesJson ||
      producer.actionCommitSha !== original.producer.actionCommitSha ||
      producer.runtimeCommitSha !== original.producer.runtimeCommitSha
    )
      return false;
    // Capability-bearing V6 is staged only. Its policy must nevertheless be
    // attested by the locked producer before any future admission can use it.
    // This extra query is V6-only. Deployment still requires migration 000215
    // before the new Prisma client: other producer reads use default selects.
    const rawSnapshot: unknown = JSON.parse(
      candidate.runtimeSnapshotCanonicalJson!,
    );
    if (
      rawSnapshot &&
      typeof rawSnapshot === "object" &&
      Reflect.get(rawSnapshot, "snapshotVersion") === 6 &&
      Object.hasOwn(rawSnapshot, "pairCapability")
    ) {
      const profiles = await transaction.$queryRaw<
        readonly { findingPairProfile: unknown }[]
      >`
        SELECT "findingPairProfile" FROM "ProducerRelease"
        WHERE "producerReleaseId" = ${candidate.producerReleaseId} FOR SHARE`;
      if (
        profiles.length !== 1 ||
        !findingPairSnapshotMatchesProfile(
          candidate.runtimeSnapshotCanonicalJson!,
          profiles[0]!.findingPairProfile,
        )
      )
        return false;
    }
    const workspaceId = candidate.workspaceId;
    const targetKey = `repo:${candidate.repositoryConnectionId}`;
    const owned = await transaction.$queryRaw<readonly { id: string }[]>`
      SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId} FOR UPDATE`;
    if (owned.length !== 1) return false;
    if (original.snapshotVersion === 4 || original.gateway) {
      await this.lockGatewaySelection(transaction, workspaceId, original);
    }
    await transaction.$queryRaw`
      SELECT "id" FROM "ReviewConfiguration"
      WHERE "workspaceId" = ${workspaceId} AND "targetKey" IN (${targetKey}, 'workspace:default')
      ORDER BY "id" FOR UPDATE`;
    try {
      if (original.snapshotVersion === 4) {
        if (
          !supportsProducerReviewerPlans(
            parseProducerReviewerPlanProfile(producer.reviewerPlanProfile),
          )
        )
          return false;
        const current = await this.repositories.findRuntimeReviewConfiguration(
          { workspaceId, repositoryId: candidate.repositoryConnectionId },
          transaction,
        );
        if (
          !current ||
          current.version !== original.configurationVersion ||
          current.workspaceVersion !== original.workspaceConfigurationVersion ||
          current.repositoryVersion !==
            original.repositoryConfigurationVersion ||
          current.source !== original.configurationSource ||
          current.effectivePolicyDigest !== original.effectivePolicyDigest ||
          canonicalJson(parseReviewConfigurationStrict(current.config)) !==
            original.configurationCanonicalJson
        )
          return false;
        if (
          !(await this.isLive(
            { snapshot: original, identity: candidate, now: new Date() },
            transaction,
          ))
        )
          return false;
        for (const allocation of original.allocations) {
          if (
            !(await this.isAllocationLive(
              {
                snapshot: original,
                allocationId: allocation.allocationId,
                identity: candidate,
                now: new Date(),
              },
              transaction,
            ))
          )
            return false;
        }
        return nativeIsFresh();
      }
      const current = await this.capture(
        {
          identity: candidate,
          modelTransport: original.gateway ? "account_gateway" : "provider_api",
          ...(providerApiAuthMode ? { providerApiAuthMode } : {}),
          ...(original.modelDispatchCapability?.transport ===
          "runner_local_anthropic"
            ? { subscriptionAuthMode: "claude-oauth" as const }
            : {}),
          deadline: candidate.maxExpiresAt,
          producerRelease: {
            producerReleaseId: producer.producerReleaseId,
            actionCommitSha: producer.actionCommitSha,
            runtimeCommitSha: producer.runtimeCommitSha,
            ...(producer.modelDispatchProfile == null
              ? {}
              : {
                  modelDispatchProfile: parseReviewModelDispatchProfile(
                    producer.modelDispatchProfile,
                  ),
                }),
            ...(producer.contextToolsProfile == null
              ? {}
              : {
                  contextToolsProfile: parseProducerContextToolsProfile(
                    producer.contextToolsProfile,
                  ),
                }),
            ...(producer.lifecycleVerificationProfile == null
              ? {}
              : {
                  lifecycleVerificationProfile:
                    parseProducerLifecycleVerificationProfile(
                      producer.lifecycleVerificationProfile,
                    ),
                }),
            ...(producer.prDescriptionProfile == null
              ? {}
              : {
                  prDescriptionProfile: parseProducerPrDescriptionProfile(
                    producer.prDescriptionProfile,
                  ),
                }),
            agentProfiles: parseReviewAgentProfiles(
              JSON.parse(producer.agentProfilesJson),
            ),
          },
        },
        transaction,
        undefined,
        nativeObservation,
      );
      return (
        canonicalJson(current) === candidate.runtimeSnapshotCanonicalJson &&
        (!original.gateway || nativeIsFresh())
      );
    } catch (error) {
      if (error instanceof ProviderAccountError) return false;
      throw error;
    }
  }
}

/** One tuple across tokens, authorization IDs, request IDs, offers and settings.
 * The operation ID remains unchanged even if first prepare's outcome is unknown.
 */
export function reviewRunGatewayPreparationIdentity(
  identity: Pick<
    VerifiedScmRunIdentity,
    | "workspaceId"
    | "repositoryConnectionId"
    | "scmRepositoryIdentityId"
    | "sourceRunId"
    | "sourceRunAttempt"
  >,
): Pick<
  ReviewRunGatewaySelection,
  "invocationId" | "attemptId" | "operationId"
> {
  const run = [
    identity.workspaceId,
    identity.repositoryConnectionId,
    identity.scmRepositoryIdentityId,
    identity.sourceRunId,
  ];
  const digest = (purpose: string, tuple: readonly string[]) =>
    `rr-${createHash("sha256")
      .update(canonicalJson(["review-run-gateway-v1", purpose, ...tuple]))
      .digest("hex")}`;
  const attempt = [...run, identity.sourceRunAttempt];
  return {
    invocationId: digest("invocation", run),
    attemptId: digest("attempt", attempt),
    operationId: digest("prepare", attempt),
  };
}

/** Versioned allocation namespace; the exact operation survives restart. */
export function reviewRunGatewayAllocationPreparationIdentity(
  identity: Parameters<typeof reviewRunGatewayPreparationIdentity>[0],
  allocationId: string,
): Pick<
  ReviewRunGatewayAllocation,
  "invocationId" | "attemptId" | "operationId"
> {
  const run = [
    identity.workspaceId,
    identity.repositoryConnectionId,
    identity.scmRepositoryIdentityId,
    identity.sourceRunId,
    allocationId,
  ];
  const digest = (purpose: string, tuple: readonly string[]) =>
    `rr-${createHash("sha256")
      .update(
        canonicalJson(["review-run-gateway-allocation-v2", purpose, ...tuple]),
      )
      .digest("hex")}`;
  const attempt = [...run, identity.sourceRunAttempt];
  return {
    invocationId: digest("invocation", run),
    attemptId: digest("attempt", attempt),
    operationId: digest("prepare", attempt),
  };
}

/** Derive each immutable route from the captured reviewer and release profile. */
export function buildV4ModelDispatchCapabilities(
  input: Readonly<{
    producer: ReviewRunRuntimeSnapshotV3["producer"];
    effectivePolicyDigest: string;
    deadline: string;
    configuration: ReviewConfiguration;
    reviewers: readonly ReviewRunReviewerV4[];
    allocations: readonly ReviewRunGatewayAllocation[];
    profile: ReviewModelDispatchProfile;
  }>,
): Record<string, ReviewModelDispatchCapability> | null {
  const { profile } = input;
  const capacity128 =
    profile.policyVersion ===
      reviewModelDispatchCapacity128Contract.policyVersion ||
    profile.policyVersion ===
      reviewModelDispatchNativeRetryContract.policyVersion;
  const nativeRetry =
    profile.policyVersion ===
    reviewModelDispatchNativeRetryContract.policyVersion;
  const result: Record<string, ReviewModelDispatchCapability> = {};
  for (const reviewer of input.reviewers) {
    const allocation = input.allocations.find(
      (row) => row.allocationId === reviewer.transport.allocationId,
    );
    const provider = input.configuration.providers[reviewer.providerIndex];
    const route = provider && selectReviewModelRoutePolicy(profile, [provider]);
    if (!allocation || !route || route.transport !== "account_gateway")
      return null;
    const bound = {
      version: 1,
      kind: "review-model-dispatch-v4",
      producer: input.producer,
      effectivePolicyDigest: input.effectivePolicyDigest,
      reviewerId: reviewer.reviewerId,
      providerVoteIdentityHash: reviewer.providerVoteIdentityHash,
      agentProfileDigest: reviewer.agentProfileDigest,
      providerIndex: reviewer.providerIndex,
      allocation,
      modelDispatchDescriptorDigest: profile.descriptorDigest,
      modelDispatchLimits: profile.limits,
      transport: route.transport,
      wireProtocol: route.wireProtocol,
      outputTokenLimit: route.outputTokenLimit,
      model: route.model,
      deadline: input.deadline,
    };
    result[reviewer.reviewerId] = parseReviewModelDispatchCapability({
      extensionId: reviewModelDispatchContract.extensionId,
      version: 2,
      ...(capacity128
        ? {
            capacityPolicy:
              reviewModelDispatchCapacity128Contract.capacityPolicy,
          }
        : {}),
      ...(nativeRetry
        ? { retryPolicy: reviewModelDispatchNativeRetryContract.retryPolicy }
        : {}),
      routeIdentityHash: createHash("sha256")
        .update(canonicalJson(bound))
        .digest("hex"),
      transport: "account_gateway",
      wireProtocol: route.wireProtocol,
      outputTokenLimit: route.outputTokenLimit,
      providerIndex: reviewer.providerIndex,
      model: route.model,
      deadline: input.deadline,
      maxRequests: Math.min(
        profile.limits.maxRequests,
        allocation.limits.requests,
      ),
      maxConcurrentRequests: 1,
      maxRequestBytes: Math.min(
        profile.limits.maxRequestBytes,
        allocation.limits.requestBytes,
      ),
      maxResponseBytes: Math.min(
        profile.limits.maxResponseBytes,
        allocation.limits.outputBytes,
      ),
      maxOutputTokens: Math.min(
        profile.limits.maxOutputTokens,
        allocation.limits.tokens,
      ),
    });
  }
  return result;
}

async function captureTools(
  configuration: ReviewConfiguration,
  workspaceId: string,
  reader: RuntimeReader,
): Promise<ContextToolsPlan | undefined> {
  const selected = configuration.contextTools;
  if (!selected || selected.builtinTools.length + selected.mcp.length === 0)
    return undefined;
  if (selected.mcp.length && !reader.reviewContextConnection)
    throw new Error("context_store_unavailable");
  const store = reader.reviewContextConnection
    ? new PrismaContextConnectionStore({
        reviewContextConnection: reader.reviewContextConnection,
      })
    : null;
  const connections = await Promise.all(
    selected.mcp.map(async ({ connection }) => {
      const row = await store!.find(workspaceId, connection);
      if (!row) throw new Error("context_connection_unavailable");
      return row;
    }),
  );
  return captureContextToolsPlan(selected, connections);
}

/** The workflow source, rather than runner input, names every selected GH secret. */
export function assertContextGithubBindings(
  plan: ContextToolsPlan,
  actual: Readonly<Record<string, string>> | undefined,
): void {
  const expected = Object.fromEntries(
    plan.servers.flatMap((server) =>
      Object.entries(server.credentials)
        .filter(([, value]) => value.source === "github-secret")
        .map(([name, value]) => [
          name,
          value.source === "github-secret" ? value.name : "",
        ]),
    ),
  );
  if (canonicalJson(expected) !== canonicalJson(actual ?? {}))
    throw new Error("context_workflow_secret_binding_mismatch");
}
