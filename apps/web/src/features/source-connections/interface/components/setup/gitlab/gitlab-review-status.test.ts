import { describe, expect, it } from "vitest";
import { parseReviewStatus } from "./gitlab-review-status";

describe("GitLab review status response", () => {
  const presentation = {
    label: "Review verified",
    detail: "A review was published.",
    reason: "publication_confirmed",
  };
  it.each(["Check the runner.", null, 12])(
    "accepts only text runner guidance (%s)",
    (runnerHelp) => {
      const response = parseReviewStatus({
        mode: "review_status",
        status: "active",
        presentation: { ...presentation, runnerHelp },
      });
      expect(response?.presentation).toEqual(
        typeof runnerHelp === "string"
          ? { ...presentation, runnerHelp }
          : presentation,
      );
    },
  );
});
