import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import {
  canonicalJson,
  parseReviewRunRuntimeSnapshotV6,
  parseReviewRunRuntimeSnapshotV7,
  parseReviewRunRuntimeSnapshot,
} from "@reviewrouter/features-review-run-control";
import {
  canonicalReviewAssignmentManifestHashPreimage,
  canonicalReviewAssignmentManifestJson,
  canonicalReviewExecutionPlanHashPreimage,
  validateReviewAssignmentManifest,
  type ReviewWorkSlotPlan,
} from "@reviewrouter/features-review-executions";
import {
  findingPairPlanDescriptorDigest,
  reviewFindingPairLeasePlanV1Prefix,
} from "@reviewrouter/shared";
import { lifecycleVerificationCapabilityHash } from "../review-lifecycle-verification";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
/** Disposable V3 plan fixture: no pair lease is seeded. */
export async function stagePairPlanFixture(
  prisma: PrismaClient,
  authorizationId: string,
  executionId: string,
) {
  const auth = await prisma.reviewRunAuthorization.findUniqueOrThrow({
    where: { authorizationId },
  });
  const v7 = parseReviewRunRuntimeSnapshotV7(
    auth.runtimeSnapshotCanonicalJson!,
  );
  const v6 = parseReviewRunRuntimeSnapshotV6(v7.baseSnapshotCanonicalJson);
  const base = parseReviewRunRuntimeSnapshot(v6.baseSnapshotCanonicalJson);
  if (
    !base ||
    base.snapshotVersion !== 4 ||
    !base.lifecycleVerificationCapability ||
    !v6.pairCapability
  )
    throw new Error("bad_test_snapshot");
  await prisma.reviewExecutionWorkSlotV2.updateMany({
    where: { executionId, taskKind: "lifecycle_revalidation" },
    data: {
      providerVoteIdentityHash: v6.pairCapability.providerVoteIdentityHash,
    },
  });
  await prisma.reviewExecutionWorkSlotV2.update({
    where: {
      executionId_workSlotId: { executionId, workSlotId: "lifecycle-1" },
    },
    data: { taskKind: "finding_pair_verification" },
  });
  await prisma.reviewExecutionWorkSlotV2.update({
    where: {
      executionId_workSlotId: { executionId, workSlotId: "lifecycle-3" },
    },
    data: { taskKind: "pr_description" },
  });
  const slots = await prisma.reviewExecutionWorkSlotV2.findMany({
    where: { executionId },
    orderBy: { planOrdinal: "asc" },
  });
  const target = {
    targetId: "target-1",
    threadId: "thread-1",
    fingerprint: "marker-1",
    parentId: "parent-1",
    parentCreatedAt: "2026-10-20T00:00:00.000Z",
    parentUpdatedAt: "2026-10-20T00:00:00.000Z",
    parentBodyHash: hash("body"),
    claimHash: hash("claim"),
    commentStateHash: hash("comments"),
    ledgerWatermark: "0",
    originalPath: "src/a.ts",
    currentPath: "src/a.ts",
    originalLine: 1,
    currentLine: null,
    severity: "major" as const,
    resolutionHistory: {
      historyCut: "2026-10-19T00:00:00.000Z",
      guardVersion: "1",
      state: "no_prior_since_creation" as const,
    },
  };
  const targets = [target];
  const inventoryHash = hash("inventory");
  const cap = v6.pairCapability;
  const capabilityHash = hash(canonicalJson(cap));
  const manifest = validateReviewAssignmentManifest(
    {
      manifestVersion: 3,
      assignments: slots
        .map((slot) => ({
          workSlotId: slot.workSlotId,
          paths: slot.workSlotId === "discovery" ? ["src/a.ts"] : [],
        }))
        .sort((a, b) => a.workSlotId.localeCompare(b.workSlotId)),
      eligiblePaths: ["src/a.ts"],
      uncoveredPaths: [],
      excludedPaths: [],
      lifecyclePlan: {
        version: 1,
        capabilityHash: lifecycleVerificationCapabilityHash(
          base.lifecycleVerificationCapability as never,
        ),
        descriptorDigest: base.lifecycleVerificationCapability.descriptorDigest,
        policyDigest: hash("policy"),
        inventoryHash,
        inventoryCount: 1,
        dispositionCounts: {
          eligible: 1,
          manual: 0,
          unsupported: 0,
          capped: 0,
          unavailable: 0,
          resolved: 0,
        },
        participantRoster: [
          { providerVoteIdentityHash: cap.providerVoteIdentityHash },
        ],
        targets,
        assignments: [
          {
            workSlotId: "lifecycle-2",
            packetHash: hash("packet"),
            targetIds: [target.targetId],
            lifecycleTargetSetHash: hash(canonicalJson(targets)),
            liveLifecycleStateHash: hash("live"),
          },
        ],
      },
      pairPlan: {
        version: 1,
        capabilityHash,
        descriptorDigest: findingPairPlanDescriptorDigest,
        policyDigest: cap.policyDigest,
        outputSchemaDigest: cap.outputSchemaDigest,
        inventoryHash,
        liveLifecycleStateHash: hash("live"),
        targets,
        assignment: { workSlotId: "lifecycle-1", targetIds: [target.targetId] },
      },
    },
    slots.map((slot) => slot.workSlotId),
  );
  if (manifest.manifestVersion !== 3 || !manifest.pairPlan)
    throw new Error("bad_test_plan");
  const assignmentManifestHash = hash(
    canonicalReviewAssignmentManifestHashPreimage(
      canonicalReviewAssignmentManifestJson(manifest),
    ),
  );
  const execution = await prisma.reviewExecutionV2.findUniqueOrThrow({
    where: { executionId },
  });
  const workSlots = slots.map(
    ({
      workSlotId,
      taskKind,
      providerKind,
      providerVoteIdentityHash,
      shardKey,
      required,
      attemptBudget,
      retryPolicyVersion,
    }) => ({
      workSlotId,
      taskKind,
      providerKind,
      providerVoteIdentityHash,
      shardKey,
      required,
      attemptBudget,
      retryPolicyVersion,
    }),
  ) as unknown as readonly ReviewWorkSlotPlan[];
  const planHash = hash(
    canonicalReviewExecutionPlanHashPreimage({
      assignmentManifestHash,
      compatibilityKey: execution.compatibilityKey,
      reviewRevisionHash: execution.reviewRevisionHash,
      workSlots,
    }),
  );
  await prisma.reviewExecutionV2.update({
    where: { executionId },
    data: {
      assignmentManifestVersion: 3,
      assignmentManifestHash,
      assignmentManifestJson: manifest,
      planHash,
    },
  });
  return {
    version: 1 as const,
    purpose: "finding_pair_verification" as const,
    authorizationId,
    producerReleaseId: auth.producerReleaseId,
    executionId,
    workSlotId: "lifecycle-1",
    reviewerId: base.primaryReviewerId,
    allocationId: v6.allocationId,
    headSha: auth.headSha,
    reviewRevisionHash: auth.reviewRevisionHash,
    snapshotHash: hash(auth.runtimeSnapshotCanonicalJson!),
    staticPlanHash: planHash,
    assignmentManifestHash,
    pairPlanHash: hash(
      `${reviewFindingPairLeasePlanV1Prefix}${canonicalJson(manifest.pairPlan)}`,
    ),
    capabilityHash,
    providerVoteIdentityHash: cap.providerVoteIdentityHash,
    routeIdentityHash: cap.routeIdentityHash,
    routePolicyDigest: v7.routePolicyDigest,
    policyDigest: cap.policyDigest,
    outputSchemaDigest: cap.outputSchemaDigest,
    normalization: "gateway-responses-v1" as const,
    model: cap.model,
    requestBuilderVersion: 1 as const,
    attemptOrdinal: 1 as const,
  };
}

