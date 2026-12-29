import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import fixture from "./fixtures/review-gateway-checkout-v2.golden.json";
import {
  parseReviewGatewayCheckoutProjectionV1,
  parseReviewGatewayRuntimeConfigV2,
  parseReviewGatewayScmCheckoutV2,
  reviewGatewayPairCapabilityHashPreimage,
} from "../review-gateway-checkout-v2";
import {
  parseReviewGatewayCheckoutProjectionV1 as generatedProjection,
  parseReviewGatewayRuntimeConfigV2 as generatedRuntime,
  reviewGatewayPairCapabilityHashPreimage as generatedPreimage,
} from "../../../protocol-review-action-v2/src/generated/review-gateway-checkout-v2";

describe("account gateway checkout V2 staged wire", () => {
  it("matches generated multi-reviewer, shared and distinct allocation golden", () => {
    expect(parseReviewGatewayCheckoutProjectionV1(fixture.projection)).toEqual(
      fixture.projection,
    );
    expect(generatedProjection(fixture.projection)).toEqual(fixture.projection);
    expect(parseReviewGatewayRuntimeConfigV2(fixture.runtimeConfig)).toEqual(
      fixture.runtimeConfig,
    );
    expect(generatedRuntime(fixture.runtimeConfig)).toEqual(
      fixture.runtimeConfig,
    );
    const preimage = reviewGatewayPairCapabilityHashPreimage(
      fixture.projection.pairCapability,
    );
    expect(generatedPreimage(fixture.projection.pairCapability)).toBe(preimage);
    expect(createHash("sha256").update(preimage).digest("hex")).toBe(
      fixture.projection.pairCapabilityHash,
    );
    // Syntax is not authority: a caller must compare the authenticated digest.
    expect(
      parseReviewGatewayCheckoutProjectionV1({
        ...fixture.projection,
        pairCapabilityHash: "0".repeat(64),
      }),
    ).toBeTruthy();
  });
  it("rejects malformed ownership, allocation budgets, lane mapping and unknown versions", () => {
    const p = fixture.projection;
    for (const candidate of [
      { ...p, extra: true },
      { ...p, version: 2 },
      { ...p, snapshotVersion: 4 },
      { ...p, mutationEpoch: "0" },
      { ...p, headSha: "a".repeat(64) },
      { ...p, primaryReviewerId: "foreign" },
      { ...p, primaryReviewerId: "reviewer-1" },
      { ...p, pairOwnerReviewerId: "reviewer-1" },
      { ...p, allocations: [p.allocations[0], p.allocations[0]] },
      {
        ...p,
        allocations: [
          { ...p.allocations[0], nonPairMaxRequests: 8 },
          p.allocations[1],
        ],
      },
      {
        ...p,
        allocations: [
          { ...p.allocations[0], concurrency: 9 },
          p.allocations[1],
        ],
      },
      {
        ...p,
        reviewers: [
          p.reviewers[0],
          { ...p.reviewers[1], allocationId: "foreign" },
        ],
      },
      {
        ...p,
        reviewers: [
          p.reviewers[0],
          {
            ...p.reviewers[1],
            providerVoteIdentityHash: p.reviewers[0]!.providerVoteIdentityHash,
          },
        ],
      },
      {
        ...p,
        pairCapability: {
          ...p.pairCapability,
          routeIdentityHash: "2".repeat(64),
        },
      },
      {
        ...p,
        pairCapability: { ...p.pairCapability, modelTransport: "hosted_pool" },
      },
    ])
      expect(() => parseReviewGatewayCheckoutProjectionV1(candidate)).toThrow();
    const sparse = [...p.reviewers];
    delete sparse[1];
    expect(() =>
      parseReviewGatewayCheckoutProjectionV1({ ...p, reviewers: sparse }),
    ).toThrow();
    expect(() =>
      parseReviewGatewayRuntimeConfigV2({
        ...fixture.runtimeConfig,
        protocolVersion: 1,
      }),
    ).toThrow();
    expect(() =>
      parseReviewGatewayRuntimeConfigV2({
        ...fixture.runtimeConfig,
        unknown: true,
      }),
    ).toThrow();
  });
  it("strictly validates the GitHub wrapper without widening the legacy token rules", () => {
    const checkout = {
      protocolVersion: 2,
      repository: "owner/repo",
      headSha: fixture.projection.headSha,
      token: "test-token_1",
      expiresAt: "2026-12-30T00:00:00.000Z",
      permissions: { contents: "read", pullRequests: "read" },
      runtimeConfig: fixture.runtimeConfig,
    };
    expect(parseReviewGatewayScmCheckoutV2(checkout)).toEqual(checkout);
    for (const changed of [
      { ...checkout, protocolVersion: 1 },
      { ...checkout, repository: "owner/repo/other" },
      { ...checkout, repository: `${"a".repeat(101)}/${"b".repeat(100)}` },
      { ...checkout, token: "token with spaces" },
      { ...checkout, headSha: "b".repeat(40) },
      { ...checkout, permissions: { contents: "write", pullRequests: "read" } },
    ])
      expect(() => parseReviewGatewayScmCheckoutV2(changed)).toThrow();
  });
  it("captures and freezes all nested parsed metadata", () => {
    const input = structuredClone(fixture.runtimeConfig);
    const captured = parseReviewGatewayRuntimeConfigV2(input);
    input.gatewayProjection.reviewers[0]!.model = "changed";
    input.gatewayProjection.allocations[0]!.totalRequests = 1;
    input.gatewayProjection.pairCapability.policyDigest = "0".repeat(64);
    input.runtimeEnv.REVIEW_PROVIDERS = "changed";
    expect(captured.gatewayProjection.reviewers[0]!.model).toBe(
      "fixture-model",
    );
    expect(captured.gatewayProjection.allocations[0]!.totalRequests).toBe(8);
    expect(captured.gatewayProjection.pairCapability.policyDigest).toBe(
      fixture.projection.pairCapability.policyDigest,
    );
    expect(captured.runtimeEnv.REVIEW_PROVIDERS).toBe("codex");
    expect(Object.isFrozen(captured.gatewayProjection.reviewers[0])).toBe(true);
    expect(Object.isFrozen(captured.gatewayProjection.allocations)).toBe(true);
    expect(Object.isFrozen(captured.gatewayProjection.pairCapability)).toBe(
      true,
    );
  });
  it("does not claim that syntactically valid runtime environment keys are safe to emit", () => {
    const parsed = parseReviewGatewayRuntimeConfigV2({
      ...fixture.runtimeConfig,
      runtimeEnv: { API_KEY: "synthetic-test-value" },
    });
    expect(parsed.runtimeEnv.API_KEY).toBe("synthetic-test-value");
    // The future authenticated server emitter must enforce its own allowlist.
  });
});
