import type { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { acquireCurrentScopeGuards } from "@reviewrouter/platform-db";
import {
  canonicalizeProviderInvocationManifest,
  providerInvocationIdentityPreimage,
} from "@reviewrouter/features-review-evidence";
import {
  parseReviewRunRuntimeSnapshotV7,
  parseReviewRunRuntimeSnapshotV6,
  parseReviewRunRuntimeSnapshot,
  parseProducerLifecycleVerificationProfile,
  type ReviewRunAuthorization,
} from "@reviewrouter/features-review-run-control";
import { reviewRunAuthorizationToDomain } from "@reviewrouter/features-review-run-control/composition";
import type { ReviewWorkSlotPlan } from "@reviewrouter/features-review-executions";
import { validateFindingPairFrozenPlan } from "./review-finding-pair-frozen-plan";
import { validateFindingPairFrozenCapability } from "./review-finding-pair-capability";
import { assertLifecycleVerificationV3ProjectionPolicy } from "./review-lifecycle-verification";
import { parseManifest } from "./review-action-v2-execution-evidence-validation";

/** Staged plan-policy check on locked persisted facts. Caller must authenticate
 * bearer/lease and acquire scope/selection locks before the authorization row;
 * this function does not grant a claim or dispatch and is not a public route. */
export async function assertStagedV7LifecyclePlanWithinTransaction(
  tx: Prisma.TransactionClient,
  input: Readonly<{
    authorizationId: string;
    executionId: string;
    workSlotId: string;
    leaseId: string;
  }>,
): Promise<void> {
  const fail = (): never => {
    throw new Error("lifecycle_v7_plan_denied");
  };
  if (
    !tx ||
    typeof tx !== "object" ||
    Reflect.get(tx, "$connect") !== undefined ||
    Reflect.get(tx, "$disconnect") !== undefined ||
    typeof tx.$queryRaw !== "function"
  )
    return fail();
  // Capture mutable caller fields before the first wait.
  const { authorizationId, executionId, workSlotId, leaseId } = input;
  const first = await tx.reviewRunAuthorization.findUnique({
    where: { authorizationId },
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
  await tx.$queryRaw`SELECT "authorizationId" FROM "ReviewRunAuthorization" WHERE "authorizationId" = ${authorizationId} FOR UPDATE`;
  const auth = await tx.reviewRunAuthorization.findUnique({
    where: { authorizationId },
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
  await tx.$queryRaw`SELECT "executionId" FROM "ReviewExecutionV2" WHERE "executionId" = ${executionId} FOR UPDATE`;
  await tx.$queryRaw`SELECT "leaseId" FROM "ReviewInvocationLeaseV2" WHERE "leaseId" = ${leaseId} FOR SHARE`;
  const release = await tx.producerRelease.findUnique({
    where: { producerReleaseId: auth.producerReleaseId },
  });
  const execution = await tx.reviewExecutionV2.findUnique({
    where: { executionId },
  });
  const slots = await tx.reviewExecutionWorkSlotV2.findMany({
    where: { executionId },
    orderBy: { planOrdinal: "asc" },
  });
  const lease = await tx.reviewInvocationLeaseV2.findUnique({
    where: { leaseId },
  });
  const [clock] = await tx.$queryRaw<
    readonly { now: Date }[]
  >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
  const selectedSlot = slots.find((slot) => slot.workSlotId === workSlotId);
  if (
    !clock ||
    auth.expiresAt <= clock.now ||
    auth.maxExpiresAt <= clock.now ||
    !release ||
    release.state !== "registered" ||
    !execution ||
    execution.authorizationId !== authorizationId ||
    execution.producerReleaseId !== auth.producerReleaseId ||
    execution.workspaceId !== auth.workspaceId ||
    execution.repositoryConnectionId !== auth.repositoryConnectionId ||
    execution.scmRepositoryIdentityId !== auth.scmRepositoryIdentityId ||
    execution.pullRequestNumber !== auth.pullRequestNumber ||
    execution.headSha !== auth.headSha ||
    execution.reviewRevisionHash !== auth.reviewRevisionHash ||
    execution.mutationEpoch !== auth.mutationEpoch ||
    !lease ||
    lease.authorizationId !== authorizationId ||
    lease.executionId !== executionId ||
    lease.workSlotId !== workSlotId ||
    lease.producerReleaseId !== auth.producerReleaseId ||
    lease.mutationEpoch !== auth.mutationEpoch ||
    lease.reviewRevisionHash !== auth.reviewRevisionHash ||
    lease.executionGeneration !== execution.generation ||
    lease.workspaceId !== auth.workspaceId ||
    lease.repositoryConnectionId !== auth.repositoryConnectionId ||
    lease.scmRepositoryIdentityId !== auth.scmRepositoryIdentityId ||
    lease.pullRequestNumber !== auth.pullRequestNumber ||
    lease.purpose !== "provider_execution" ||
    lease.sourceObservationId !== null ||
    lease.attemptOrdinal !== 1 ||
    lease.state !== "active" ||
    lease.expiresAt <= clock.now ||
    execution.executionDeadlineAt <= clock.now ||
    !["planned", "running"].includes(execution.state) ||
    !selectedSlot ||
    selectedSlot.state !== "leased" ||
    selectedSlot.activeLeaseId !== leaseId ||
    selectedSlot.providerVoteIdentityHash !== lease.providerVoteIdentityHash ||
    !lease.preparedManifestCanonicalJson ||
    !validateFindingPairFrozenPlan(execution, slots) ||
    !validateFindingPairFrozenCapability(auth, release, execution, slots)
  )
    return fail();
  let baseJson: string;
  try {
    const v7 = parseReviewRunRuntimeSnapshotV7(
      auth.runtimeSnapshotCanonicalJson,
    );
    const v6 = parseReviewRunRuntimeSnapshotV6(v7.baseSnapshotCanonicalJson);
    baseJson = v6.baseSnapshotCanonicalJson;
    const base = parseReviewRunRuntimeSnapshot(baseJson);
    if (
      !base ||
      base.snapshotVersion !== 4 ||
      !base.lifecycleVerificationCapability
    )
      return fail();
    const lifecycleProfile = parseProducerLifecycleVerificationProfile(
      release.lifecycleVerificationProfile,
    );
    if (
      lifecycleProfile.extensionId !==
        base.lifecycleVerificationCapability.extensionId ||
      lifecycleProfile.descriptorDigest !==
        base.lifecycleVerificationCapability.descriptorDigest
    )
      return fail();
    const original = reviewRunAuthorizationToDomain(auth);
    const policyAuthorization: Pick<
      ReviewRunAuthorization,
      "runtimeSnapshotCanonicalJson" | "providerVoteLanes"
    > = {
      runtimeSnapshotCanonicalJson: baseJson,
      providerVoteLanes: original.providerVoteLanes,
    };
    const invocation = parseManifest(lease.preparedManifestCanonicalJson);
    const digest = (bytes: Uint8Array) =>
      createHash("sha256").update(bytes).digest("hex");
    const manifestKey = digest(
      canonicalizeProviderInvocationManifest(invocation),
    );
    if (
      lease.preparedManifestKey !== manifestKey ||
      lease.providerInvocationKey !==
        digest(
          providerInvocationIdentityPreimage(
            manifestKey,
            lease.providerVoteIdentityHash,
          ),
        )
    )
      return fail();
    assertLifecycleVerificationV3ProjectionPolicy(
      policyAuthorization,
      slots as unknown as readonly ReviewWorkSlotPlan[],
      execution.assignmentManifestJson,
      workSlotId,
      invocation,
    );
    const [finalClock] = await tx.$queryRaw<
      readonly { now: Date }[]
    >`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "now"`;
    if (
      !finalClock ||
      auth.expiresAt <= finalClock.now ||
      auth.maxExpiresAt <= finalClock.now ||
      execution.executionDeadlineAt <= finalClock.now ||
      lease.expiresAt <= finalClock.now
    )
      return fail();
  } catch {
    return fail();
  }
}
