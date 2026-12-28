// Generated from shared/src/review-gateway-dispatch-v3.ts. Do not edit.
/** Immutable request identity. This wire contract is not an authorization. */
export const reviewGatewayDispatchV3IdPrefix = "rr-gateway-";
export type ReviewGatewayDispatchClaimV3 = Readonly<{
  version: 3;
  authorizationId: string;
  producerReleaseId: string;
  executionId: string;
  workSlotId: string;
  leaseId: string;
  fencingToken: string;
  attemptOrdinal: 1;
  requestOrdinal: number;
  reviewerId: string;
  allocationId: string;
  snapshotHash: string;
  staticPlanHash: string;
  headSha: string;
  reviewRevisionHash: string;
  routeIdentityHash: string;
  preparedManifestKey: string;
  providerRequestEnvelopeHash: string;
  requestBytes: number;
  maxOutputTokens: number;
  pairCommitmentHash: string | null;
}>;

const fields = [
  "version",
  "authorizationId",
  "producerReleaseId",
  "executionId",
  "workSlotId",
  "leaseId",
  "fencingToken",
  "attemptOrdinal",
  "requestOrdinal",
  "reviewerId",
  "allocationId",
  "snapshotHash",
  "staticPlanHash",
  "headSha",
  "reviewRevisionHash",
  "routeIdentityHash",
  "preparedManifestKey",
  "providerRequestEnvelopeHash",
  "requestBytes",
  "maxOutputTokens",
  "pairCommitmentHash",
] as const;
const hashes = [
  "snapshotHash",
  "staticPlanHash",
  "reviewRevisionHash",
  "routeIdentityHash",
  "preparedManifestKey",
  "providerRequestEnvelopeHash",
] as const;
function fail(): never {
  throw new Error("review_gateway_dispatch_v3_invalid");
}

/** Strictly validates the wire object. Lease signature and every fact remain
 * subject to current server-side authority and durable fenced admission. */
export function parseReviewGatewayDispatchClaimV3(
  input: unknown,
): ReviewGatewayDispatchClaimV3 {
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
  const row = input as Record<string, unknown>;
  for (const key of ["authorizationId", "producerReleaseId"] as const) {
    const value = row[key];
    if (
      typeof value !== "string" ||
      value.length < 1 ||
      value.length > 255 ||
      value.trim() !== value
    )
      return fail();
  }
  for (const key of ["executionId", "workSlotId", "leaseId"] as const) {
    const value = row[key];
    if (
      typeof value !== "string" ||
      value.length < 1 ||
      value.length > 256 ||
      [...value].some((c) => c.charCodeAt(0) < 32)
    )
      return fail();
  }
  for (const key of ["reviewerId", "allocationId"] as const) {
    const value = row[key];
    if (
      typeof value !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(value)
    )
      return fail();
  }
  for (const key of hashes)
    if (typeof row[key] !== "string" || !/^[a-f0-9]{64}$/.test(row[key]))
      return fail();
  if (
    row.version !== 3 ||
    row.attemptOrdinal !== 1 ||
    typeof row.fencingToken !== "string" ||
    !/^[1-9][0-9]{0,18}$/.test(row.fencingToken) ||
    BigInt(row.fencingToken) > 9223372036854775807n ||
    typeof row.headSha !== "string" ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(row.headSha) ||
    !positive(row.requestOrdinal, 10000) ||
    !positive(row.requestBytes, 16777216) ||
    !positive(row.maxOutputTokens, 32768) ||
    !(
      row.pairCommitmentHash === null ||
      (typeof row.pairCommitmentHash === "string" &&
        /^[a-f0-9]{64}$/.test(row.pairCommitmentHash))
    )
  )
    return fail();
  return Object.freeze({ ...row }) as ReviewGatewayDispatchClaimV3;
}
function positive(value: unknown, max: number): boolean {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= max
  );
}

/** SHA-256 these exact UTF-8 bytes; signature/capability is deliberately separate. */
export function reviewGatewayDispatchV3Preimage(input: unknown): string {
  const claim = parseReviewGatewayDispatchClaimV3(input);
  return `rr.gateway-dispatch.v3\0${JSON.stringify(Object.fromEntries(Object.entries(claim).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))))}`;
}
