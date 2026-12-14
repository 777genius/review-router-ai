import { escapeGitLabQuickActions } from "../../domain/gitlab-note-body";
import { canonicalReviewPublicationJson } from "./canonical-review-publication-json";
import {
  renderCanonicalReviewPublication,
  type CanonicalReviewPublicationRenderingPrimitives,
} from "./canonical-review-publication-renderer";
import { ReviewPublicationInlineReviewDelivery } from "./review-publication-operation-planning";

/** Each GitLab discussion is an independent effect and needs its own receipt. */
export function renderCanonicalGitLabReviewPublication(
  input: Parameters<typeof renderCanonicalReviewPublication>[0],
  primitives: CanonicalReviewPublicationRenderingPrimitives,
) {
  const rendered = renderCanonicalReviewPublication(input, primitives);
  const summaryBody = escapeGitLabQuickActions(rendered.summary.body).trimEnd();
  const seenMarkers = new Set<string>();
  const inlineReviews = rendered.inlineReviews.flatMap(
    (chunk, chunkPosition) => {
      const source = input.source.inlineReviewChunks[chunkPosition];
      if (
        !source ||
        source.chunkIndex !== chunk.chunkIndex ||
        source.comments.length !== chunk.create.comments.length
      )
        throw new Error("gitlab_publication_comments_mismatch");
      return chunk.create.comments.map((comment, commentPosition) => {
        const marker = source.comments[commentPosition]!.marker;
        if (!marker || seenMarkers.has(marker))
          throw new Error("gitlab_publication_marker_invalid");
        seenMarkers.add(marker);
        const body = escapeGitLabQuickActions(comment.body).trimEnd();
        const canonicalBody = canonicalReviewPublicationJson({
          body,
          commitId: input.targetCommitId,
          line: comment.line,
          path: comment.path,
          startLine: comment.startLine,
        });
        return {
          chunkIndex: seenMarkers.size - 1,
          delivery: ReviewPublicationInlineReviewDelivery.Submitted as const,
          body: {
            marker,
            markerHash: primitives.digestUtf8(marker),
            bodyHash: primitives.digestUtf8(canonicalBody),
            bodyByteCount: primitives.utf8ByteLength(canonicalBody),
            text: body,
            path: comment.path,
            line: comment.line,
            startLine: comment.startLine,
          },
        };
      });
    },
  );
  return {
    summary: {
      ...rendered.summary,
      body: summaryBody,
      bodyHash: primitives.digestUtf8(summaryBody),
      bodyByteCount: primitives.utf8ByteLength(summaryBody),
    },
    inlineReviews,
    lifecycle: rendered.lifecycle,
  };
}
