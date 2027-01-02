import { describe, expect, it } from "vitest";
import {
  ReviewProviderKind,
  ReviewTaskKind,
  canonicalizeProviderInvocationManifest,
  normalizeProviderInvocationManifest,
  serializeProviderInvocationManifestCanonicalWireJson,
} from "../index";
import { manifest } from "./fixtures";

describe("related target invocation manifest v2", () => {
  it("separates v2 from v1 while preserving the original v1 bytes", () => {
    const v1 = manifest({
      providerKind: ReviewProviderKind.Ocr,
      taskKindSet: [ReviewTaskKind.FindingDiscovery],
    });
    const before = new TextDecoder().decode(
      canonicalizeProviderInvocationManifest(v1),
    );
    const v2 = normalizeProviderInvocationManifest({
      ...v1,
      manifestVersion: 2,
      relatedTargetContextCanonicalJson: '{"targets":[],"version":1}',
    });
    expect(
      new TextDecoder().decode(canonicalizeProviderInvocationManifest(v2)),
    ).toContain("rr.provider-invocation-manifest.v2");
    expect(
      JSON.parse(serializeProviderInvocationManifestCanonicalWireJson(v2))
        .relatedTargetContextCanonicalJson,
    ).toBe('{"targets":[],"version":1}');
    expect(
      new TextDecoder().decode(canonicalizeProviderInvocationManifest(v1)),
    ).toBe(before);
  });
  it("rejects noncanonical contexts, wrong route, and v1 extra fields", () => {
    const v1 = manifest({
      providerKind: ReviewProviderKind.Ocr,
      taskKindSet: [ReviewTaskKind.FindingDiscovery],
    });
    expect(() =>
      normalizeProviderInvocationManifest({
        ...v1,
        manifestVersion: 2,
        relatedTargetContextCanonicalJson: '{ "version": 1 }',
      }),
    ).toThrow("related_target_context_invalid");
    expect(() =>
      normalizeProviderInvocationManifest({
        ...v1,
        manifestVersion: 2,
        providerKind: ReviewProviderKind.Codex,
        relatedTargetContextCanonicalJson: "{}",
      }),
    ).toThrow("related_target_manifest_scope_invalid");
    expect(() =>
      normalizeProviderInvocationManifest({
        ...v1,
        relatedTargetContextCanonicalJson: "{}",
      }),
    ).toThrow("provider_invocation_manifest_unknown_field");
  });
  it("uses a distinct Codex V3 identity without changing OCR V2", () => {
    const base = manifest({ taskKindSet: [ReviewTaskKind.FindingDiscovery] });
    const v2 = normalizeProviderInvocationManifest({
      ...base,
      providerKind: ReviewProviderKind.Ocr,
      manifestVersion: 2,
      relatedTargetContextCanonicalJson: '{"targets":[],"version":1}',
    });
    const before = new TextDecoder().decode(
      canonicalizeProviderInvocationManifest(v2),
    );
    const v3 = normalizeProviderInvocationManifest({
      ...base,
      providerKind: ReviewProviderKind.Codex,
      manifestVersion: 3,
      relatedTargetContextCanonicalJson: '{"targets":[],"version":1}',
    });
    expect(
      new TextDecoder().decode(canonicalizeProviderInvocationManifest(v3)),
    ).toContain("rr.provider-invocation-manifest.v3\0");
    expect(
      new TextDecoder().decode(canonicalizeProviderInvocationManifest(v2)),
    ).toBe(before);
    expect(() =>
      normalizeProviderInvocationManifest({
        ...v3,
        providerKind: ReviewProviderKind.Ocr,
      }),
    ).toThrow("related_target_manifest_scope_invalid");
    expect(() =>
      normalizeProviderInvocationManifest({
        ...v2,
        providerKind: ReviewProviderKind.Codex,
      }),
    ).toThrow("related_target_manifest_scope_invalid");
  });
});
