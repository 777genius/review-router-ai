import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import fixture from "./fixtures/review-gateway-dispatch-v4.golden.json";
import v3 from "./fixtures/review-gateway-dispatch-v3.golden.json";
import {
  parseReviewGatewayDispatchClaimV4,
  reviewGatewayDispatchV4Preimage,
} from "../review-gateway-dispatch-v4";
import { reviewGatewayDispatchV4Preimage as generated } from "../../../protocol-review-action-v2/src/generated/review-gateway-dispatch-v4";
import { reviewGatewayDispatchV3Preimage } from "../review-gateway-dispatch-v3";

describe("gateway dispatch v4 two-hop identity", () => {
  it.each(fixture)(
    "binds exact $claim.normalization engine and upstream bytes",
    (golden) => {
      expect(reviewGatewayDispatchV4Preimage(golden.claim)).toBe(
        golden.preimage,
      );
      expect(generated(golden.claim)).toBe(golden.preimage);
      expect(createHash("sha256").update(golden.preimage).digest("hex")).toBe(
        golden.sha256,
      );
    },
  );
  it("leaves V3 bytes unchanged and rejects malformed or inconsistent V4", () => {
    expect(reviewGatewayDispatchV3Preimage(v3.claim)).toBe(v3.preimage);
    const a = fixture[0]!.claim;
    for (const value of [
      { ...a, extra: 1 },
      { ...a, normalization: "client-guessed" },
      { ...a, upstreamRequestBytes: 0 },
      { ...a, upstreamRequestEnvelopeHash: "z".repeat(64) },
      { ...a, upstreamRequestBytes: a.requestBytes + 1 },
      { ...a, upstreamRequestEnvelopeHash: "a".repeat(64) },
      { ...a, attemptOrdinal: 2 },
    ])
      expect(() => parseReviewGatewayDispatchClaimV4(value)).toThrow(
        "review_gateway_dispatch_v4_invalid",
      );
    const getter = { ...a };
    Object.defineProperty(getter, "normalization", {
      enumerable: true,
      get() {
        throw new Error("must_not_run");
      },
    });
    expect(() => parseReviewGatewayDispatchClaimV4(getter)).toThrow(
      "review_gateway_dispatch_v4_invalid",
    );
  });
  it("binds each new field in the preimage", () => {
    const a = fixture[1]!.claim,
      original = reviewGatewayDispatchV4Preimage(a);
    expect(
      reviewGatewayDispatchV4Preimage({
        ...a,
        upstreamRequestEnvelopeHash: "a".repeat(64),
      }),
    ).not.toBe(original);
    expect(
      reviewGatewayDispatchV4Preimage({
        ...a,
        upstreamRequestBytes: a.upstreamRequestBytes + 1,
      }),
    ).not.toBe(original);
  });
});
