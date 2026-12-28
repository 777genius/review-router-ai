import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import fixture from "./fixtures/review-gateway-dispatch-v3.golden.json";
import {
  parseReviewGatewayDispatchClaimV3,
  reviewGatewayDispatchV3Preimage,
} from "../review-gateway-dispatch-v3";
import { reviewGatewayDispatchV3Preimage as generatedPreimage } from "../../../protocol-review-action-v2/src/generated/review-gateway-dispatch-v3";

describe("gateway dispatch V3 immutable wire identity", () => {
  it("matches the shared cross-repository golden", () => {
    expect(reviewGatewayDispatchV3Preimage(fixture.claim)).toBe(
      fixture.preimage,
    );
    expect(generatedPreimage(fixture.claim)).toBe(fixture.preimage);
    expect(createHash("sha256").update(fixture.preimage).digest("hex")).toBe(
      fixture.sha256,
    );
  });
  it("rejects unknown fields, invalid bounds and ambiguous objects", () => {
    for (const value of [
      { ...fixture.claim, unexpected: 1 },
      { ...fixture.claim, requestOrdinal: 0 },
      { ...fixture.claim, attemptOrdinal: 2 },
      { ...fixture.claim, fencingToken: "9223372036854775808" },
      { ...fixture.claim, pairCommitmentHash: "not-a-hash" },
      { ...fixture.claim, headSha: "A".repeat(40) },
      { ...fixture.claim, requestBytes: 16777217 },
      { ...fixture.claim, headSha: "a".repeat(41) },
      { ...fixture.claim, executionId: "x".repeat(257) },
      { ...fixture.claim, workSlotId: "x\ny" },
      { ...fixture.claim, authorizationId: "x".repeat(256) },
      { ...fixture.claim, reviewerId: "x".repeat(161) },
    ])
      expect(() => parseReviewGatewayDispatchClaimV3(value)).toThrow(
        "review_gateway_dispatch_v3_invalid",
      );
    const accessor = { ...fixture.claim };
    Object.defineProperty(accessor, "leaseId", {
      get: () => "lease-1",
      enumerable: true,
    });
    expect(() => parseReviewGatewayDispatchClaimV3(accessor)).toThrow();
  });
  it("accepts the existing identifier bounds and both supported Git SHA lengths", () => {
    expect(
      parseReviewGatewayDispatchClaimV3({
        ...fixture.claim,
        authorizationId: "a".repeat(255),
        producerReleaseId: "b".repeat(255),
        executionId: "🧪".repeat(128),
        workSlotId: "x".repeat(256),
        leaseId: "y".repeat(256),
        reviewerId: "r".repeat(160),
        allocationId: "a".repeat(160),
        headSha: "f".repeat(64),
      }),
    ).toMatchObject({ headSha: "f".repeat(64) });
  });
  it("binds every immutable scalar to the request preimage", () => {
    const pairs: readonly [string, unknown][] = [
      ["authorizationId", "auth-2"],
      ["producerReleaseId", "release-2"],
      ["executionId", "exec-2"],
      ["workSlotId", "slot-2"],
      ["leaseId", "lease-2"],
      ["fencingToken", "8"],
      ["requestOrdinal", 3],
      ["reviewerId", "reviewer-2"],
      ["allocationId", "allocation-2"],
      ["snapshotHash", "2".repeat(64)],
      ["staticPlanHash", "2".repeat(64)],
      ["headSha", "2".repeat(40)],
      ["reviewRevisionHash", "2".repeat(64)],
      ["routeIdentityHash", "2".repeat(64)],
      ["preparedManifestKey", "2".repeat(64)],
      ["providerRequestEnvelopeHash", "2".repeat(64)],
      ["requestBytes", 513],
      ["maxOutputTokens", 1025],
      ["pairCommitmentHash", "2".repeat(64)],
    ];
    for (const [key, value] of pairs)
      expect(
        reviewGatewayDispatchV3Preimage({ ...fixture.claim, [key]: value }),
      ).not.toBe(fixture.preimage);
  });
});
