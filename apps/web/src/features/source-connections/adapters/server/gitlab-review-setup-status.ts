import type { PrismaClient } from "@reviewrouter/platform-db";

/** Return only readiness for the current workspace and connected owner. */
export async function readGitLabReviewSetupStatus(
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
): Promise<"active" | "pending" | "paused" | "needs_attention"> {
  const rows = await prisma.$queryRaw<
    Array<{
      phase: string;
      selected: boolean;
      archived: boolean;
      installationActive: boolean;
      publisherReady: boolean;
      webhookReady: boolean;
      managedBranchReady: boolean;
      managedBranchRuntimeImage: string | null;
      sentinel: boolean;
      paused: boolean;
      mode: string | null;
    }>
  >`
    SELECT p."phase", r."selected", r."archived", (g."status"::text = 'active' AND u."status" IN ('active', 'refreshing') AND u."scope" = 'api') AS "installationActive",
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
    WHERE r."workspaceId" = ${scope.workspaceId} AND r."provider"::text = 'gitlab'
      AND r."sourceBaseUrl" = ${scope.sourceBaseUrl} AND r."externalRepositoryId" = ${scope.projectId}
      AND p."userId" = ${scope.userId} AND p."authorizationId" = ${scope.authorizationId}
  `;
  return rows.length === 1
    ? resolveGitLabReviewSetupStatus(rows[0]!, scope.supportedRuntimeImages)
    : "needs_attention";
}

export type GitLabReviewSetupFacts = Readonly<{
  phase: string;
  selected: boolean;
  archived: boolean;
  installationActive: boolean;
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
): "active" | "pending" | "paused" | "needs_attention" {
  if (
    row.phase !== "completed" ||
    !row.selected ||
    row.archived ||
    !row.installationActive ||
    !row.publisherReady ||
    !row.webhookReady ||
    !row.managedBranchReady ||
    (supportedRuntimeImages !== null &&
      row.managedBranchRuntimeImage !== null &&
      !supportedRuntimeImages.has(row.managedBranchRuntimeImage))
  )
    return "needs_attention";
  if (row.paused || row.mode === "paused") return "paused";
  if (row.mode === "v1_open" || row.mode === "v1_draining")
    return "needs_attention";
  return row.sentinel && row.mode === "v2_active" ? "active" : "pending";
}
