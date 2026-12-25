import {
  gitLabReviewRequestIngressEventType,
  gitLabReviewRequestIngressEventVersion,
  parseGitLabReviewRequestIngressPayload,
} from "@reviewrouter/features-gitlab-integration";
import {
  OutboxHandlerError,
  type OutboxHandler,
} from "@reviewrouter/features-outbox";
import type { GitLabReviewRequestIngress } from "./gitlab-review-request-ingress";

/** Consume only scoped, authenticated deliveries written to the existing outbox. */
export function createGitLabReviewRequestIngressHandler(
  application: Pick<GitLabReviewRequestIngress, "execute">,
): OutboxHandler {
  return {
    type: gitLabReviewRequestIngressEventType,
    version: gitLabReviewRequestIngressEventVersion,
    async handle(event) {
      const payload = parseGitLabReviewRequestIngressPayload(event.payload);
      if (
        event.type !== gitLabReviewRequestIngressEventType ||
        event.version !== gitLabReviewRequestIngressEventVersion ||
        !event.workspaceId ||
        !event.repositoryId ||
        // The application compares the instance part with the live identity.
        !event.aggregateId?.startsWith("gitlab-project:") ||
        !event.aggregateId.endsWith(`:${payload.hint.projectId}`) ||
        event.idempotencyKey !==
          `gitlab-review-request:${payload.deliveryIdentityHash}`
      )
        throw new OutboxHandlerError(
          "GitLab review ingress envelope does not match its payload",
          "gitlab_review_ingress_envelope_invalid",
          false,
        );
      try {
        await application.execute({
          hint: payload.hint,
          aggregateId: event.aggregateId,
          deliveryIdentityHash: payload.deliveryIdentityHash,
          occurredAt: event.occurredAt,
          expectedScope: {
            workspaceId: event.workspaceId,
            repositoryConnectionId: event.repositoryId,
            scmRepositoryIdentityId: payload.scmRepositoryIdentityId,
          },
        });
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === "review_request_authority_unavailable"
        )
          throw new OutboxHandlerError(
            "Review authority is unavailable",
            "review_request_authority_unavailable",
            true,
          );
        throw error;
      }
    },
  };
}
