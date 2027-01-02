import { describe, expect, it } from "vitest";
import { buildCodexRelatedReviewOutputSchema } from "../review-codex-related-output-schema";

describe("Codex related-review output schema", () => {
  it("requires a bounded matrix for every finding and forbids lifecycle output", () => {
    const schema = buildCodexRelatedReviewOutputSchema([
      "rrt_0000000000000001",
      "rrt_0000000000000002",
    ]);
    expect(schema).toMatchObject({
      additionalProperties: false,
      properties: {
        findings: {
          items: {
            additionalProperties: false,
            required: expect.arrayContaining(["related_target_comparisons"]),
            properties: {
              related_target_comparisons: {
                minItems: 2,
                maxItems: 2,
                items: {
                  properties: {
                    target_id: {
                      enum: ["rrt_0000000000000001", "rrt_0000000000000002"],
                    },
                  },
                },
              },
            },
          },
        },
        revalidations: { maxItems: 0 },
      },
    });
  });

  it("rejects unsorted, duplicate, invalid and oversized target sets", () => {
    for (const ids of [
      ["rrt_0000000000000002", "rrt_0000000000000001"],
      ["rrt_0000000000000001", "rrt_0000000000000001"],
      ["not-a-target"],
      Array.from(
        { length: 9 },
        (_, index) => `rrt_${String(index).padStart(16, "0")}`,
      ),
    ]) {
      expect(() => buildCodexRelatedReviewOutputSchema(ids)).toThrow(
        "review_related_target_ids_invalid",
      );
    }
    expect(buildCodexRelatedReviewOutputSchema([])).toBeDefined();
  });
});
