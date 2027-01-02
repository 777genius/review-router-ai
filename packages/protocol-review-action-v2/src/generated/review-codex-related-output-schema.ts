// Generated from shared/src/review-codex-related-output-schema.ts. Do not edit.
/** This schema describes model output, not authority to mutate an SCM. */
export const codexRelatedReviewOutputSchemaContract = Object.freeze({
  version: "codex-related-review-output.v1",
  maxTargets: 8,
});

/** Build the exact provider output schema for an already admitted target set. */
export function buildCodexRelatedReviewOutputSchema(
  targetIds: readonly string[],
): Readonly<Record<string, unknown>> {
  if (
    !Array.isArray(targetIds) ||
    targetIds.length > codexRelatedReviewOutputSchemaContract.maxTargets ||
    targetIds.some(
      (id, index) =>
        typeof id !== "string" ||
        !/^rrt_[a-f0-9]{16}$/u.test(id) ||
        (index > 0 && targetIds[index - 1]! >= id),
    )
  )
    throw new Error("review_related_target_ids_invalid");
  return {
    type: "object",
    additionalProperties: false,
    required: ["findings", "revalidations"],
    properties: {
      findings: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: [
            "file",
            "startLine",
            "line",
            "endLine",
            "severity",
            "title",
            "message",
            "suggestion",
            "related_target_comparisons",
          ],
          properties: {
            file: { type: "string" },
            startLine: { type: ["integer", "null"] },
            line: { type: "integer" },
            endLine: { type: ["integer", "null"] },
            severity: { type: "string", enum: ["critical", "major", "minor"] },
            title: { type: "string" },
            message: { type: "string" },
            suggestion: { type: ["string", "null"] },
            related_target_comparisons: {
              type: "array",
              minItems: targetIds.length,
              maxItems: targetIds.length,
              items: {
                type: "object",
                additionalProperties: false,
                required: ["target_id", "verdict"],
                properties: {
                  target_id: targetIds.length
                    ? { type: "string", enum: [...targetIds] }
                    : { type: "string", pattern: "^rrt_[a-f0-9]{16}$" },
                  verdict: {
                    type: "string",
                    enum: ["same", "different", "uncertain"],
                  },
                },
              },
            },
          },
        },
      },
      // This version admits discovery only; lifecycle runs in its own slot.
      revalidations: { type: "array", maxItems: 0 },
    },
  };
}
