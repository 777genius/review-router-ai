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
          workspaceId: string;
          repositoryId: string;
          scmRepositoryIdentityId: string;
        }>
      >`
        SELECT r."workspaceId", r."id" AS "repositoryId", s."scmRepositoryIdentityId"
        FROM "RepositoryConnection" r
        JOIN "GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
        JOIN "GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId"
        JOIN "GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
        JOIN "WorkspaceMember" m ON m."workspaceId" = r."workspaceId" AND m."userId" = p."userId"
        JOIN "ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
          AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
          AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = 'https://gitlab.com'
          AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
        WHERE r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com' AND r."externalRepositoryId" = ${input.projectId}
          AND r."selected" AND NOT r."archived" AND g."status"::text = 'active'
          AND p."phase" = 'completed' AND p."accountId" IS NOT NULL
          AND u."sourceBaseUrl" = 'https://gitlab.com' AND u."status" IN ('active','refreshing') AND u."scope" = 'api'
          AND m."role"::text IN ('owner','admin')
        FOR SHARE OF r, g, p, u, m, s
      `;
      if (rows.length === 0) {
        // A removed or deliberately paused connection should acknowledge old
        // deliveries. Otherwise GitLab can disable the hook before a later
        // reconnect. A selected active project missing its identity is instead
        // a transient projection failure and must be retried.
        const states = await tx.$queryRaw<Array<{ inactive: boolean }>>`
          SELECT (NOT r."selected" OR r."archived" OR g."status"::text <> 'active'
            OR p."phase" IN ('suspended','repair_required')
            OR u."status" NOT IN ('active','refreshing')
            OR NOT EXISTS (SELECT 1 FROM "WorkspaceMember" m WHERE m."workspaceId" = r."workspaceId"
              AND m."userId" = p."userId" AND m."role"::text IN ('owner','admin'))) AS inactive
          FROM "RepositoryConnection" r
          JOIN "GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
          JOIN "GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId"
          JOIN "GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
          WHERE r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com' AND r."externalRepositoryId" = ${input.projectId}
        `;
        if (states.length === 1 && states[0]?.inactive) return;
        if (states.length === 0) {
          const present = await tx.$queryRaw<Array<{ exists: boolean }>>`
            SELECT EXISTS (SELECT 1 FROM "RepositoryConnection" r WHERE r."provider"::text = 'gitlab'
              AND r."sourceBaseUrl" = 'https://gitlab.com' AND r."externalRepositoryId" = ${input.projectId}) AS "exists"
          `;
          if (present[0]?.exists === false) return;
        }
      }
      if (rows.length !== 1)
        throw new Error("gitlab_webhook_scope_unavailable");
      const scope = rows[0]!;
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
