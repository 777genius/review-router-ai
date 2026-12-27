import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";
import type { PrismaClient } from "@reviewrouter/platform-db";

export type GitLabReviewIngressScope = Readonly<{
  projectId: string;
  sourceBaseUrl: string;
  /** Client id of the app the grant was issued through. */
  clientId: string;
  workspaceId: string;
  repositoryConnectionId: string;
  scmRepositoryIdentityId: string;
  fullName: string;
  archived: boolean;
  userId: string;
  authorizationId: string;
  authorizationRevision: number;
  externalUserId: string;
  bindingVersion: number;
  managedBranchName?: string | null;
  managedBranchCommitSha?: string | null;
  managedBranchState?: string | null;
  managedBranchRuntimeImage?: string | null;
  managedBranchTargetImage?: string | null;
  managedBranchRunnerTag?: string | null;
}>;

/** Resolve a selected project's owner and current canonical SCM binding. */
export class GitLabReviewIngressScopes {
  constructor(
    private readonly prisma: Pick<PrismaClient, "$queryRaw">,
    /** The product app, which every GitLab.com grant must belong to. */
    private readonly dotComClientId: string,
  ) {}

  /** The instance of a canonical repository identity. */
  async sourceBaseUrl(scmRepositoryIdentityId: string): Promise<string> {
    const rows = await this.prisma.$queryRaw<Array<{ sourceBaseUrl: string }>>`
      SELECT "normalizedSourceBaseUrl" AS "sourceBaseUrl" FROM "ScmRepositoryIdentity"
      WHERE "scmRepositoryIdentityId" = ${scmRepositoryIdentityId} AND "provider"::text = 'gitlab'
    `;
    if (rows.length !== 1)
      throw new Error("gitlab_review_ingress_scope_unavailable");
    return rows[0]!.sourceBaseUrl;
  }

  async read(
    projectId: string,
    sourceBaseUrl: string,
    allowArchived = false,
  ): Promise<GitLabReviewIngressScope> {
    if (
      !/^[1-9][0-9]{0,15}$/u.test(projectId) ||
      !Number.isSafeInteger(Number(projectId)) ||
      !sourceBaseUrl.startsWith("https://")
    )
      throw new Error("gitlab_review_ingress_scope_invalid");
    const rows = await this.prisma.$queryRaw<GitLabReviewIngressScope[]>`
      SELECT r."externalRepositoryId" AS "projectId", r."sourceBaseUrl", u."clientId", r."workspaceId", r."id" AS "repositoryConnectionId",
        r."scmRepositoryIdentityId", r."fullName", r."archived", p."userId", u."id" AS "authorizationId",
        u."revision" AS "authorizationRevision", u."externalUserId", s."version" AS "bindingVersion",
        p."managedBranchName", p."managedBranchCommitSha", p."managedBranchState", p."managedBranchRuntimeImage", p."managedBranchTargetImage", p."managedBranchRunnerTag"
      FROM "RepositoryConnection" r
      JOIN "GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
      JOIN "GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId" AND p."sourceBaseUrl" = r."sourceBaseUrl"
      JOIN "GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
      JOIN "ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
        AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
        AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = r."sourceBaseUrl"
        AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
      WHERE r."retiredAt" IS NULL AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = ${sourceBaseUrl} AND r."externalRepositoryId" = ${projectId}
        AND r."selected" AND (${allowArchived} OR NOT r."archived") AND g."status"::text = 'active'
        AND p."phase" = 'completed' AND p."accountId" IS NOT NULL
        AND u."sourceBaseUrl" = r."sourceBaseUrl" AND (r."sourceBaseUrl" <> ${gitLabDotComBaseUrl} OR u."clientId" = ${this.dotComClientId})
        AND u."status" IN ('active', 'refreshing') AND u."scope" = 'api'
    `;
    if (rows.length !== 1)
      throw new Error("gitlab_review_ingress_scope_unavailable");
    return rows[0]!;
  }

  async canRequest(scope: GitLabReviewIngressScope): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<
      Array<{ sentinel: boolean; paused: boolean; mode: string | null }>
    >`
      SELECT
        EXISTS (SELECT 1 FROM "ReviewSchedulingPause" p WHERE p."workspaceId" = ${scope.workspaceId} AND p."scopeKey" = 'workspace') AS sentinel,
        EXISTS (SELECT 1 FROM "ReviewSchedulingPause" p WHERE p."workspaceId" = ${scope.workspaceId}
          AND (p."scopeKey" = 'workspace' OR p."repositoryConnectionId" = ${scope.repositoryConnectionId}) AND p."paused") AS paused,
        (SELECT a."mode"::text FROM "ReviewMutationAuthority" a
          JOIN "ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = a."scmRepositoryIdentityId"
          WHERE a."scmRepositoryIdentityId" = ${scope.scmRepositoryIdentityId}
          AND s."currentWorkspaceId" = ${scope.workspaceId} AND s."currentRepositoryConnectionId" = ${scope.repositoryConnectionId}
          AND s."version" = ${scope.bindingVersion} AND s."unboundAt" IS NULL
          AND a."laneKind"::text = 'hosted_reviewrouter_app') AS mode
    `;
    if (!rows[0]?.sentinel)
      throw new Error("review_scheduling_state_incomplete");
    if (rows[0].paused || rows[0].mode === "paused") return false;
    if (rows[0].mode !== "v2_active")
      throw new Error("review_request_authority_unavailable");
    return true;
  }
}

/** Compare ownership and branch receipt; the grant revision may advance. */
export function sameGitLabReviewIngressScope(
  a: GitLabReviewIngressScope,
  b: GitLabReviewIngressScope,
) {
  return (
    a.sourceBaseUrl === b.sourceBaseUrl &&
    a.clientId === b.clientId &&
    a.projectId === b.projectId &&
    a.workspaceId === b.workspaceId &&
    a.repositoryConnectionId === b.repositoryConnectionId &&
    a.scmRepositoryIdentityId === b.scmRepositoryIdentityId &&
    a.bindingVersion === b.bindingVersion &&
    a.fullName === b.fullName &&
    a.archived === b.archived &&
    a.userId === b.userId &&
    a.authorizationId === b.authorizationId &&
    a.externalUserId === b.externalUserId &&
    a.managedBranchName === b.managedBranchName &&
    a.managedBranchCommitSha === b.managedBranchCommitSha &&
    a.managedBranchState === b.managedBranchState &&
    a.managedBranchRuntimeImage === b.managedBranchRuntimeImage &&
    a.managedBranchTargetImage === b.managedBranchTargetImage &&
    a.managedBranchRunnerTag === b.managedBranchRunnerTag
  );
}
