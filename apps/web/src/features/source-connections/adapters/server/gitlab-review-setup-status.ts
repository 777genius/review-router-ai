import type { PrismaClient } from "@reviewrouter/platform-db";

import type {
  GitLabReviewPresentation,
  GitLabReviewSetupStatus,
} from "../../application/gitlab-review-presentation";

type SetupResult = {
  status: Exclude<GitLabReviewSetupStatus, "unknown">;
  issue?: GitLabReviewPresentation["setupIssue"];
};

export async function readGitLabReviewSetupStatus(
  ...args: Parameters<typeof readGitLabReviewSetup>
) {
  return (await readGitLabReviewSetup(...args)).status;
}

/** Return only readiness for the current workspace and connected owner. */
export async function readGitLabReviewSetup(
  prisma: Pick<PrismaClient, "$queryRaw">,
  scope: {
    readonly workspaceId: string;
    readonly projectId: string;
    readonly sourceBaseUrl: string;
    readonly userId: string;
    readonly authorizationId: string;
    readonly webhookConfigDigest: string;
    /** Images the worker accepts; null when this process has no runtime image. */
    readonly supportedRuntimeImages: ReadonlySet<string> | null;
  },
): Promise<SetupResult> {
  const rows = await prisma.$queryRaw<GitLabReviewSetupFacts[]>`
    SELECT p."phase", r."selected", r."archived", (g."status"::text = 'active') AS "installationActive", (u."status" IN ('active', 'refreshing') AND u."scope" = 'api') AS "authorizationActive",
      (p."webhookVerifiedAt" IS NOT NULL AND NOT p."webhookCreatePending" AND p."webhookConfigDigest" = ${scope.webhookConfigDigest}) AS "webhookReady",
      (p."managedBranchState" IS NULL OR p."managedBranchState" = 'ready') AS "managedBranchReady",
      p."managedBranchRuntimeImage",
      EXISTS (SELECT 1 FROM "GitLabProjectPublisherCredential" c WHERE c."provisioningId" = p."id"
        AND c."accountId" = p."accountId" AND c."tokenId" = p."tokenId" AND c."expiresAt" > clock_timestamp()) AS "publisherReady",
      EXISTS (SELECT 1 FROM "ReviewSchedulingPause" s WHERE s."workspaceId" = r."workspaceId" AND s."scopeKey" = 'workspace') AS sentinel,
      EXISTS (SELECT 1 FROM "ReviewSchedulingPause" s WHERE s."workspaceId" = r."workspaceId"
        AND (s."scopeKey" = 'workspace' OR s."repositoryConnectionId" = r."id") AND s."paused") AS paused,
      (SELECT a."mode"::text FROM "ReviewMutationAuthority" a WHERE a."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
        AND a."laneKind"::text = 'hosted_reviewrouter_app') AS mode
    FROM "RepositoryConnection" r
    JOIN "GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId" AND g."sourceBaseUrl" = r."sourceBaseUrl"
    JOIN "GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId" AND p."sourceBaseUrl" = r."sourceBaseUrl"
    JOIN "GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId" AND u."sourceBaseUrl" = r."sourceBaseUrl"
    WHERE r."workspaceId" = ${scope.workspaceId} AND r."retiredAt" IS NULL AND r."provider"::text = 'gitlab'
      AND r."sourceBaseUrl" = ${scope.sourceBaseUrl} AND r."externalRepositoryId" = ${scope.projectId}
      AND p."userId" = ${scope.userId} AND p."authorizationId" = ${scope.authorizationId}
  `;
  return rows.length === 1
    ? resolveGitLabReviewSetupStatus(rows[0]!, scope.supportedRuntimeImages)
    : { status: "needs_attention" };
}

export type GitLabReviewSetupFacts = Readonly<{
  phase: string;
  selected: boolean;
  archived: boolean;
  installationActive: boolean;
  authorizationActive: boolean;
  publisherReady: boolean;
  webhookReady: boolean;
  managedBranchReady: boolean;
  managedBranchRuntimeImage: string | null;
  sentinel: boolean;
  paused: boolean;
  mode: string | null;
}>;

/** Technical suspension takes precedence over a user's scheduling pause. */
export function resolveGitLabReviewSetupStatus(
  row: GitLabReviewSetupFacts,
  supportedRuntimeImages: ReadonlySet<string> | null,
): SetupResult {
  if (!row.authorizationActive)
    return { status: "needs_attention", issue: "gitlab_access_unavailable" };
  if (!row.installationActive)
    return { status: "needs_attention", issue: "gitlab_installation_inactive" };
  if (
    supportedRuntimeImages !== null &&
    row.managedBranchRuntimeImage !== null &&
    !supportedRuntimeImages.has(row.managedBranchRuntimeImage)
  )
    return { status: "needs_attention", issue: "gitlab_runtime_unsupported" };
  if (
    row.phase !== "completed" ||
    !row.selected ||
    row.archived ||
    !row.publisherReady ||
    !row.webhookReady ||
    !row.managedBranchReady
  )
    return { status: "needs_attention" };
  if (row.paused || row.mode === "paused") return { status: "paused" };
  if (row.mode === "v1_open" || row.mode === "v1_draining")
    return { status: "needs_attention" };
  return {
    status: row.sentinel && row.mode === "v2_active" ? "active" : "pending",
  };
}
