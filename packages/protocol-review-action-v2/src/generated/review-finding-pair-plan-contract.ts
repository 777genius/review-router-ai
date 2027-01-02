// Generated from shared/src/review-finding-pair-plan-contract.ts. Do not edit.
import {
  isReviewModelTransport,
  isReviewModelWireProtocol,
  reviewModelWireProtocolMatchesTransport,
  type ReviewModelTransport,
  type ReviewModelWireProtocol,
} from "./review-model-dispatch-contract";
import type { ReviewLifecycleTargetWitness } from "./review-lifecycle-assignment-plan";

/** A descriptor, never authorization or reservation of a model request. */
export const findingPairPlanContract = Object.freeze({
  extensionId: "finding-pair-verification.v1",
  version: 1,
  executor: "rr_bounded_finding_pair_verifier.v1",
  promptVersion: "finding-pair-verification-prompt.v1",
  maxDispatches: 1,
  attemptBudget: 1,
  maxPairs: 8,
  maxPromptBytes: 98304,
  maxResponseBytes: 32768,
  maxOutputTokens: 4096,
  deadlineMs: 60000,
} as const);
/** SHA-256 of canonical JSON for findingPairPlanContract. */
export const findingPairPlanDescriptorDigest =
  "sha256:ff8eec6a34a79c31558c559298f772582669a74aa6879b1a3defc726885d850d";
export type FindingPairCapabilityV1 = Readonly<{
  extensionId: typeof findingPairPlanContract.extensionId;
  version: 1;
  descriptorDigest: string;
  executor: typeof findingPairPlanContract.executor;
  providerIndex: number;
  providerKind: string;
  providerVoteIdentityHash: string;
  model: string;
  modelTransport: ReviewModelTransport;
  protocol: ReviewModelWireProtocol;
  routeIdentityHash: string;
  maxDispatches: 1;
  attemptBudget: 1;
  maxPairs: number;
  maxPromptBytes: number;
  maxResponseBytes: number;
  maxOutputTokens: number;
  deadlineMs: number;
  promptVersion: typeof findingPairPlanContract.promptVersion;
  outputSchemaDigest: string;
  policyDigest: string;
}>;
/** Lifecycle parser validates the complete witness schema before this contract. */
export type FindingPairWitness = ReviewLifecycleTargetWitness;
export type FindingPairPlanV1 = Readonly<{
  version: 1;
  capabilityHash: string;
  descriptorDigest: string;
  policyDigest: string;
  outputSchemaDigest: string;
  inventoryHash: string;
  liveLifecycleStateHash: string;
  targets: readonly FindingPairWitness[];
  assignment: Readonly<{ workSlotId: string; targetIds: readonly string[] }>;
}>;
export type FindingPairLifecyclePlan = Readonly<{
  inventoryHash: string;
  targets: readonly FindingPairWitness[];
  assignments: readonly Readonly<{
    workSlotId: string;
    targetIds: readonly string[];
    liveLifecycleStateHash: string;
  }>[];
}>;
export type FindingPairFileAssignment = Readonly<{
  workSlotId: string;
  paths: readonly string[];
}>;
const hex = /^[a-f0-9]{64}$/u;
function fail(): never {
  throw new Error("finding_pair_plan_invalid");
}
function object(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function exact(v: Record<string, unknown>, keys: readonly string[]): void {
  if (
    Object.keys(v).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(v, key))
  )
    fail();
}
function text(v: unknown, max: number): v is string {
  return (
    typeof v === "string" &&
    v.length > 0 &&
    v.length <= max &&
    !v.includes("\0")
  );
}
function hash(v: unknown): v is string {
  return typeof v === "string" && hex.test(v);
}
function positive(v: unknown, max: number): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= max;
}
function canonical(v: unknown, seen = new Set<object>(), depth = 0): string {
  if (depth > 64) return fail();
  if (v === null || typeof v === "boolean" || typeof v === "string")
    return JSON.stringify(v);
  if (typeof v === "number" && Number.isFinite(v) && !Object.is(v, -0))
    return JSON.stringify(v);
  if (typeof v !== "object" || v === null || seen.has(v)) return fail();
  seen.add(v);
  try {
    if (Array.isArray(v)) {
      const keys = Object.keys(v);
      if (
        Object.getOwnPropertySymbols(v).length ||
        Object.getOwnPropertyNames(v).length !== v.length + 1 ||
        keys.length !== v.length ||
        keys.some(
          (key, i) =>
            key !== String(i) ||
            !("value" in Object.getOwnPropertyDescriptor(v, key)!),
        )
      )
        return fail();
      return `[${v.map((item) => canonical(item, seen, depth + 1)).join(",")}]`;
    }
    if (object(v)) {
      const prototype = Object.getPrototypeOf(v);
      if (
        (prototype !== Object.prototype && prototype !== null) ||
        Object.getOwnPropertySymbols(v).length ||
        Object.values(Object.getOwnPropertyDescriptors(v)).some(
          (descriptor) => !descriptor.enumerable || !("value" in descriptor),
        )
      )
        return fail();
      return `{${Object.keys(v)
        .sort()
        .map(
          (key) =>
            `${JSON.stringify(key)}:${canonical(v[key], seen, depth + 1)}`,
        )
        .join(",")}}`;
    }
  } finally {
    seen.delete(v);
  }
  return fail();
}
/** Only structural parse: the control plane must separately verify captured
 * authority, model/route and reserved budget before any dispatch. */
