import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { acquireCurrentScopeGuards } from "@reviewrouter/platform-db";
import {
  parseReviewFindingPairLeaseManifestV1,
  reviewFindingPairLeaseManifestV1Preimage,
  reviewFindingPairLeaseInvocationV1Preimage,
  reviewFindingPairLeasePlanV1Prefix,
} from "@reviewrouter/shared";
import {
  canonicalJson,
  parseReviewRunRuntimeSnapshot,
  parseReviewRunRuntimeSnapshotV6,
  parseReviewRunRuntimeSnapshotV7,
  getPrimaryReviewRunReviewer,
  getReviewRunGatewayAllocation,
  parseReviewRunGatewayExecutionBinding,
  reviewRunGatewayEpochMatches,
} from "@reviewrouter/features-review-run-control";
import { validateReviewAssignmentManifest } from "@reviewrouter/features-review-executions";
import { validateFindingPairFrozenPlan } from "./review-finding-pair-frozen-plan";
import { validateFindingPairFrozenCapability } from "./review-finding-pair-capability";
const digest = (s: string) => createHash("sha256").update(s).digest("hex");

/** Staged static-manifest verification only; caller must authenticate bearer,
 * hold selection locks first, and retain this transaction for lease admission.
 * It creates neither a lease nor a dispatch and is not exposed on V2 routes. */
