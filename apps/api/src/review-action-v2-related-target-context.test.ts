import { describe, expect, it } from "vitest";
import { canonicalJson } from "@reviewrouter/features-review-run-control";
import {
  parseRelatedTargetContextV1,
  relatedTargetContextHashV1,
} from "./review-action-v2-related-target-context.js";
const context = {
  version: 1,
  reviewedHeadSha: "a".repeat(40),
  reviewRevisionHash: "b".repeat(64),
  lifecycleStateHash: "c".repeat(64),
  targets: [],
};
const encode = (value: unknown) => canonicalJson(value as never);
describe("related target context v1", () => {
  it("accepts bounded canonical empty context and has stable domain-separated identity", () => {
    const value = encode(context);
    expect(parseRelatedTargetContextV1(value)).toEqual(context);
    expect(relatedTargetContextHashV1(value)).toMatch(/^[a-f0-9]{64}$/);
    expect(relatedTargetContextHashV1(value)).not.toBe(
      relatedTargetContextHashV1(
        encode({ ...context, reviewRevisionHash: "d".repeat(64) }),
      ),
    );
  });
  it("rejects unsupported fields and noncanonical or unbounded context", () => {
    expect(() =>
      parseRelatedTargetContextV1(encode({ ...context, extra: true })),
    ).toThrow();
    expect(() =>
      parseRelatedTargetContextV1(JSON.stringify(context)),
    ).toThrow();
    expect(() => parseRelatedTargetContextV1(" ".repeat(65_537))).toThrow();
  });
});
