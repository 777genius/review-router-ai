import type { PrismaClient } from "@reviewrouter/platform-db";
import { writePrismaOutboxEvent } from "@reviewrouter/features-outbox";
import { parseGitLabReviewRequestIngressPayload } from "@reviewrouter/features-gitlab-integration";
import {
  gitLabReviewRequestIngressEventType,
  gitLabReviewRequestIngressEventVersion,
  type GitLabWebhookInbox,
} from "./gitlab-webhook-route";

/** Persist no webhook secret or raw provider body in the outbox. */
export class PrismaGitLabWebhookInbox implements GitLabWebhookInbox {
  constructor(private readonly prisma: PrismaClient) {}

  async enqueue(
    input: Parameters<GitLabWebhookInbox["enqueue"]>[0],
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          state: string;
          workspaceId: string | null;
          repositoryId: string | null;
          scmRepositoryIdentityId: string | null;
        }>
      >`
        SELECT state, workspace_id AS "workspaceId", repository_id AS "repositoryId",
          scm_repository_identity_id AS "scmRepositoryIdentityId"
        FROM public.rr_gitlab_webhook_scope(${input.projectId})
      `;
      if (rows.length !== 1)
        throw new Error("gitlab_webhook_scope_unavailable");
      const scope = rows[0]!;
      if (scope.state === "inactive" || scope.state === "absent") return;
      if (
        scope.state !== "active" ||
        !scope.workspaceId ||
        !scope.repositoryId ||
        !scope.scmRepositoryIdentityId
      )
        throw new Error("gitlab_webhook_scope_unavailable");
      const payload = parseGitLabReviewRequestIngressPayload({
        ...input.payload,
        scmRepositoryIdentityId: scope.scmRepositoryIdentityId,
      });
      await writePrismaOutboxEvent(tx, {
        type: gitLabReviewRequestIngressEventType,
        version: gitLabReviewRequestIngressEventVersion,
        idempotencyKey: `gitlab-review-request:${payload.deliveryIdentityHash}`,
        workspaceId: scope.workspaceId,
        repositoryId: scope.repositoryId,
        aggregateId: `gitlab-project:${input.projectId}`,
        payload,
        occurredAt: input.occurredAt,
      });
    });
  }
}
