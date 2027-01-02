import { describe, expect, it } from "vitest";
import {
  normalizeProviderInvocationManifestV2,
  canonicalizeProviderInvocationManifestV2,
  providerInvocationManifestV2GoldenFixture,
} from "../generated/provider-invocation-manifest-v2.js";
import {
  canonicalizeProviderInvocationManifest,
  normalizeProviderInvocationManifest,
} from "../../../features/review-evidence/src/domain/provider-invocation-manifest.js";

describe("related target manifest v2 canonicalizer", () => {
  it("matches the server canonical preimage", () => {
    const input = providerInvocationManifestV2GoldenFixture.input;
    expect(canonicalizeProviderInvocationManifestV2(input)).toEqual(
      canonicalizeProviderInvocationManifest(input),
    );
  });
  it("rejects noncanonical and oversized UTF-8 contexts in both implementations", () => {
    const input = providerInvocationManifestV2GoldenFixture.input;
    for (const context of [
      '{ "version": 1 }',
      JSON.stringify({ value: "Я".repeat(33000) }),
    ]) {
      const candidate = {
        ...input,
        relatedTargetContextCanonicalJson: context,
      };
      expect(() => normalizeProviderInvocationManifestV2(candidate)).toThrow();
      expect(() => normalizeProviderInvocationManifest(candidate)).toThrow();
    }
  });
});
