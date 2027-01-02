import { describe, expect, it } from "vitest";
import { ReviewPublicationKind } from "../domain/review-publication-attempt";
import { ReviewV2ScmProvider } from "../application/ports/review-publication-execution-ports";
import { uncertainPublicationReplayDecision } from "../application/services/publication-operation-replay-policy";

describe("publication replay decision shared by execute and reconcile", () => {
  const families = {
    github: {
      pr_description: "pr_description",
      thread_reply: "verified_reply",
    },
    gitlab: {
      pr_description: "gitlab_discussion",
      summary: "gitlab_discussion",
      submitted_review: "gitlab_discussion",
      thread_reply: "verified_reply",
    },
  };
  for (const provider of Object.values(ReviewV2ScmProvider)) {
    it.each(Object.values(ReviewPublicationKind))(
      `${provider} %s retains its persisted reason family`,
      (publicationKind) => {
        const expected: Record<string, string> = families[provider];
        const family = expected[publicationKind];
        expect(
          uncertainPublicationReplayDecision(provider, { publicationKind }),
        ).toEqual(
          family
            ? {
                finalReason: `${family}_prior_write_unreconciled`,
                lastErrorCode: `${family}_write_outcome_unknown`,
              }
            : null,
        );
      },
    );
  }
});
