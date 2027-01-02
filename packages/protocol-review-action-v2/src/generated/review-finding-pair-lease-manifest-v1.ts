// Generated from shared/src/review-finding-pair-lease-manifest-v1.ts. Do not edit.
/** Static pair-lease identity. Parsing this value grants no authorization or
 * permission to dispatch. The dynamic commitment is created only after the
 * lease and must be bound by the later dispatch claim. */
/** Pair plan hash is SHA-256 of this prefix followed by the validated V3
 * pairPlan encoded as canonical sorted-key JSON, without whitespace. */
export const reviewFindingPairLeasePlanV1Prefix =
  "rr.finding-pair-lease-plan.v1\0";
export type ReviewFindingPairLeaseManifestV1 = Readonly<{
  version: 1;
  purpose: "finding_pair_verification";
  authorizationId: string;
  producerReleaseId: string;
  executionId: string;
  workSlotId: string;
  reviewerId: string;
  allocationId: string;
  headSha: string;
  reviewRevisionHash: string;
  snapshotHash: string;
  staticPlanHash: string;
  assignmentManifestHash: string;
  pairPlanHash: string;
  capabilityHash: string;
  providerVoteIdentityHash: string;
  routeIdentityHash: string;
  routePolicyDigest: string;
  policyDigest: string;
  outputSchemaDigest: string;
  normalization: "gateway-responses-v1" | "codex-subscription-v1";
  model: string;
  requestBuilderVersion: 1;
  attemptOrdinal: 1;
}>;
const fields = [
  "version",
  "purpose",
  "authorizationId",
  "producerReleaseId",
  "executionId",
  "workSlotId",
  "reviewerId",
  "allocationId",
  "headSha",
  "reviewRevisionHash",
  "snapshotHash",
  "staticPlanHash",
  "assignmentManifestHash",
  "pairPlanHash",
  "capabilityHash",
  "providerVoteIdentityHash",
  "routeIdentityHash",
  "routePolicyDigest",
  "policyDigest",
  "outputSchemaDigest",
  "normalization",
  "model",
  "requestBuilderVersion",
  "attemptOrdinal",
] as const;
const hashes = [
  "reviewRevisionHash",
  "snapshotHash",
  "staticPlanHash",
  "assignmentManifestHash",
  "pairPlanHash",
  "capabilityHash",
  "providerVoteIdentityHash",
  "routeIdentityHash",
  "routePolicyDigest",
  "policyDigest",
  "outputSchemaDigest",
] as const;
function fail(): never {
  throw new Error("finding_pair_lease_manifest_invalid");
}
export function parseReviewFindingPairLeaseManifestV1(
  input: unknown,
): ReviewFindingPairLeaseManifestV1 {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    (Object.getPrototypeOf(input) !== Object.prototype &&
      Object.getPrototypeOf(input) !== null) ||
    Object.getOwnPropertySymbols(input).length ||
    Object.getOwnPropertyNames(input).length !== fields.length ||
    Object.values(Object.getOwnPropertyDescriptors(input)).some(
      (d) => !d.enumerable || !("value" in d),
    ) ||
    fields.some((key) => !Object.hasOwn(input, key))
  )
    return fail();
  const value = input as Record<string, unknown>;
  if (
    value.version !== 1 ||
    value.purpose !== "finding_pair_verification" ||
    value.attemptOrdinal !== 1 ||
    value.requestBuilderVersion !== 1 ||
    (value.normalization !== "gateway-responses-v1" &&
      value.normalization !== "codex-subscription-v1")
  )
    return fail();
  for (const key of ["authorizationId", "producerReleaseId"] as const) {
    const s = value[key];
    if (
      typeof s !== "string" ||
      !s.length ||
      s.length > 255 ||
      s.trim() !== s ||
      /[\u0000-\u001f\u007f]/.test(s)
    )
      return fail();
  }
  for (const key of ["executionId", "workSlotId"] as const) {
    const s = value[key];
    if (
      typeof s !== "string" ||
      !s.length ||
      s.length > 256 ||
      /[\u0000-\u001f\u007f]/.test(s)
    )
      return fail();
  }
  for (const key of ["reviewerId", "allocationId"] as const)
    if (
      typeof value[key] !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(value[key] as string)
    )
      return fail();
  for (const key of hashes)
    if (
      typeof value[key] !== "string" ||
      !/^[a-f0-9]{64}$/.test(value[key] as string)
    )
      return fail();
  if (
    typeof value.headSha !== "string" ||
    !/^[a-f0-9]{40}$/.test(value.headSha) ||
    typeof value.model !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(value.model)
  )
    return fail();
  return Object.freeze({ ...value }) as ReviewFindingPairLeaseManifestV1;
}
/** Hash the exact UTF-8 preimage; no runtime lease or commitment is implied. */
export function reviewFindingPairLeaseManifestV1Preimage(
  input: unknown,
): string {
  const manifest = parseReviewFindingPairLeaseManifestV1(input);
  return `rr.finding-pair-lease-manifest.v1\0${JSON.stringify(Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))))}`;
}
export function reviewFindingPairLeaseInvocationV1Preimage(
  manifestKey: string,
  voteHash: string,
): string {
  if (!/^[a-f0-9]{64}$/.test(manifestKey) || !/^[a-f0-9]{64}$/.test(voteHash))
    return fail();
  return `rr.finding-pair-lease-invocation.v1\0${manifestKey}\0${voteHash}`;
}
