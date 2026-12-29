import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import golden from "./fixtures/review-finding-pair-lease-manifest-v1.golden.json";
import {
  parseReviewFindingPairLeaseManifestV1,
  reviewFindingPairLeaseManifestV1Preimage,
  reviewFindingPairLeaseInvocationV1Preimage,
} from "../review-finding-pair-lease-manifest-v1";
import * as generated from "../../../protocol-review-action-v2/src/generated/review-finding-pair-lease-manifest-v1";
import { normalizeProviderInvocationManifest } from "../../../features/review-evidence/src/domain/provider-invocation-manifest";
import { providerInvocationManifestV1GoldenFixture } from "../../../protocol-review-action-v2/src/generated/provider-invocation-manifest-v1";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
describe("static pair lease manifest v1", () => {
  it.each([
    parseReviewFindingPairLeaseManifestV1,
    generated.parseReviewFindingPairLeaseManifestV1,
  ])("matches the independent fixed preimages", (parse) => {
    const parsed = parse(golden.input);
    const preimage = reviewFindingPairLeaseManifestV1Preimage(parsed);
    expect(preimage).toBe(golden.preimage);
    expect(hash(preimage)).toBe(golden.manifestKey);
    expect(
      reviewFindingPairLeaseInvocationV1Preimage(
        golden.manifestKey,
        parsed.providerVoteIdentityHash,
      ),
    ).toBe(golden.invocationPreimage);
    expect(hash(golden.invocationPreimage)).toBe(golden.providerInvocationKey);
    expect(generated.reviewFindingPairLeaseManifestV1Preimage(parsed)).toBe(
      preimage,
    );
    expect(Object.isFrozen(parsed)).toBe(true);
  });
  it("rejects legacy, dynamic, malformed, and partial identity", () => {
    for (const value of [
      { ...golden.input, version: 2 },
      { ...golden.input, purpose: "provider_execution" },
      { ...golden.input, commitmentHash: "a".repeat(64) },
      { ...golden.input, attemptOrdinal: 2 },
      { ...golden.input, headSha: "a".repeat(64) },
      { ...golden.input, normalization: "other" },
      { ...golden.input, capabilityHash: "A".repeat(64) },
      { ...golden.input, model: "model secret" },
      { ...golden.input, executionId: "\u0000" },
    ])
      expect(() => parseReviewFindingPairLeaseManifestV1(value)).toThrow(
        "finding_pair_lease_manifest_invalid",
      );
    expect(() =>
      normalizeProviderInvocationManifest(golden.input as never),
    ).toThrow();
    expect(() =>
      normalizeProviderInvocationManifest({
        ...providerInvocationManifestV1GoldenFixture.input,
        taskKindSet: ["finding_pair_verification"],
      } as never),
    ).toThrow();
    expect(() =>
      parseReviewFindingPairLeaseManifestV1({
        manifestVersion: 1,
        taskKindSet: ["finding_discovery"],
      }),
    ).toThrow();
    expect(() =>
      parseReviewFindingPairLeaseManifestV1(
        Object.defineProperty({ ...golden.input }, "model", {
          get: () => "model",
          enumerable: true,
        }),
      ),
    ).toThrow();
    expect(() =>
      reviewFindingPairLeaseInvocationV1Preimage(
        "bad",
        golden.input.providerVoteIdentityHash,
      ),
    ).toThrow();
  });
});
