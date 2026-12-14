import type { PrismaClient } from "@reviewrouter/platform-db";
import type { ReviewRequestedIntent } from "@reviewrouter/features-review-executions";

/** Resolve durable ownership only. A separate fenced credential lease must
 * still authorize and recheck every provider call. Never return tokens here. */
export class GitLabReviewDispatchScope {
  constructor(private readonly prisma: PrismaClient) {}

  async read(input: {
    readonly intent: ReviewRequestedIntent;
    readonly clientId: string;
  }) {
    if (!/^[^\s]{1,256}$/u.test(input.clientId))
      throw new Error("gitlab_review_scope_invalid");
    const i = input.intent;
    const rows = await this.prisma.$queryRaw<
      Array<{
        projectId: string;
        fullName: string;
        userId: string;
        authorizationId: string;
        authorizationRevision: number;
        externalUserId: string;
        targetBranch: string | null;
      }>
    >`
      SELECT r."externalRepositoryId" AS "projectId", r."fullName", p."userId",
        u."id" AS "authorizationId", u."revision" AS "authorizationRevision",
        u."externalUserId", c."targetBranch"
      FROM "ReviewRequestedIntent" i
      JOIN "RepositoryConnection" r ON r."id" = i."repositoryConnectionId"
        AND r."workspaceId" = i."workspaceId" AND r."scmRepositoryIdentityId" = i."scmRepositoryIdentityId"
      JOIN "GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
      JOIN "GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId"
      JOIN "GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
      JOIN "WorkspaceMember" m ON m."workspaceId" = i."workspaceId" AND m."userId" = p."userId"
      LEFT JOIN "GitLabProtectedReviewConfig" c ON c."requestId" = i."requestId"
      WHERE i."requestId" = ${i.requestId} AND i."version" = ${i.version} AND i."state"::text = ${i.state}
        AND i."workspaceId" = ${i.workspaceId} AND i."repositoryConnectionId" = ${i.repositoryConnectionId}
        AND i."scmRepositoryIdentityId" = ${i.scmRepositoryIdentityId} AND i."pullRequestNumber" = ${i.pullRequestNumber}
        AND r."provider" = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com'
        AND r."selected" AND NOT r."archived" AND g."status" = 'active'
        AND p."phase" = 'completed' AND p."accountId" IS NOT NULL
        AND u."sourceBaseUrl" = 'https://gitlab.com' AND u."clientId" = ${input.clientId}
        AND u."status" = 'active' AND u."scope" = 'api' AND m."role" IN ('owner', 'admin')
    `;
    if (rows.length !== 1) throw new Error("gitlab_review_scope_unavailable");
    return rows[0]!;
  }
}
