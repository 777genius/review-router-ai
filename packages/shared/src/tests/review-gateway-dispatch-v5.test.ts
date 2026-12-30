import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import fixture from "./fixtures/review-gateway-dispatch-v5.golden.json";
import legacy from "./fixtures/review-gateway-dispatch-v4.golden.json";
import {
  parseReviewGatewayDispatchClaimV5,
  reviewGatewayDispatchV5Preimage,
} from "../review-gateway-dispatch-v5";
import {
  parseReviewGatewayDispatchClaimV4,
  reviewGatewayDispatchV4Preimage,
} from "../review-gateway-dispatch-v4";
import { reviewGatewayDispatchV5Preimage as generated } from "../../../protocol-review-action-v2/src/generated/review-gateway-dispatch-v5";

describe("gateway dispatch v5", () => {
  it.each(fixture)("preserves exact $claim.normalization bytes", (golden) => {
    expect(reviewGatewayDispatchV5Preimage(golden.claim)).toBe(golden.preimage);
    expect(generated(golden.claim)).toBe(golden.preimage);
    expect(createHash("sha256").update(golden.preimage).digest("hex")).toBe(
      golden.sha256,
    );
  });
  it("keeps V4 byte compatibility and rejects malformed V5", () => {
    expect(reviewGatewayDispatchV4Preimage(legacy[0]!.claim)).toBe(
      legacy[0]!.preimage,
    );
    expect(() => parseReviewGatewayDispatchClaimV5(legacy[0]!.claim)).toThrow();
    expect(() =>
      parseReviewGatewayDispatchClaimV4(fixture[0]!.claim),
    ).toThrow();
    const a = fixture[0]!.claim;
    for (const value of [
      { ...a, attemptOrdinal: 0 },
      { ...a, attemptOrdinal: 33 },
      { ...a, attemptOrdinal: 1.5 },
      { ...a, requestOrdinal: 0 },
      { ...a, requestOrdinal: Number.MAX_SAFE_INTEGER + 1 },
      { ...a, maxOutputTokens: 0 },
      { ...a, requestBytes: -1 },
      { ...a, upstreamRequestBytes: a.requestBytes + 1 },
      { ...a, upstreamRequestEnvelopeHash: "a".repeat(64) },
      { ...a, extra: 1 },
    ])
      expect(() => parseReviewGatewayDispatchClaimV5(value)).toThrow(
        "review_gateway_dispatch_v5_invalid",
      );
    const getter = { ...a };
    Object.defineProperty(getter, "attemptOrdinal", {
      enumerable: true,
      get() {
        throw new Error("must_not_run");
      },
    });
    expect(() => parseReviewGatewayDispatchClaimV5(getter)).toThrow(
      "review_gateway_dispatch_v5_invalid",
    );
  });
  it("binds retries and supports finite safe limits beyond V4 caps", () => {
    const a = fixture[0]!.claim;
    const max = Number.MAX_SAFE_INTEGER;
    expect(
      parseReviewGatewayDispatchClaimV5({
        ...a,
        requestOrdinal: max,
        requestBytes: max,
        upstreamRequestBytes: max,
        maxOutputTokens: max,
      }),
    ).toMatchObject({ requestOrdinal: max, requestBytes: max });
    expect(
      reviewGatewayDispatchV5Preimage({ ...a, attemptOrdinal: 1 }),
    ).not.toBe(reviewGatewayDispatchV5Preimage(a));
  });
});
