import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { acquireCurrentScopeGuards } from "@reviewrouter/platform-db";
import {
  mapConfigToRuntimeEnv,
  parseReviewConfigurationStrict,
  providerProfileIdentityKey,
} from "@reviewrouter/features-review-config";
import { assertRuntimeEnvIsNonSecret } from "@reviewrouter/features-review-providers";
import {
  parseReviewGatewayRuntimeConfigV2,
  parseReviewReviewerPlan,
  reviewerPlanContract,
  reviewGatewayPairCapabilityHashPreimage,
  type ReviewGatewayRuntimeConfigV2,
} from "@reviewrouter/shared";
import {
  buildReviewRunReviewerPlan,
  canonicalJson,
  canonicalReviewRunReviewerIdentity,
  canonicalReviewRunReviewerVoteIdentity,
  getPrimaryReviewRunReviewer,
  getReviewRunGatewayAllocation,
  parseReviewAgentProfiles,
  parseReviewRunAdmissionSnapshot,
  parseReviewRunGatewayExecutionBinding,
  parseReviewRunRuntimeSnapshotV6,
  parseProducerReviewerPlanProfile,
  supportsProducerReviewerPlans,
  reviewAgentExecutionProviderKind,
  reviewRunGatewayEpochMatches,
} from "@reviewrouter/features-review-run-control";
import { findingPairSnapshotMatchesProfile } from "./review-finding-pair-capability";

const safeEnv = new Set([
  "REVIEWROUTER_CONFIG_SCHEMA_VERSION",
  "REVIEW_AUTH_MODE",
  "REVIEW_PROVIDERS",
  "REQUIRED_HEALTHY_PROVIDERS",
  "SYNTHESIS_MODEL",
  "PROVIDER_LIMIT",
  "PROVIDER_MAX_PARALLEL",
  "INLINE_MIN_AGREEMENT",
  "INLINE_MAX_COMMENTS",
  "INLINE_MIN_SEVERITY",
  "TARGET_TOKENS_PER_BATCH",
  "FAIL_ON_SEVERITY",
  "CODEX_MODEL",
  "CODEX_REASONING_EFFORT",
  "CODEX_AGENTIC_CONTEXT",
  "CODEX_FAST_MODE",
  "REVIEWROUTER_CLAUDE_AUTH_MODE",
  "CLAUDE_MODEL",
  "CLAUDE_AGENTIC_CONTEXT",
  "UPDATE_PR_DESCRIPTION",
  "REVIEW_ROUTER_REVIEW_INVESTIGATION_RECORDING_ENABLED",
  "REVIEW_ROUTER_REVIEW_INVESTIGATION_SHADOW_ENABLED",
  "REVIEW_ROUTER_REVIEW_INVESTIGATION_CONTEXT_CRITIC_ENABLED",
  "REVIEW_ROUTER_REVIEW_INVESTIGATION_VERIFIED_CLEAN_ENABLED",
  "REVIEW_ROUTER_REVIEW_INVESTIGATION_CROSS_REVISION_REPLAY_ENABLED",
  "REVIEW_ROUTER_REVIEW_INVESTIGATION_PRODUCTION_EFFECTS_ENABLED",
  "RUN_TIMEOUT_SECONDS",
  "REVIEW_OUTPUT_LANGUAGE",
  "REVIEW_ROUTER_GATEWAY_REVIEWER_PROFILES_JSON",
  "REVIEW_ROUTER_REVIEWER_PLAN_JSON",
  "REVIEW_ROUTER_AGENT_PROFILE_JSON",
  "REVIEW_ROUTER_AGENT_PROFILE_DIGEST",
]);
const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");

/** Internal construction from locked persisted facts; NOT bearer verification,
 * current SCM/config/selection admission, a reservation, or permission to
 * emit/dispatch. Key allowlisting and known-pattern checks do not establish
 * that arbitrary model/configuration values are secret-free; a trusted model
 * catalog and value provenance are required before issuance. No public
 * checkout path calls this staged-only function. */
