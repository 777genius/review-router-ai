// Generated from shared/src/review-gateway-dispatch-v5.ts. Do not edit.
import {
  parseReviewGatewayDispatchClaimV4,
  type ReviewGatewayDispatchClaimV4,
} from "./review-gateway-dispatch-v4";

/** Identity only. The server derives role, route and limits from locked facts.
 * V5 permits normal discovery retries; it does not itself authorize any call. */
export type ReviewGatewayDispatchClaimV5 = Readonly<
  Omit<ReviewGatewayDispatchClaimV4, "version" | "attemptOrdinal"> & {
    version: 5;
    attemptOrdinal: number;
  }
>;
export const reviewGatewayDispatchV5IdPrefix = "rr-gateway-v5-";
const maximumExecutionAttempts = 32;
function fail(): never {
  throw new Error("review_gateway_dispatch_v5_invalid");
}

export function parseReviewGatewayDispatchClaimV5(
  input: unknown,
): ReviewGatewayDispatchClaimV5 {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    (Object.getPrototypeOf(input) !== Object.prototype &&
      Object.getPrototypeOf(input) !== null) ||
    Object.getOwnPropertySymbols(input).length ||
    Object.values(Object.getOwnPropertyDescriptors(input)).some(
      (descriptor) => !descriptor.enumerable || !("value" in descriptor),
    )
  )
    return fail();
  const row = input as Record<string, unknown>;
  if (
    row.version !== 5 ||
    typeof row.attemptOrdinal !== "number" ||
    !Number.isSafeInteger(row.attemptOrdinal) ||
    row.attemptOrdinal < 1 ||
    row.attemptOrdinal > maximumExecutionAttempts
  )
    return fail();
  for (const key of [
    "requestOrdinal",
    "requestBytes",
    "upstreamRequestBytes",
    "maxOutputTokens",
  ] as const) {
    const value = row[key];
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
      return fail();
  }
  if (
    row.normalization === "gateway-responses-v1" &&
    row.requestBytes !== row.upstreamRequestBytes
  )
    return fail();
  try {
    // Reuse V4's exact keys, identifiers, hashes, route and transport checks;
    // V5's independently checked numeric values are not constrained by V4's
    // legacy per-contract request/token limits. Actual admission caps them.
    const checked = parseReviewGatewayDispatchClaimV4({
      ...row,
      version: 4,
      attemptOrdinal: 1,
      requestOrdinal: 1,
      requestBytes: 1,
      upstreamRequestBytes: 1,
      maxOutputTokens: 1,
    });
    return Object.freeze({
      ...checked,
      version: 5,
      attemptOrdinal: row.attemptOrdinal,
      requestOrdinal: row.requestOrdinal as number,
      requestBytes: row.requestBytes as number,
      upstreamRequestBytes: row.upstreamRequestBytes as number,
      maxOutputTokens: row.maxOutputTokens as number,
    });
  } catch {
    return fail();
  }
}

/** Domain-separated canonical UTF-8 preimage; not an authority proof. */
export function reviewGatewayDispatchV5Preimage(input: unknown): string {
  const claim = parseReviewGatewayDispatchClaimV5(input);
  return `rr.gateway-dispatch.v5\0${JSON.stringify(Object.fromEntries(Object.entries(claim).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))))}`;
}