export function parseFindingPairCapabilityV1(
  value: unknown,
): FindingPairCapabilityV1 {
  if (!object(value)) return fail();
  exact(value, [
    "extensionId",
    "version",
    "descriptorDigest",
    "executor",
    "providerIndex",
    "providerKind",
    "providerVoteIdentityHash",
    "model",
    "modelTransport",
    "protocol",
    "routeIdentityHash",
    "maxDispatches",
    "attemptBudget",
    "maxPairs",
    "maxPromptBytes",
    "maxResponseBytes",
    "maxOutputTokens",
    "deadlineMs",
    "promptVersion",
    "outputSchemaDigest",
    "policyDigest",
  ]);
  if (
    value.extensionId !== findingPairPlanContract.extensionId ||
    value.version !== 1 ||
    value.descriptorDigest !== findingPairPlanDescriptorDigest ||
    value.executor !== findingPairPlanContract.executor ||
    typeof value.providerIndex !== "number" ||
    !Number.isSafeInteger(value.providerIndex) ||
    value.providerIndex < 0 ||
    value.providerIndex > 15 ||
    !text(value.providerKind, 64) ||
    !hash(value.providerVoteIdentityHash) ||
    !text(value.model, 256) ||
    !value.model.trim() ||
    !isReviewModelTransport(value.modelTransport) ||
    !isReviewModelWireProtocol(value.protocol) ||
    !reviewModelWireProtocolMatchesTransport(
      value.modelTransport,
      value.protocol,
    ) ||
    !hash(value.routeIdentityHash) ||
    value.maxDispatches !== 1 ||
    value.attemptBudget !== 1 ||
    !positive(value.maxPairs, findingPairPlanContract.maxPairs) ||
    !positive(value.maxPromptBytes, findingPairPlanContract.maxPromptBytes) ||
    !positive(
      value.maxResponseBytes,
      findingPairPlanContract.maxResponseBytes,
    ) ||
    !positive(value.maxOutputTokens, findingPairPlanContract.maxOutputTokens) ||
    !positive(value.deadlineMs, findingPairPlanContract.deadlineMs) ||
    value.promptVersion !== findingPairPlanContract.promptVersion ||
    !hash(value.outputSchemaDigest) ||
    !hash(value.policyDigest)
  )
    fail();
  return Object.freeze({ ...value }) as FindingPairCapabilityV1;
}
/** Requires a previously validated lifecycle plan. It verifies an exact
 * witness subset; server admission separately recomputes witness hashes. */
export function parseFindingPairPlanV1(
  value: unknown,
  lifecycle: FindingPairLifecyclePlan,
  assignments: readonly FindingPairFileAssignment[],
  knownWorkSlotIds: readonly string[],
): FindingPairPlanV1 {
  if (!object(value)) return fail();
  exact(value, [
    "version",
    "capabilityHash",
    "descriptorDigest",
    "policyDigest",
    "outputSchemaDigest",
    "inventoryHash",
    "liveLifecycleStateHash",
    "targets",
    "assignment",
  ]);
  if (
    value.version !== 1 ||
    !hash(value.capabilityHash) ||
    value.descriptorDigest !== findingPairPlanDescriptorDigest ||
    !hash(value.policyDigest) ||
    !hash(value.outputSchemaDigest) ||
    !hash(value.inventoryHash) ||
    value.inventoryHash !== lifecycle.inventoryHash ||
    !hash(value.liveLifecycleStateHash) ||
    !Array.isArray(value.targets) ||
    value.targets.length < 1 ||
    value.targets.length > findingPairPlanContract.maxPairs ||
    !object(value.assignment)
  )
    fail();
  exact(value.assignment, ["workSlotId", "targetIds"]);
  const workSlotId = value.assignment.workSlotId,
    targetIds = value.assignment.targetIds;
  if (
    !text(workSlotId, 4096) ||
    !knownWorkSlotIds.includes(workSlotId) ||
    !assignments.some(
      (entry) => entry.workSlotId === workSlotId && entry.paths.length === 0,
    ) ||
    lifecycle.assignments.some((entry) => entry.workSlotId === workSlotId) ||
    !Array.isArray(targetIds) ||
    targetIds.length !== value.targets.length
  )
    fail();
  let previous = "";
  for (let i = 0; i < value.targets.length; i++) {
    const target = value.targets[i],
      id = targetIds[i];
    if (
      !object(target) ||
      !text(target.targetId, 4096) ||
      !text(id, 4096) ||
      id !== target.targetId ||
      (i > 0 && previous >= id)
    )
      fail();
    previous = id;
    const frozen = lifecycle.targets.filter(
      (witness) => witness.targetId === id,
    );
    const owners = lifecycle.assignments.filter((entry) =>
      entry.targetIds.includes(id),
    );
    if (
      frozen.length !== 1 ||
      canonical(frozen[0]) !== canonical(target) ||
      owners.length !== 1 ||
      owners[0]!.liveLifecycleStateHash !== value.liveLifecycleStateHash
    )
      fail();
  }
  return JSON.parse(JSON.stringify(value)) as FindingPairPlanV1;
}
