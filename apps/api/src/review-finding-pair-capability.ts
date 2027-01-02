import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  canonicalJson,
  parseProducerFindingPairProfile,
  parseReviewRunAdmissionSnapshot,
  parseReviewRunRuntimeSnapshotV6,
  parseReviewRunRuntimeSnapshotV7,
  createReviewRunRuntimeSnapshotV7,
  getPrimaryReviewRunReviewer,
  getReviewRunReviewer,
  getReviewRunGatewayAllocation,
} from "@reviewrouter/features-review-run-control";
import { validateReviewAssignmentManifest } from "@reviewrouter/features-review-executions";

/** Frozen requested route only; the actual selected execution/account/epoch
 * must additionally be checked against the Gateway binding before dispatch. */
export function findingPairRequestedRouteHash(
  baseSnapshotCanonicalJson: string,
): string {
  const base = parseReviewRunAdmissionSnapshot(baseSnapshotCanonicalJson);
  if (!base || base.snapshotVersion !== 4)
    throw new Error("finding_pair_route_invalid");
  const reviewer = getPrimaryReviewRunReviewer(base);
  return createHash("sha256")
    .update("rr.finding-pair-gateway-route.v1\0")
    .update(
      canonicalJson({
        baseSnapshotCanonicalJson,
        primaryReviewerId: reviewer.reviewerId,
        allocationId: reviewer.transport.allocationId,
      }),
    )
    .digest("hex");
}

/** Requested per-reviewer route identity, not proof of a live Gateway
 * session. Derive only from the locked server-owned snapshot and revalidate
 * its selection, producer, account, epoch and limits at admission/forward. */
export function reviewGatewayReviewerRequestedRouteHashV2(
  baseSnapshotCanonicalJson: string,
  reviewerId: string,
): string {
  const base = parseReviewRunAdmissionSnapshot(baseSnapshotCanonicalJson);
  if (
    !base ||
    base.snapshotVersion !== 4 ||
    canonicalJson(base) !== baseSnapshotCanonicalJson
  )
    throw new Error("review_gateway_reviewer_route_invalid");
  const reviewer = getReviewRunReviewer(base, reviewerId);
  const allocation = getReviewRunGatewayAllocation(
    base,
    reviewer.transport.allocationId,
  );
  return createHash("sha256")
    .update("rr.review-gateway-reviewer-route.v2\0")
    .update(
      canonicalJson({
        baseSnapshotCanonicalJson,
        reviewerId: reviewer.reviewerId,
        allocationId: allocation.allocationId,
      }),
    )
    .digest("hex");
}

/** Compare an already validated private V6 envelope with the persisted producer
 * attestation. This does not authorize a Gateway execution. */
export function findingPairSnapshotMatchesProfile(
  snapshotJson: string,
  rawProfile: unknown,
): boolean {
  try {
    const snapshot = parseReviewRunRuntimeSnapshotV6(snapshotJson);
    const capability = snapshot.pairCapability;
    if (!capability) return false;
    const profile = parseProducerFindingPairProfile(rawProfile);
    return (
      capability.extensionId === profile.extensionId &&
      capability.descriptorDigest === profile.descriptorDigest &&
      capability.policyDigest === profile.policyDigest &&
      capability.outputSchemaDigest === profile.outputSchemaDigest &&
      capability.routeIdentityHash ===
        findingPairRequestedRouteHash(snapshot.baseSnapshotCanonicalJson)
    );
  } catch {
    return false;
  }
}

/** Call only under the existing auth, release and execution fence, after the
 * complete manifest/work-slot hash has been validated. No request is authorized. */
export function validateFindingPairFrozenCapability(
  auth: Prisma.ReviewRunAuthorizationGetPayload<Record<string, never>>,
  release: Prisma.ProducerReleaseGetPayload<Record<string, never>>,
  execution: Prisma.ReviewExecutionV2GetPayload<Record<string, never>>,
  slots: readonly Prisma.ReviewExecutionWorkSlotV2GetPayload<
    Record<string, never>
  >[],
): boolean {
  try {
    if (
      !auth.runtimeSnapshotCanonicalJson ||
      auth.producerReleaseId !== release.producerReleaseId ||
      execution.authorizationId !== auth.authorizationId ||
      execution.producerReleaseId !== release.producerReleaseId
    )
      return false;
    const raw: unknown = JSON.parse(auth.runtimeSnapshotCanonicalJson);
    let snapshotJson = auth.runtimeSnapshotCanonicalJson;
    if (
      raw &&
      typeof raw === "object" &&
      Reflect.get(raw, "snapshotVersion") === 7
    ) {
      const v7 = parseReviewRunRuntimeSnapshotV7(snapshotJson);
      if (
        canonicalJson(
          createReviewRunRuntimeSnapshotV7(
            v7.baseSnapshotCanonicalJson,
            release.findingPairProfile,
          ),
        ) !== snapshotJson
      )
        return false;
      snapshotJson = v7.baseSnapshotCanonicalJson;
    }
    const snapshot = parseReviewRunRuntimeSnapshotV6(snapshotJson);
    if (!snapshot.pairCapability) return false;
    const base = parseReviewRunAdmissionSnapshot(snapshotJson);
    if (
      !base ||
      base.snapshotVersion !== 4 ||
      base.producer.producerReleaseId !== release.producerReleaseId ||
      base.producer.actionCommitSha !== release.actionCommitSha ||
      base.producer.runtimeCommitSha !== release.runtimeCommitSha ||
      base.deadline !== auth.maxExpiresAt.toISOString()
    )
      return false;
    const profile = parseProducerFindingPairProfile(
      Reflect.get(release, "findingPairProfile"),
    );
    const capability = snapshot.pairCapability;
    if (!findingPairSnapshotMatchesProfile(snapshotJson, profile)) return false;
    const manifest = validateReviewAssignmentManifest(
      execution.assignmentManifestJson,
      slots.map((slot) => slot.workSlotId),
    );
    if (manifest.manifestVersion !== 3 || !manifest.pairPlan) return false;
    const slot = slots.find(
      (entry) => entry.workSlotId === manifest.pairPlan!.assignment.workSlotId,
    );
    if (
      !slot ||
      slot.taskKind !== "finding_pair_verification" ||
      slot.required ||
      slot.attemptBudget !== 1 ||
      slot.providerKind !== capability.providerKind ||
      slot.providerVoteIdentityHash !== capability.providerVoteIdentityHash ||
      manifest.pairPlan.targets.length > capability.maxPairs
    )
      return false;
    return (
      manifest.pairPlan.capabilityHash ===
        createHash("sha256").update(canonicalJson(capability)).digest("hex") &&
      manifest.pairPlan.descriptorDigest === profile.descriptorDigest &&
      manifest.pairPlan.policyDigest === profile.policyDigest &&
      manifest.pairPlan.outputSchemaDigest === profile.outputSchemaDigest
    );
  } catch {
    return false;
  }
}