/** Test-only persisted accepted discovery; the source lease itself was created
 * and released by the production store. The raw evidence attachment here is
 * a fixture, not an exercise of the observation-ingestion path. */
export async function stageAcceptedDiscoveryFixture(
  prisma: PrismaClient,
  claim: {
    authorizationId: string;
    executionId: string;
    leaseId: string;
    fencingToken: bigint;
    preparedManifestKey: string;
    providerInvocationKey: string;
  },
) {
  const auth = await prisma.reviewRunAuthorization.findUniqueOrThrow({
    where: { authorizationId: claim.authorizationId },
  });
  const execution = await prisma.reviewExecutionV2.findUniqueOrThrow({
    where: { executionId: claim.executionId },
  });
  const slot = await prisma.reviewExecutionWorkSlotV2.findUniqueOrThrow({
    where: {
      executionId_workSlotId: {
        executionId: claim.executionId,
        workSlotId: "discovery",
      },
    },
  });
  const observationId = `${claim.leaseId}-observation`;
  const observationRefId = `${claim.leaseId}-ref`;
  const payload = {
    payloadVersion: 2,
    normalizedFindings: [],
    normalizedLifecycleRevalidations: [],
    safeUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
  };
  const payloadHash = hash(canonicalJson(payload));
  const byteCount = Buffer.byteLength(canonicalJson(payload));
  const now = new Date();
  await prisma.reviewEvidenceObservation.create({
    data: {
      observationId,
      workspaceId: auth.workspaceId,
      repositoryConnectionId: auth.repositoryConnectionId,
      scmRepositoryIdentityId: auth.scmRepositoryIdentityId,
      pullRequestNumber: auth.pullRequestNumber,
      manifestKey: claim.preparedManifestKey,
      providerInvocationKey: claim.providerInvocationKey,
      providerVoteIdentityHash: slot.providerVoteIdentityHash,
      manifestVersion: 1,
      providerKind: slot.providerKind,
      requestedModel: "model-0",
      actualModel: "model-0",
      providerRuntimeVersion: "fixture",
      taskKindSet: ["finding_discovery"],
      producerReleaseId: auth.producerReleaseId,
      selectedProtocolVersion: auth.selectedProtocolVersion,
      trustedCapabilityProfile: "fixture",
      executionProfile: "prompt_only_envelope_v1",
      trustDomain: "trusted_managed",
      authorizationScopeHash: hash("scope"),
      sourceBaseSha: auth.baseSha,
      sourceMergeBaseSha: auth.mergeBaseSha,
      sourceHeadSha: auth.headSha,
      sourceReviewRevisionHash: auth.reviewRevisionHash,
      sourcePlanHash: execution.planHash,
      sourceExecutionId: claim.executionId,
      sourceWorkSlotId: "discovery",
      sourceAuthorizationId: auth.authorizationId,
      evidenceWriteSafetyDecisionHash: hash("safety"),
      sourceRunId: auth.sourceRunId,
      sourceRunAttempt: auth.sourceRunAttempt,
      attemptId: claim.leaseId.replace("-lease-0", "-attempt-0"),
      sourceLeaseId: claim.leaseId,
      sourceFencingToken: claim.fencingToken,
      payloadJson: payload,
      payloadHash,
      byteCount,
      findingCount: 0,
      qualityFlagsJson: [],
      transportAttemptCount: 1,
      createdAt: now,
      reuseExpiresAt: new Date(now.getTime() + 60000),
      retainUntil: new Date(now.getTime() + 120000),
    },
  });
  await prisma.reviewExecutionObservationRefV2.create({
    data: {
      observationRefId,
      executionId: claim.executionId,
      workSlotId: "discovery",
      providerInvocationKey: claim.providerInvocationKey,
      observationId,
      providerVoteIdentityHash: slot.providerVoteIdentityHash,
      attachmentKind: "fresh_lease",
      eligibilityPolicyVersion: "fixture",
      sourceExecutionId: claim.executionId,
      sourceLeaseId: claim.leaseId,
      sourceFencingToken: claim.fencingToken,
      payloadHash,
      byteCount,
      findingCount: 0,
      attachedAt: now,
    },
  });
  await prisma.reviewExecutionWorkSlotV2.update({
    where: {
      executionId_workSlotId: {
        executionId: claim.executionId,
        workSlotId: "discovery",
      },
    },
    data: {
      state: "satisfied",
      activeLeaseId: null,
      acceptedObservationRefId: observationRefId,
    },
  });
  return { observationId, observationRefId };
}
