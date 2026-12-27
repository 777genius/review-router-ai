import { readGitLabApiBaseUrls } from "./gitlab-api-instances";
import type { PrismaClient } from "@reviewrouter/platform-db";
import type { ReviewRunAuthorization } from "@reviewrouter/features-review-run-control";
import type { GitLabRuntimeConfigTarget } from "../review-run-gateway-checkout";

export async function readGitLabRuntimeTarget(
  reader: Pick<PrismaClient, "$queryRaw">,
  authorization: Pick<
    ReviewRunAuthorization,
    "workspaceId" | "repositoryConnectionId" | "scmRepositoryIdentityId"
  >,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<GitLabRuntimeConfigTarget | null> {
  const baseUrls = await readGitLabApiBaseUrls(reader, env);
  const rows = await reader.$queryRaw<GitLabRuntimeConfigTarget[]>`
      SELECT r."externalRepositoryId" AS "projectId", r."id" AS "repositoryConnectionId",
        s."scmRepositoryIdentityId"
      FROM "RepositoryConnection" r
      JOIN "ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
        AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
        AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = r."sourceBaseUrl"
        AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
      JOIN "GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
      JOIN "GitLabProjectProvisioning" p ON p."workspaceId" = r."workspaceId" AND p."projectId" = r."externalRepositoryId" AND p."sourceBaseUrl" = r."sourceBaseUrl"
      JOIN "GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
      WHERE r."id" = ${authorization.repositoryConnectionId} AND r."workspaceId" = ${authorization.workspaceId}
        AND r."scmRepositoryIdentityId" = ${authorization.scmRepositoryIdentityId}
        AND r."retiredAt" IS NULL AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = ANY(${baseUrls})
        AND r."selected" AND NOT r."archived" AND g."status"::text = 'active' AND g."sourceKind" = 'project'
        AND p."phase" = 'completed' AND p."accountId" IS NOT NULL
        AND u."status" = 'active' AND u."scope" = 'api' AND u."sourceBaseUrl" = r."sourceBaseUrl"
        AND u."accessTokenExpiresAt" > clock_timestamp()
    `;
  return rows.length === 1 ? rows[0]! : null;
}
