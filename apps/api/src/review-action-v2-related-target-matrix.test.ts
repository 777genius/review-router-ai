import { describe, expect, it } from "vitest";
import { assertRelatedTargetMatrixMatchesPayload } from "./review-action-v2-execution-evidence-validation.js";
const payload =
  '{"normalizedFindings":[{"relatedTargetComparisons":[{"targetId":"rrt_0123456789abcdef","verdict":"same"}]},{"title":"kept"}]}';
const contextHash = "a".repeat(64);
describe("related-target wire binding", () => {
  it("accepts exact comparison wire while retaining missing verdict for later blocking", () => {
    expect(() =>
      assertRelatedTargetMatrixMatchesPayload(payload, contextHash, [
        { targetId: "rrt_0123456789abcdef", verdict: "same", findingIndex: 0 },
      ]),
    ).not.toThrow();
  });
  it("rejects changing the target, verdict or finding index", () => {
    for (const row of [
      { findingIndex: 1, targetId: "rrt_0123456789abcdef", verdict: "same" },
      {
        findingIndex: 0,
        targetId: "rrt_0123456789abcdef",
        verdict: "different",
      },
      { findingIndex: 0, targetId: "rrt_ffffffffffffffff", verdict: "same" },
    ])
      expect(() =>
        assertRelatedTargetMatrixMatchesPayload(payload, contextHash, [row]),
      ).toThrow();
    expect(() =>
      assertRelatedTargetMatrixMatchesPayload(payload, contextHash, []),
    ).toThrow();
    expect(() =>
      assertRelatedTargetMatrixMatchesPayload(payload, undefined, []),
    ).toThrow();
  });
  it("leaves old requests unchanged", () => {
    expect(() =>
      assertRelatedTargetMatrixMatchesPayload("{}", undefined, undefined),
    ).not.toThrow();
  });
});
