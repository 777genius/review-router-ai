import { describe, expect, it } from "vitest";
import { prepareReviewObservationPayload } from "../index";
import { payload } from "./fixtures";

describe("related target comparisons", () => {
  it("preserves sorted comparisons and leaves historical bytes unchanged", () => {
    const original = payload();
    const legacy = prepareReviewObservationPayload(original);
    const input = payload({
      normalizedFindings: [
        {
          ...original.normalizedFindings[0]!,
          relatedTargetComparisons: [
            { targetId: "rrt_0123456789abcdef", verdict: "uncertain" },
          ],
        },
      ],
    });
    const result = prepareReviewObservationPayload(input);
    expect(new TextDecoder().decode(result.canonicalBytes)).toContain(
      '"relatedTargetComparisons":[{"targetId":"rrt_0123456789abcdef","verdict":"uncertain"}]',
    );
    expect(new TextDecoder().decode(legacy.canonicalBytes)).not.toContain(
      "relatedTargetComparisons",
    );
    expect(
      Object.isFrozen(
        result.payload.normalizedFindings[0]!.relatedTargetComparisons![0],
      ),
    ).toBe(true);
  });
  it("rejects duplicate, unsorted or malformed target identities", () => {
    const original = payload();
    for (const comparisons of [
      [
        { targetId: "rrt_0123456789abcdef", verdict: "same" },
        { targetId: "rrt_0123456789abcdef", verdict: "different" },
      ],
      [
        { targetId: "rrt_ffffffffffffffff", verdict: "same" },
        { targetId: "rrt_0123456789abcdef", verdict: "different" },
      ],
      [{ targetId: "rrt_0123456789abcdef", verdict: "maybe" }],
    ])
      expect(() =>
        prepareReviewObservationPayload(
          payload({
            normalizedFindings: [
              {
                ...original.normalizedFindings[0]!,
                relatedTargetComparisons: comparisons as never,
              },
            ],
          }),
        ),
      ).toThrow("finding_related_target_comparisons_invalid");
  });
});
