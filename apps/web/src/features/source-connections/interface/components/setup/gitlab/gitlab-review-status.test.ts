import { describe, expect, it } from "vitest";
import { parseReviewStatus } from "./gitlab-review-status";

describe("GitLab review status response", () => {
  const presentation = {
    label: "Review verified",
    detail: "A review was published.",
    reason: "publication_confirmed",
  };
  it("keeps a bounded repository identifier for the project settings link", () => {
    const base = { mode: "review_status", status: "active", presentation };
    expect(
      parseReviewStatus({ ...base, repositoryId: "repo-42" })?.repositoryId,
    ).toBe("repo-42");
    expect(
      parseReviewStatus({ ...base, repositoryId: "bad\u0000id" })?.repositoryId,
    ).toBeUndefined();
  });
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
