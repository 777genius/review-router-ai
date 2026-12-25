import type { PrismaClient } from "@reviewrouter/platform-db";
import { writePrismaOutboxEvent } from "@reviewrouter/features-outbox";
import {
  gitLabProjectAggregateId,
  parseGitLabReviewRequestIngressPayload,
} from "@reviewrouter/features-gitlab-integration";
import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";
import {
  gitLabReviewRequestIngressEventType,
  gitLabReviewRequestIngressEventVersion,
  type GitLabWebhookInbox,
} from "./gitlab-webhook-route";

type ScopeRows = Array<{
  state: string;
  workspaceId: string | null;
  repositoryId: string | null;
  scmRepositoryIdentityId: string | null;
}>;

/** Persist no webhook secret or raw provider body in the outbox. */
export class PrismaGitLabWebhookInbox implements GitLabWebhookInbox {
  constructor(private readonly prisma: PrismaClient) {}

  async enqueue(
    input: Parameters<GitLabWebhookInbox["enqueue"]>[0],
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // The one-argument routine is GitLab.com; instances name their URL.
      const rows =
        input.sourceBaseUrl === gitLabDotComBaseUrl
          ? await tx.$queryRaw<ScopeRows>`
              SELECT state, workspace_id AS "workspaceId", repository_id AS "repositoryId",
                scm_repository_identity_id AS "scmRepositoryIdentityId"
              FROM public.rr_gitlab_webhook_scope(${input.projectId})
            `
          : await tx.$queryRaw<ScopeRows>`
              SELECT state, workspace_id AS "workspaceId", repository_id AS "repositoryId",
                scm_repository_identity_id AS "scmRepositoryIdentityId"
              FROM public.rr_gitlab_webhook_scope(${input.projectId}, ${input.sourceBaseUrl})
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
        aggregateId: gitLabProjectAggregateId(
          input.sourceBaseUrl,
          input.projectId,
        ),
        payload,
        occurredAt: input.occurredAt,
      });
    });
  }
}
