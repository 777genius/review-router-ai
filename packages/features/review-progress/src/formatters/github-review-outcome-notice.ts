import type { ProgressSnapshot } from "../domain/review-progress";

/**
 * Marks the outcome notice of a review that ended without a published summary.
 * It differs from the live progress marker, so retiring the progress comment
 * never removes the notice, and the notice is found again by its own marker.
 */
export const githubReviewOutcomeNoticeMarker =
  "<!-- review-router-review-outcome -->";

const retryHint =
  "To try again, push a new commit or re-run the ReviewRouter check.";

/**
 * The comment left on the pull request once the progress comment is removed.
 * A complete or incomplete review already has its summary, and a replaced one
 * hands over to the newer review, so only a failed or cancelled review gets a
 * notice. It is written like the review summary: a heading, what happened and
 * how to run the review again.
 */
export function formatGithubReviewOutcomeNotice(
  snapshot: ProgressSnapshot,
): string | null {
  if (snapshot.phase !== "terminal") return null;
  switch (snapshot.terminal) {
    case "failed":
      return notice(
        "## Review failed ⚠️",
        "ReviewRouter could not finish the review of this revision, so no review summary or code comments were posted. This is not an approval.",
      );
    case "cancelled":
      return notice(
        "## Review cancelled",
        "The review of this revision was stopped before it finished, so no review summary or code comments were posted. This is not an approval.",
      );
    case "none":
    case "complete":
    case "complete_with_gaps":
    case "superseded":
      return null;
  }
}

function notice(heading: string, explanation: string): string {
  return [
    githubReviewOutcomeNoticeMarker,
    heading,
    "",
    explanation,
    "",
    retryHint,
  ].join("\n");
}