export async function buildStagedGatewayV6RuntimeConfig(
  tx: Prisma.TransactionClient,
  authorizationId: string,
): Promise<ReviewGatewayRuntimeConfigV2 | null> {
  const initial = await tx.reviewRunAuthorization.findUnique({
    where: { authorizationId },
    select: { workspaceId: true, repositoryConnectionId: true },
  });
  if (!initial) return null;
  await acquireCurrentScopeGuards(tx, [
    {
      scope: "repository",
      mode: "shared",
      workspaceId: initial.workspaceId,
      repositoryId: initial.repositoryConnectionId,
    },
  ]);
  await tx.$queryRaw`SELECT "authorizationId" FROM "ReviewRunAuthorization" WHERE "authorizationId" = ${authorizationId} FOR SHARE`;
  const auth = await tx.reviewRunAuthorization.findUnique({
    where: { authorizationId },
  });
  const [clock] = await tx.$queryRaw<
    readonly { now: Date }[]
  >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
  if (
    !auth ||
    !clock ||
    auth.state !== "active" ||
    auth.expiresAt <= clock.now ||
    auth.maxExpiresAt <= clock.now ||
    auth.workspaceId !== initial.workspaceId ||
    auth.repositoryConnectionId !== initial.repositoryConnectionId ||
    !auth.runtimeSnapshotCanonicalJson
  )
    return null;
  await tx.$queryRaw`SELECT "producerReleaseId" FROM "ProducerRelease" WHERE "producerReleaseId" = ${auth.producerReleaseId} FOR SHARE`;
  const producer = await tx.producerRelease.findUnique({
    where: { producerReleaseId: auth.producerReleaseId },
  });
  if (
    !producer ||
    producer.state !== "registered" ||
    !producer.agentProfilesJson ||
    !findingPairSnapshotMatchesProfile(
      auth.runtimeSnapshotCanonicalJson,
      producer.findingPairProfile,
    )
  )
    return null;
  try {
    const staged = parseReviewRunRuntimeSnapshotV6(
      auth.runtimeSnapshotCanonicalJson,
    );
    const base = parseReviewRunAdmissionSnapshot(
      auth.runtimeSnapshotCanonicalJson,
    );
    const mutation = await tx.reviewMutationAuthority.findUnique({
      where: {
        scmRepositoryIdentityId_laneKind: {
          scmRepositoryIdentityId: auth.scmRepositoryIdentityId,
          laneKind: "hosted_reviewrouter_app",
        },
      },
    });
    if (
      !base ||
      base.snapshotVersion !== 4 ||
      !staged.pairCapability ||
      !mutation ||
      mutation.mode !== "v2_active" ||
      mutation.epoch !== auth.mutationEpoch ||
      !supportsProducerReviewerPlans(
        parseProducerReviewerPlanProfile(producer.reviewerPlanProfile),
      ) ||
      base.reviewers.length !== 1 ||
      base.allocations.length !== 1 ||
      base.deadline !== auth.maxExpiresAt.toISOString() ||
      base.producer.producerReleaseId !== producer.producerReleaseId ||
      base.producer.actionCommitSha !== producer.actionCommitSha ||
      base.producer.runtimeCommitSha !== producer.runtimeCommitSha ||
      base.contextToolsPlanCanonicalJson !== undefined ||
      base.prDescriptionCapability !== undefined ||
      base.lifecycleVerificationCapability !== undefined ||
      base.lifecycleVerificationUnavailableReason !== undefined
    )
      return null;
    const reviewer = getPrimaryReviewRunReviewer(base);
    const allocation = getReviewRunGatewayAllocation(
      base,
      reviewer.transport.allocationId,
    );
    const configuration = parseReviewConfigurationStrict(
      JSON.parse(base.configurationCanonicalJson),
    );
    const provider = configuration.providers[reviewer.providerIndex];
    if (
      configuration.updatePrDescription !== false ||
      configuration.providers.length !== 1 ||
      !provider ||
      provider.authMode !== "codex_account_gateway" ||
      provider.gatewayBindingId !== allocation.bindingId ||
      provider.gatewayProfileRef !== allocation.profileRef ||
      provider.model !== reviewer.requestedModel ||
      canonicalJson(configuration) !== base.configurationCanonicalJson ||
      `sha256:${digest(base.configurationCanonicalJson)}` !==
        base.effectivePolicyDigest ||
      digest(canonicalJson(reviewer.agentProfile)) !==
        reviewer.agentProfileDigest ||
      !parseReviewAgentProfiles(JSON.parse(producer.agentProfilesJson)).some(
        (profile) =>
          canonicalJson(profile) === canonicalJson(reviewer.agentProfile),
      )
    )
      return null;
    const profileKey = providerProfileIdentityKey(
      {
        kind: "gateway_binding",
        authMode: "codex_account_gateway",
        bindingId: allocation.bindingId,
        gatewayProfileRef: allocation.profileRef,
      },
      reviewer.requestedModel,
    );
    const reviewerId = `rr-reviewer-${digest(canonicalReviewRunReviewerIdentity({ providerProfileIdentityKey: profileKey, agentProfileRef: reviewer.agentProfile.profileRef, agentProfileDigest: reviewer.agentProfileDigest }))}`;
    const providerKind = reviewAgentExecutionProviderKind(
      reviewer.agentProfile,
    );
    const lanes = Array.isArray(auth.providerVoteLanes)
      ? auth.providerVoteLanes.filter(
          (lane) =>
            lane &&
            typeof lane === "object" &&
            Reflect.get(lane, "providerKind") === providerKind,
        )
      : [];
    const lane = lanes[0];
    const voteSeed =
      lane && typeof lane === "object" && !Array.isArray(lane)
        ? Reflect.get(lane, "providerVoteIdentityHash")
        : undefined;
    if (
      reviewer.reviewerId !== reviewerId ||
      lanes.length !== 1 ||
      !lane ||
      typeof lane !== "object" ||
      Array.isArray(lane) ||
      typeof voteSeed !== "string" ||
      reviewer.providerVoteIdentityHash !==
        digest(
          canonicalReviewRunReviewerVoteIdentity({
            providerVoteIdentityHash: voteSeed,
            reviewerId,
          }),
        )
    )
      return null;
    await tx.$queryRaw`SELECT "allocationId" FROM "ReviewRunGatewayAllocationExecution" WHERE "authorizationId" = ${authorizationId} AND "allocationId" = ${allocation.allocationId} FOR SHARE`;
    const saved = await tx.reviewRunGatewayAllocationExecution.findUnique({
      where: {
        authorizationId_allocationId: {
          authorizationId,
          allocationId: allocation.allocationId,
        },
      },
    });
    if (!saved || saved.cleanupCompletedAt || saved.providerQuotaExhaustedAt)
      return null;
    const binding = parseReviewRunGatewayExecutionBinding(
      saved.gatewayExecutionCanonicalJson,
    );
    if (
      binding.operationId !== allocation.operationId ||
      binding.accountRef !== allocation.permittedAccountRef ||
      binding.deadline !== base.deadline ||
      !reviewRunGatewayEpochMatches(
        base,
        binding.authorizationEpoch,
        allocation.allocationId,
      )
    )
      return null;
    const runtimeEnv = mapConfigToRuntimeEnv(configuration);
    runtimeEnv.REVIEW_ROUTER_GATEWAY_REVIEWER_PROFILES_JSON = canonicalJson({
      [reviewerId]: allocation.profileRef,
    });
    runtimeEnv[reviewerPlanContract.runtimeEnvKey] = canonicalJson(
      parseReviewReviewerPlan(buildReviewRunReviewerPlan(base)),
    );
    runtimeEnv.REVIEW_ROUTER_AGENT_PROFILE_JSON = canonicalJson(
      reviewer.agentProfile,
    );
    runtimeEnv.REVIEW_ROUTER_AGENT_PROFILE_DIGEST = reviewer.agentProfileDigest;
    if (Object.keys(runtimeEnv).some((key) => !safeEnv.has(key))) return null;
    // Defense in depth for one additional known credential shape; this is not
    // a substitute for trusted catalog/value provenance before issuance.
    if (
      Object.values(runtimeEnv).some((value) =>
        /\bAIza[A-Za-z0-9_-]{20,}\b/.test(value),
      )
    )
      return null;
    assertRuntimeEnvIsNonSecret(runtimeEnv);
    const capability = staged.pairCapability;
    const output = parseReviewGatewayRuntimeConfigV2({
      protocolVersion: 2,
      configVersion: base.configurationVersion,
      runtimeEnv,
      gatewayProjection: {
        version: 1,
        snapshotVersion: 6,
        authorizationId,
        producerReleaseId: auth.producerReleaseId,
        mutationEpoch: String(auth.mutationEpoch),
        headSha: auth.headSha,
        reviewRevisionHash: auth.reviewRevisionHash,
        snapshotHash: digest(auth.runtimeSnapshotCanonicalJson),
        deadline: base.deadline,
        primaryReviewerId: reviewerId,
        pairOwnerReviewerId: reviewerId,
        allocations: [
          {
            allocationId: allocation.allocationId,
            totalRequests: staged.totalRequests,
            nonPairMaxRequests: staged.nonPairMaxRequests,
            pairMaxRequests: staged.pairMaxRequests,
            concurrency: allocation.limits.concurrency,
            requestBytes: allocation.limits.requestBytes,
            outputBytes: allocation.limits.outputBytes,
            maxOutputTokens: allocation.limits.tokens,
          },
        ],
        reviewers: [
          {
            reviewerId,
            providerIndex: reviewer.providerIndex,
            providerVoteIdentityHash: reviewer.providerVoteIdentityHash,
            providerKind,
            model: reviewer.requestedModel,
            allocationId: allocation.allocationId,
            routeIdentityHash: capability.routeIdentityHash,
          },
        ],
        pairCapability: capability,
        pairCapabilityHash: digest(
          reviewGatewayPairCapabilityHashPreimage(capability),
        ),
      },
    });
    const [end] = await tx.$queryRaw<
      readonly { now: Date }[]
    >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
    if (!end || auth.expiresAt <= end.now || auth.maxExpiresAt <= end.now)
      return null;
    return Buffer.byteLength(JSON.stringify(output)) <= 131072 ? output : null;
  } catch {
    return null;
  }
}