export async function validateFindingPairLeaseManifestWithinTransaction(
  tx: Prisma.TransactionClient,
  input: unknown,
  options?: Readonly<{ lockStreamForLease: true }>,
) {
  const fail = (): never => {
    throw new Error("finding_pair_lease_manifest_denied");
  };
  if (
    !tx ||
    typeof tx !== "object" ||
    Reflect.get(tx, "$connect") !== undefined ||
    Reflect.get(tx, "$disconnect") !== undefined ||
    typeof tx.$queryRaw !== "function"
  )
    return fail();
  const manifest = parseReviewFindingPairLeaseManifestV1(input);
  const first = await tx.reviewRunAuthorization.findUnique({
    where: { authorizationId: manifest.authorizationId },
  });
  if (!first) return fail();
  await acquireCurrentScopeGuards(tx, [
    {
      scope: "repository",
      mode: "shared",
      workspaceId: first.workspaceId,
      repositoryId: first.repositoryConnectionId,
    },
  ]);
  await tx.$queryRaw`SELECT "authorizationId" FROM "ReviewRunAuthorization" WHERE "authorizationId" = ${manifest.authorizationId} FOR UPDATE`;
  const auth = await tx.reviewRunAuthorization.findUnique({
    where: { authorizationId: manifest.authorizationId },
  });
  if (
    !auth ||
    auth.workspaceId !== first.workspaceId ||
    auth.repositoryConnectionId !== first.repositoryConnectionId ||
    auth.state !== "active" ||
    !auth.runtimeSnapshotCanonicalJson
  )
    return fail();
  await tx.$queryRaw`SELECT "producerReleaseId" FROM "ProducerRelease" WHERE "producerReleaseId" = ${auth.producerReleaseId} FOR SHARE`;
  if (options?.lockStreamForLease) {
    await tx.$queryRaw`SELECT "activeExecutionId" FROM "ReviewExecutionStreamV2" WHERE "workspaceId" = ${auth.workspaceId} AND "repositoryConnectionId" = ${auth.repositoryConnectionId} AND "scmRepositoryIdentityId" = ${auth.scmRepositoryIdentityId} AND "pullRequestNumber" = ${auth.pullRequestNumber} FOR UPDATE`;
  } else {
    await tx.$queryRaw`SELECT "activeExecutionId" FROM "ReviewExecutionStreamV2" WHERE "workspaceId" = ${auth.workspaceId} AND "repositoryConnectionId" = ${auth.repositoryConnectionId} AND "scmRepositoryIdentityId" = ${auth.scmRepositoryIdentityId} AND "pullRequestNumber" = ${auth.pullRequestNumber} FOR SHARE`;
  }
  await tx.$queryRaw`SELECT "executionId" FROM "ReviewExecutionV2" WHERE "executionId" = ${manifest.executionId} FOR UPDATE`;
  const release = await tx.producerRelease.findUnique({
    where: { producerReleaseId: auth.producerReleaseId },
  });
  const execution = await tx.reviewExecutionV2.findUnique({
    where: { executionId: manifest.executionId },
  });
  const slots = await tx.reviewExecutionWorkSlotV2.findMany({
    where: { executionId: manifest.executionId },
    orderBy: { planOrdinal: "asc" },
  });
  const mutation = await tx.reviewMutationAuthority.findUnique({
    where: {
      scmRepositoryIdentityId_laneKind: {
        scmRepositoryIdentityId: auth.scmRepositoryIdentityId,
        laneKind: "hosted_reviewrouter_app",
      },
    },
  });
  const stream = await tx.reviewExecutionStreamV2.findUnique({
    where: {
      workspaceId_repositoryConnectionId_scmRepositoryIdentityId_pullRequestNumber:
        {
          workspaceId: auth.workspaceId,
          repositoryConnectionId: auth.repositoryConnectionId,
          scmRepositoryIdentityId: auth.scmRepositoryIdentityId,
          pullRequestNumber: auth.pullRequestNumber,
        },
    },
  });
  const [clock] = await tx.$queryRaw<
    readonly { now: Date }[]
  >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
  if (
    !clock ||
    auth.expiresAt <= clock.now ||
    auth.maxExpiresAt <= clock.now ||
    !release ||
    release.state !== "registered" ||
    !mutation ||
    mutation.mode !== "v2_active" ||
    mutation.epoch !== auth.mutationEpoch ||
    !execution ||
    !stream ||
    execution.authorizationId !== auth.authorizationId ||
    execution.producerReleaseId !== auth.producerReleaseId ||
    execution.workspaceId !== auth.workspaceId ||
    execution.repositoryConnectionId !== auth.repositoryConnectionId ||
    execution.scmRepositoryIdentityId !== auth.scmRepositoryIdentityId ||
    execution.pullRequestNumber !== auth.pullRequestNumber ||
    execution.headSha !== auth.headSha ||
    execution.reviewRevisionHash !== auth.reviewRevisionHash ||
    execution.mutationEpoch !== auth.mutationEpoch ||
    execution.executionDeadlineAt <= clock.now ||
    !["planned", "running"].includes(execution.state) ||
    stream.activeExecutionId !== execution.executionId ||
    stream.lastAllocatedGeneration !== execution.generation ||
    stream.currentHeadSha !== auth.headSha ||
    stream.currentReviewRevisionHash !== auth.reviewRevisionHash ||
    !validateFindingPairFrozenPlan(execution, slots) ||
    !validateFindingPairFrozenCapability(auth, release, execution, slots)
  )
    return fail();
  try {
    const v7 = parseReviewRunRuntimeSnapshotV7(
      auth.runtimeSnapshotCanonicalJson,
    );
    const v6 = parseReviewRunRuntimeSnapshotV6(v7.baseSnapshotCanonicalJson);
    const base = parseReviewRunRuntimeSnapshot(v6.baseSnapshotCanonicalJson);
    if (!base || base.snapshotVersion !== 4 || !v6.pairCapability)
      return fail();
    const reviewer = getPrimaryReviewRunReviewer(base);
    const allocation = getReviewRunGatewayAllocation(base, v6.allocationId);
    await tx.$queryRaw`SELECT "authorizationId" FROM "ReviewRunGatewayAllocationExecution" WHERE "authorizationId" = ${auth.authorizationId} AND "allocationId" = ${allocation.allocationId} FOR SHARE`;
    const bindingRow = await tx.reviewRunGatewayAllocationExecution.findUnique({
      where: {
        authorizationId_allocationId: {
          authorizationId: auth.authorizationId,
          allocationId: allocation.allocationId,
        },
      },
    });
    if (!bindingRow || bindingRow.cleanupCompletedAt !== null) return fail();
    const binding = parseReviewRunGatewayExecutionBinding(
      bindingRow.gatewayExecutionCanonicalJson,
    );
    if (
      binding.operationId !== allocation.operationId ||
      binding.accountRef !== allocation.permittedAccountRef ||
      !reviewRunGatewayEpochMatches(
        base,
        binding.authorizationEpoch,
        allocation.allocationId,
      ) ||
      binding.deadline !== base.deadline
    )
      return fail();
    const route = v7.reviewerRoutes.find(
      (item) => item.reviewerId === reviewer.reviewerId,
    );
    const plan = validateReviewAssignmentManifest(
      execution.assignmentManifestJson,
      slots.map((slot) => slot.workSlotId),
    );
    if (plan.manifestVersion !== 3 || !plan.pairPlan || !route) return fail();
    const cap = v6.pairCapability;
    const pairSlot = slots.find(
      (slot) => slot.workSlotId === manifest.workSlotId,
    );
    if (
      !pairSlot ||
      pairSlot.taskKind !== "finding_pair_verification" ||
      pairSlot.required ||
      pairSlot.attemptBudget !== 1 ||
      manifest.producerReleaseId !== auth.producerReleaseId ||
      manifest.workSlotId !== plan.pairPlan.assignment.workSlotId ||
      manifest.reviewerId !== reviewer.reviewerId ||
      manifest.allocationId !== v6.allocationId ||
      route.allocationId !== v6.allocationId ||
      manifest.headSha !== auth.headSha ||
      manifest.reviewRevisionHash !== auth.reviewRevisionHash ||
      manifest.snapshotHash !== digest(auth.runtimeSnapshotCanonicalJson) ||
      manifest.staticPlanHash !== execution.planHash ||
      manifest.assignmentManifestHash !== execution.assignmentManifestHash ||
      manifest.pairPlanHash !==
        digest(
          `${reviewFindingPairLeasePlanV1Prefix}${canonicalJson(plan.pairPlan)}`,
        ) ||
      manifest.capabilityHash !== digest(canonicalJson(cap)) ||
      manifest.providerVoteIdentityHash !== cap.providerVoteIdentityHash ||
      manifest.providerVoteIdentityHash !== pairSlot.providerVoteIdentityHash ||
      manifest.routeIdentityHash !== cap.routeIdentityHash ||
      manifest.routePolicyDigest !== v7.routePolicyDigest ||
      manifest.policyDigest !== cap.policyDigest ||
      manifest.outputSchemaDigest !== cap.outputSchemaDigest ||
      manifest.normalization !== route.normalization ||
      manifest.model !== cap.model ||
      manifest.model !== route.model
    )
      return fail();
    const manifestKey = digest(
      reviewFindingPairLeaseManifestV1Preimage(manifest),
    );
    const providerInvocationKey = digest(
      reviewFindingPairLeaseInvocationV1Preimage(
        manifestKey,
        manifest.providerVoteIdentityHash,
      ),
    );
    const [finalClock] = await tx.$queryRaw<
      readonly { now: Date }[]
    >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
    if (
      !finalClock ||
      auth.expiresAt <= finalClock.now ||
      auth.maxExpiresAt <= finalClock.now ||
      execution.executionDeadlineAt <= finalClock.now
    )
      return fail();
    return Object.freeze({ manifest, manifestKey, providerInvocationKey });
  } catch {
    return fail();
  }
}
