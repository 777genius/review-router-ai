import { describe, expect, it } from "vitest";
import { prepareReviewObservationPayload } from "@reviewrouter/features-review-evidence";
import { payload } from "../../../packages/features/review-evidence/src/tests/fixtures";
import { parsePayload } from "./review-action-v2-execution-evidence-validation";

describe("related target rollout gate", () => {
  it("rejects a valid hint at the public evidence parser while retaining legacy input", () => {
    const legacy = payload();
    const bytes = (value: ReturnType<typeof payload>) =>
      new TextDecoder().decode(
        prepareReviewObservationPayload(value).canonicalBytes,
      );
    expect(parsePayload(bytes(legacy))).toEqual(legacy);
    const withHint = payload({
      normalizedFindings: [
        {
          ...legacy.normalizedFindings[0]!,
          relatedTargetId: "rrt_0123456789abcdef",
        },
      ],
    });
    expect(() => parsePayload(bytes(withHint))).toThrow(
      "review_action_v2_route_failure",
    );
  });
});
