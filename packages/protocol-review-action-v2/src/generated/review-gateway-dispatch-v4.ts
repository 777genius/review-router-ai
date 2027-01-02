// Generated from shared/src/review-gateway-dispatch-v4.ts. Do not edit.
import {
  parseReviewGatewayDispatchClaimV3,
  type ReviewGatewayDispatchClaimV3,
} from "./review-gateway-dispatch-v3";
import type { FindingPairNormalizationV1 } from "./review-finding-pair-request-v1";

/** V4 binds both exact hops. It is a wire identity, never dispatch authority. */
export type ReviewGatewayDispatchClaimV4 = Readonly<
  Omit<ReviewGatewayDispatchClaimV3, "version"> & {
    version: 4;
    normalization: FindingPairNormalizationV1;
    upstreamRequestEnvelopeHash: string;
    upstreamRequestBytes: number;
  }
>;
export const reviewGatewayDispatchV4IdPrefix = "rr-gateway-v4-";
const extra = [
  "normalization",
  "upstreamRequestEnvelopeHash",
  "upstreamRequestBytes",
] as const;
function fail(): never {
  throw new Error("review_gateway_dispatch_v4_invalid");
}
export function parseReviewGatewayDispatchClaimV4(
  input: unknown,
): ReviewGatewayDispatchClaimV4 {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    (Object.getPrototypeOf(input) !== Object.prototype &&
      Object.getPrototypeOf(input) !== null) ||
    Object.getOwnPropertySymbols(input).length ||
    Object.values(Object.getOwnPropertyDescriptors(input)).some(
      (d) => !d.enumerable || !("value" in d),
    )
  )
    return fail();
  const row = input as Record<string, unknown>;
  if (row.version !== 4 || extra.some((key) => !Object.hasOwn(row, key)))
    return fail();
  const {
    normalization,
    upstreamRequestEnvelopeHash,
    upstreamRequestBytes,
    ...rest
  } = row;
  if (
    (normalization !== "gateway-responses-v1" &&
      normalization !== "codex-subscription-v1") ||
    typeof upstreamRequestEnvelopeHash !== "string" ||
    !/^[a-f0-9]{64}$/.test(upstreamRequestEnvelopeHash) ||
    typeof upstreamRequestBytes !== "number" ||
    !Number.isSafeInteger(upstreamRequestBytes) ||
    upstreamRequestBytes < 1 ||
    upstreamRequestBytes > 16777216
  )
    return fail();
  let base: ReviewGatewayDispatchClaimV3;
  try {
    base = parseReviewGatewayDispatchClaimV3({ ...rest, version: 3 });
  } catch {
    return fail();
  }
  if (
    normalization === "gateway-responses-v1" &&
    (base.providerRequestEnvelopeHash !== upstreamRequestEnvelopeHash ||
      base.requestBytes !== upstreamRequestBytes)
  )
    return fail();
  return Object.freeze({
    ...base,
    version: 4,
    normalization,
    upstreamRequestEnvelopeHash,
    upstreamRequestBytes,
  });
}
/** providerRequestEnvelopeHash/requestBytes bind engine wire; upstream fields
 * bind bytes after relay normalization. Caller must validate both and route. */
export function reviewGatewayDispatchV4Preimage(input: unknown): string {
  const claim = parseReviewGatewayDispatchClaimV4(input);
  return `rr.gateway-dispatch.v4\0${JSON.stringify(Object.fromEntries(Object.entries(claim).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))))}`;
}
