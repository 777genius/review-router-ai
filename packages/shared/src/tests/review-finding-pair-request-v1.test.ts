import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import fixture from "./fixtures/review-finding-pair-request-v1.golden.json";
import {
  buildFindingPairRequestV1,
  findingPairRequestPolicyV1,
  findingPairRequestPolicyDigestV1,
  findingPairResponseSchemaV1,
  findingPairResponseSchemaDigestV1,
} from "../review-finding-pair-request-v1";
import { buildFindingPairRequestV1 as generated } from "../../../protocol-review-action-v2/src/generated/review-finding-pair-request-v1";
const sha = (value: string | Uint8Array) =>
  createHash("sha256").update(value).digest("hex");
describe("finding pair request v1", () => {
  it("pins exact policy and schema bytes", () => {
    expect(sha(findingPairRequestPolicyV1)).toBe(
      findingPairRequestPolicyDigestV1,
    );
    expect(sha(findingPairResponseSchemaV1)).toBe(
      findingPairResponseSchemaDigestV1,
    );
    expect(fixture.policyDigest).toBe(findingPairRequestPolicyDigestV1);
    expect(fixture.schemaDigest).toBe(findingPairResponseSchemaDigestV1);
  });
  it.each(fixture.cases)(
    "preserves exact $input.normalization bytes",
    (golden) => {
      for (const build of [buildFindingPairRequestV1, generated]) {
        const result = build(golden.input);
        expect(new TextDecoder().decode(result.engineWireBytes)).toBe(
          golden.engineWire,
        );
        expect(new TextDecoder().decode(result.upstreamWireBytes)).toBe(
          golden.upstreamWire,
        );
        expect(sha(result.engineWireBytes)).toBe(golden.engineWireSha256);
        expect(sha(result.upstreamWireBytes)).toBe(golden.upstreamWireSha256);
        expect(result.outputTokenCap).toBe(golden.outputTokenCap);
      }
    },
  );
  it("rejects changed shapes, duplicates and over-budget without truncating", () => {
    const sample = fixture.cases[0]!.input;
    expect(() =>
      buildFindingPairRequestV1({ ...sample, untrusted: true }),
    ).toThrow();
    expect(() =>
      buildFindingPairRequestV1({ ...sample, normalization: "unknown" }),
    ).toThrow();
    expect(() =>
      buildFindingPairRequestV1({ ...sample, maxPromptBytes: 32 }),
    ).toThrow();
    expect(() =>
      buildFindingPairRequestV1({
        ...sample,
        pairs: [sample.pairs[0], sample.pairs[0]],
      }),
    ).toThrow();
    expect(() =>
      buildFindingPairRequestV1({
        ...sample,
        pairs: [{ ...sample.pairs[0], findingIndex: -0 }],
      }),
    ).toThrow();
    const getter = {
      ...sample,
      get model() {
        throw new Error("must_not_invoke");
      },
    };
    expect(() => buildFindingPairRequestV1(getter)).toThrow(
      "finding_pair_request_invalid",
    );
  });
});
