import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  canonicalReviewAssignmentManifestHashPreimage,
  canonicalReviewAssignmentManifestJson,
  canonicalReviewExecutionPlanHashPreimage,
  validateReviewAssignmentManifest,
  type ReviewWorkSlotPlan,
} from "@reviewrouter/features-review-executions";
import { canonicalJson } from "@reviewrouter/features-review-run-control";

/** Composition-level verifier: no new task kind is enabled by this function. */
export function validateFindingPairFrozenPlan(
  execution: Prisma.ReviewExecutionV2GetPayload<Record<string, never>>,
  slots: readonly Prisma.ReviewExecutionWorkSlotV2GetPayload<
    Record<string, never>
  >[],
): boolean {
  try {
    if (
      execution.assignmentManifestVersion !== 3 ||
      !execution.assignmentManifestHash ||
      !execution.assignmentManifestJson ||
      slots.some(
        (slot, index) =>
          slot.executionId !== execution.executionId ||
          slot.planOrdinal !== index,
      )
    )
      return false;
    const manifest = validateReviewAssignmentManifest(
      execution.assignmentManifestJson,
      slots.map((slot) => slot.workSlotId),
    );
    if (
      manifest.manifestVersion !== 3 ||
      !manifest.lifecyclePlan ||
      !manifest.pairPlan
    )
      return false;
    const canonical = canonicalReviewAssignmentManifestJson(manifest);
    const digest = (value: string) =>
      createHash("sha256").update(value).digest("hex");
    if (
      digest(canonicalReviewAssignmentManifestHashPreimage(canonical)) !==
      execution.assignmentManifestHash
    )
      return false;
    for (const assignment of manifest.lifecyclePlan.assignments) {
      const witnesses = manifest.lifecyclePlan.targets
        .filter((target) => assignment.targetIds.includes(target.targetId))
        .sort((a, b) =>
          a.targetId < b.targetId ? -1 : a.targetId > b.targetId ? 1 : 0,
        );
      if (
        digest(canonicalJson(witnesses)) !== assignment.lifecycleTargetSetHash
      )
        return false;
      const slot = slots.find(
        (entry) => entry.workSlotId === assignment.workSlotId,
      );
      if (
        !slot ||
        slot.taskKind !== "lifecycle_revalidation" ||
        slot.providerVoteIdentityHash !==
          manifest.lifecyclePlan.participantRoster[0]?.providerVoteIdentityHash
      )
        return false;
    }
    const assigned = new Set(
      manifest.lifecyclePlan.assignments.map((entry) => entry.workSlotId),
    );
    if (
      slots.some(
        (slot) =>
          slot.taskKind === "lifecycle_revalidation" &&
          !assigned.has(slot.workSlotId),
      )
    )
      return false;
    const pairSlots = slots.filter(
      (slot) => slot.taskKind === "finding_pair_verification",
    );
    if (
      pairSlots.length !== 1 ||
      pairSlots[0]!.workSlotId !== manifest.pairPlan.assignment.workSlotId ||
      pairSlots[0]!.required ||
      pairSlots[0]!.attemptBudget !== 1
    )
      return false;
    const plans = slots.map((slot) => ({
      workSlotId: slot.workSlotId,
      taskKind: slot.taskKind,
      providerKind: slot.providerKind,
      providerVoteIdentityHash: slot.providerVoteIdentityHash,
      shardKey: slot.shardKey,
      required: slot.required,
      attemptBudget: slot.attemptBudget,
      retryPolicyVersion: slot.retryPolicyVersion,
    })) as unknown as readonly ReviewWorkSlotPlan[];
    return (
      digest(
        canonicalReviewExecutionPlanHashPreimage({
          assignmentManifestHash: execution.assignmentManifestHash,
          compatibilityKey: execution.compatibilityKey,
          reviewRevisionHash: execution.reviewRevisionHash,
          workSlots: plans,
        }),
      ) === execution.planHash
    );
  } catch {
    return false;
  }
}
