import { readGitLabApiBaseUrls } from "./gitlab-api-instances";
import { decryptGitLabPublisherCredential } from "@reviewrouter/features-auth";
import type { PrismaClient } from "@reviewrouter/platform-db";

/** Internal custody read; a caller must first and last admit the signed job. */
export class PrismaGitLabProtectedPublisherCredentialReader {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: Readonly<
      Record<string, string | undefined>
    > = process.env,
  ) {}

  async read(input: {
    readonly requestId: string;
    readonly accountId: string;
    readonly sourceBaseUrl: string;
  }): Promise<string> {
    const baseUrls = await readGitLabApiBaseUrls(this.prisma, this.env);
    if (!baseUrls.includes(input.sourceBaseUrl))
      throw new Error("gitlab_publisher_credential_unavailable");
    const rows = await this.prisma.$queryRaw<
      Array<{
        provisioningId: string;
        projectId: string;
        accountId: string;
        tokenId: string;
        ciphertext: string;
        expiresAt: Date;
      }>
    >`
      SELECT p."id"::text AS "provisioningId", p."projectId", c."accountId", c."tokenId", c."ciphertext", c."expiresAt"
      FROM "ReviewRequestedIntent" i
      JOIN "GitLabProtectedReviewConfig" cfg ON cfg."requestId" = i."requestId"
      JOIN "RepositoryConnection" r ON r."id" = i."repositoryConnectionId"
        AND r."workspaceId" = i."workspaceId" AND r."scmRepositoryIdentityId" = i."scmRepositoryIdentityId"
      JOIN "GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
      JOIN "GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId" AND p."sourceBaseUrl" = r."sourceBaseUrl"
      JOIN "GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
      JOIN "ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
        AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
        AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = r."sourceBaseUrl"
        AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
      JOIN "GitLabProjectPublisherCredential" c ON c."provisioningId" = p."id"
        AND c."accountId" = p."accountId" AND c."tokenId" = p."tokenId"
      LEFT JOIN "ReviewRunAuthorization" a ON a."authorizationId" = i."authorizationId"
        AND a."workspaceId" = i."workspaceId" AND a."repositoryConnectionId" = i."repositoryConnectionId"
        AND a."scmRepositoryIdentityId" = i."scmRepositoryIdentityId" AND a."pullRequestNumber" = i."pullRequestNumber"
        AND a."sourceRunId" = i."sourceRunId" AND a."sourceRunAttempt" = i."sourceRunAttempt" AND a."headSha" = i."headSha"
        AND a."baseSha" = i."baseSha" AND a."mergeBaseSha" = i."mergeBaseSha"
      WHERE i."requestId" = ${input.requestId} AND i."supersededByRequestId" IS NULL
        AND i."sourceRunId" ~ '^[1-9][0-9]*$' AND i."headSha" ~ '^[a-f0-9]{40}$' AND i."pullRequestNumber" > 0
        AND r."retiredAt" IS NULL AND r."provider" = 'gitlab' AND r."sourceBaseUrl" = ${input.sourceBaseUrl} AND r."selected" AND NOT r."archived"
        AND g."status" = 'active' AND p."phase" = 'completed' AND p."accountId" = ${input.accountId}
        AND u."status" = 'active' AND u."scope" = 'api' AND u."sourceBaseUrl" = r."sourceBaseUrl"
        AND u."accessTokenExpiresAt" > clock_timestamp() AND c."expiresAt" > clock_timestamp()
        AND ((p."managedBranchState" IS NULL AND r."defaultBranch" = cfg."protectedBranch")
          OR (p."managedBranchState" = 'ready' AND p."managedBranchName" = cfg."protectedBranch"
            AND p."managedBranchCommitSha" = cfg."configSha"))
        AND cfg."runtimeImage" ~ '^ghcr[.]io/777genius/review-router-gitlab-runtime@sha256:[a-f0-9]{64}$'
        AND cfg."configRefUri" = regexp_replace(r."sourceBaseUrl", '^https://', '') || '/' || r."fullName" || '//.gitlab-ci.yml@refs/heads/' || cfg."protectedBranch"
        AND ((i."state" = 'awaiting_authorization' AND i."resolutionDeadlineAt" > clock_timestamp())
          OR (i."state" = 'dispatched' AND a."state" = 'active' AND a."expiresAt" > clock_timestamp()))
    `;
    if (rows.length !== 1)
      throw new Error("gitlab_publisher_credential_unavailable");
    const { ciphertext, ...identity } = rows[0]!;
    return decryptGitLabPublisherCredential(identity, ciphertext, this.env);
  }
}
