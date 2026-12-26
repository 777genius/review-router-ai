import {
  ReviewPublicationKind,
  type ReviewPublicationOperation,
} from "../../domain/review-publication-attempt";
import { ReviewV2ScmProvider } from "../ports/review-publication-execution-ports";

/** Missing marker evidence cannot authorize another non-replayable write. */
export function uncertainPublicationReplayDecision(
  provider: ReviewV2ScmProvider,
  operation: Pick<ReviewPublicationOperation, "publicationKind">,
): { readonly finalReason: string; readonly lastErrorCode: string } | null {
  // Retain the historical reason family, including legacy GitLab PR-body ops.
  const family =
    provider === ReviewV2ScmProvider.GitLab &&
    operation.publicationKind !== ReviewPublicationKind.ThreadReply &&
    (operation.publicationKind === ReviewPublicationKind.Summary ||
      operation.publicationKind === ReviewPublicationKind.SubmittedReview ||
      operation.publicationKind === ReviewPublicationKind.PrDescription)
      ? "gitlab_discussion"
      : operation.publicationKind === ReviewPublicationKind.ThreadReply
        ? "verified_reply"
        : operation.publicationKind === ReviewPublicationKind.PrDescription
          ? "pr_description"
          : null;
  return family === null
    ? null
    : {
        finalReason: `${family}_prior_write_unreconciled`,
        lastErrorCode: `${family}_write_outcome_unknown`,
      };
}

export function isUnreplayableGitLabWrite(
  provider: ReviewV2ScmProvider,
  operation: Pick<ReviewPublicationOperation, "publicationKind">,
): boolean {
  return (
    provider === ReviewV2ScmProvider.GitLab &&
    (operation.publicationKind === ReviewPublicationKind.Summary ||
      operation.publicationKind === ReviewPublicationKind.SubmittedReview ||
      operation.publicationKind === ReviewPublicationKind.ThreadReply)
  );
}
