import { readGitLabApiBaseUrls } from "./gitlab-api-instances";
import type { PrismaClient } from "@reviewrouter/platform-db";
import type { GitLabProtectedReviewDispatchPort } from "@reviewrouter/features-gitlab-integration";

/** Read the existing review-request lifecycle and its immutable CI receipt. */
export class PrismaGitLabProtectedReviewDispatch implements GitLabProtectedReviewDispatchPort {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: Readonly<
      Record<string, string | undefined>
    > = process.env,
  ) {}

  async findActive(input: {
    readonly requestId: string;
    readonly sourceBaseUrl: string;
  }) {
    const baseUrls = await readGitLabApiBaseUrls(this.prisma, this.env);
    if (!baseUrls.includes(input.sourceBaseUrl)) return null;
    const rows = await this.prisma.$queryRaw<
      Array<{
        requestId: string;
        workspaceId: string;
        repositoryId: string;
        projectId: string;
        pipelineId: string;
        jobId: string;
        mergeRequestIid: string;
        headSha: string;
        targetBranch: string;
        targetSha: string;
        mergeBaseSha: string;
        protectedBranch: string;
        configSha: string;
        configRefUri: string;
        runtimeImage: string;
        expiresAt: Date;
      }>
    >`
      SELECT i."requestId", i."workspaceId",
        i."repositoryConnectionId" AS "repositoryId",
        r."externalRepositoryId" AS "projectId", i."sourceRunId" AS "pipelineId", i."sourceRunAttempt" AS "jobId",
        i."pullRequestNumber"::text AS "mergeRequestIid", i."headSha",
        c."protectedBranch", c."targetBranch", i."baseSha" AS "targetSha", i."mergeBaseSha", c."configSha", c."configRefUri", c."runtimeImage",
        CASE WHEN i."state" = 'awaiting_authorization'
          THEN i."resolutionDeadlineAt" ELSE a."expiresAt" END AS "expiresAt"
      FROM "ReviewRequestedIntent" i
      JOIN "GitLabProtectedReviewConfig" c ON c."requestId" = i."requestId"
      JOIN "RepositoryConnection" r ON r."id" = i."repositoryConnectionId"
        AND r."workspaceId" = i."workspaceId"
        AND r."scmRepositoryIdentityId" = i."scmRepositoryIdentityId"
      JOIN "GitLabInstallation" g ON g."id" = r."gitlabInstallationId"
        AND g."workspaceId" = r."workspaceId"
      JOIN "GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId"
        AND p."workspaceId" = r."workspaceId" AND p."sourceBaseUrl" = r."sourceBaseUrl"
      JOIN "GitLabUserAuthorization" u ON u."id" = p."authorizationId"
        AND u."userId" = p."userId"
      JOIN "ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
        AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
        AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = r."sourceBaseUrl"
        AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
      LEFT JOIN "ReviewRunAuthorization" a ON a."authorizationId" = i."authorizationId"
        AND a."workspaceId" = i."workspaceId"
        AND a."repositoryConnectionId" = i."repositoryConnectionId"
        AND a."scmRepositoryIdentityId" = i."scmRepositoryIdentityId"
        AND a."pullRequestNumber" = i."pullRequestNumber"
        AND a."sourceRunId" = i."sourceRunId"
        AND a."sourceRunAttempt" = i."sourceRunAttempt"
        AND a."headSha" = i."headSha"
        AND a."baseSha" = i."baseSha"
        AND a."mergeBaseSha" = i."mergeBaseSha"
      WHERE i."requestId" = ${input.requestId}
        AND i."supersededByRequestId" IS NULL
        AND i."sourceRunId" ~ '^[1-9][0-9]*$'
        AND i."sourceRunAttempt" ~ '^[1-9][0-9]*$'
        AND i."headSha" ~ '^[a-f0-9]{40}$'
        AND i."baseSha" ~ '^[a-f0-9]{40}$' AND i."mergeBaseSha" ~ '^[a-f0-9]{40}$'
        AND c."targetBranch" IS NOT NULL
        AND c."runtimeImage" ~ '^ghcr[.]io/777genius/review-router-gitlab-runtime@sha256:[a-f0-9]{64}$'
        AND i."pullRequestNumber" > 0
        AND r."retiredAt" IS NULL AND r."provider" = 'gitlab' AND r."sourceBaseUrl" = ${input.sourceBaseUrl}
        AND r."selected" AND NOT r."archived" AND g."status" = 'active'
        AND p."phase" = 'completed' AND p."accountId" IS NOT NULL
        AND u."status" = 'active' AND u."scope" = 'api' AND u."sourceBaseUrl" = r."sourceBaseUrl"
        AND ((p."managedBranchState" IS NULL AND r."defaultBranch" = c."protectedBranch")
          OR (p."managedBranchState" = 'ready' AND p."managedBranchName" = c."protectedBranch"
            AND p."managedBranchCommitSha" = c."configSha"))
        AND c."configRefUri" = regexp_replace(r."sourceBaseUrl", '^https://', '') || '/' || r."fullName" || '//.gitlab-ci.yml@refs/heads/' || c."protectedBranch"
        AND (
          (i."state" = 'awaiting_authorization' AND i."resolutionDeadlineAt" > clock_timestamp())
          OR (i."state" = 'dispatched' AND a."state" = 'active' AND a."expiresAt" > clock_timestamp())
        )
    `;
    return rows[0] ?? null;
  }
}
