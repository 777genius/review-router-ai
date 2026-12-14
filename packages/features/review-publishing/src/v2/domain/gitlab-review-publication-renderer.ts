import { escapeGitLabQuickActions } from "../../domain/gitlab-note-body";
import { canonicalReviewPublicationJson } from "./canonical-review-publication-json";
import {
  renderCanonicalReviewPublication,
  verifiedFixThreadReply,
  type CanonicalReviewPublicationRenderingPrimitives,
} from "./canonical-review-publication-renderer";
import {
  ReviewPublicationInlineReviewDelivery,
  ReviewPublicationLifecycleSemantic,
} from "./review-publication-operation-planning";

/** Use GitLab's terminology while retaining the shared stable reply marker. */
export function gitLabVerifiedFixThreadReply(targetId: string) {
  const reply = verifiedFixThreadReply(targetId);
  return {
    ...reply,
    body: reply.body.replace(
      "GitHub thread resolution",
      "GitLab discussion resolution",
    ),
  };
}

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
        // A one-line span has no line_range in GitLab's returned position.
        const startLine =
          comment.startLine === comment.line ? null : comment.startLine;
        const canonicalBody = canonicalReviewPublicationJson({
          body,
          commitId: input.targetCommitId,
          line: comment.line,
          path: comment.path,
          startLine,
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
            startLine,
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
    lifecycle: rendered.lifecycle.map((entry) => {
      if (entry.semantic !== ReviewPublicationLifecycleSemantic.ConfirmReply)
        return entry;
      const body = gitLabVerifiedFixThreadReply(entry.targetId).body;
      return {
        ...entry,
        body,
        bodyHash: primitives.digestUtf8(body),
        bodyByteCount: primitives.utf8ByteLength(body),
      };
    }),
  };
}
