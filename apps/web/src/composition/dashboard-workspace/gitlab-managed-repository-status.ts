import type { PrismaClient } from "@reviewrouter/platform-db";
import {
  gitLabInstanceId,
  gitLabWebhookInstanceId,
  resolveGitLabRuntimeImages,
  supportedGitLabRuntimeImagesForSource,
  type GitLabRuntimeImages,
} from "@reviewrouter/features-gitlab-integration";
import { gitLabWebhookConfigurationDigest } from "@reviewrouter/features-auth/gitlab-connection";
import type { PrismaRepositoryConnectionRepository } from "@reviewrouter/features-repositories";
import {
  gitLabDotComBaseUrl,
  scmProviderCapability,
} from "@reviewrouter/shared/scm";
import {
  presentGitLabReview,
  type GitLabReviewPresentation,
  type GitLabReviewSetupStatus,
} from "../../features/source-connections/public";
import {
  resolveGitLabReviewSetupStatus,
  type GitLabReviewSetupFacts,
} from "../../features/source-connections/server";

type Repository = Awaited<
  ReturnType<PrismaRepositoryConnectionRepository["listWorkspaceRepositories"]>
>[number];

export type GitLabRepositoryReviewFacts = Readonly<{
  gitLabConnectedByViewer?: boolean;
  gitLabInstanceId?: string;
  gitLabReviewSetupStatus?: GitLabReviewSetupStatus;
  gitLabReviewPresentation?: GitLabReviewPresentation;
}>;

/** Invalid bindings admit no image; an absent runtime is not readiness proof. */
export function readSupportedGitLabRuntimeImages(
  env: Readonly<Record<string, string | undefined>>,
): GitLabRuntimeImages | null {
  const current = env.REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE?.trim();
  if (!current) return null;
  try {
    return resolveGitLabRuntimeImages({
      current,
      rawBindings: env.REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON,
    });
  } catch {
    return { current, supported: new Set(), selfManaged: new Set() };
  }
}

type Facts = GitLabReviewSetupFacts &
  Readonly<{
    repositoryId: string;
    userId: string;
    authorizationId: string;
    webhookConfigDigest: string | null;
  }>;

/** One batch, limited to already authorized projects. No SCM or model calls. */
export async function projectGitLabManagedRepositoryStatus(
  prisma: Pick<PrismaClient, "$queryRaw">,
  workspaceId: string,
  repositories: readonly Repository[],
  runtimeImages: GitLabRuntimeImages | null,
  viewerUserId: string | null = null,
  apiBaseUrl?: string,
): Promise<readonly (Repository & GitLabRepositoryReviewFacts)[]> {
  const gitLab = repositories.filter((repository) =>
    scmProviderCapability(repository.provider, "managedReviewSetup"),
  );
  if (gitLab.length === 0) return repositories;
  let facts: readonly Facts[];
  try {
    facts = await prisma.$queryRaw<Facts[]>`
      SELECT r."id" AS "repositoryId", p."userId", p."authorizationId", p."phase",
        r."selected", r."archived", (g."status"::text = 'active') AS "installationActive", (u."status" IN ('active', 'refreshing') AND u."scope" = 'api') AS "authorizationActive",
        (p."webhookVerifiedAt" IS NOT NULL AND NOT p."webhookCreatePending") AS "webhookReady", p."webhookConfigDigest",
        (p."managedBranchState" IS NULL OR p."managedBranchState" = 'ready') AS "managedBranchReady", p."managedBranchRuntimeImage",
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
      WHERE r."workspaceId" = ${workspaceId} AND r."retiredAt" IS NULL AND r."provider"::text = 'gitlab' AND r."id" = ANY(${gitLab.map((repository) => repository.id)}::text[])
    `;
  } catch {
    return repositories.map((repository) =>
      !scmProviderCapability(repository.provider, "managedReviewSetup")
        ? repository
        : {
            ...repository,
            gitLabReviewSetupStatus: "unknown" as const,
            gitLabReviewPresentation: presentGitLabReview({
              setupStatus: "unknown",
            }),
          },
    );
  }
  const byRepository = new Map(facts.map((fact) => [fact.repositoryId, fact]));
  return repositories.map((repository) => {
    if (!scmProviderCapability(repository.provider, "managedReviewSetup"))
      return repository;
    const fact = byRepository.get(repository.id);
    // Manual Basic projects have no protected-install receipt.
    if (!fact) return repository;
    const webhookReady =
      fact.webhookReady &&
      apiBaseUrl !== undefined &&
      fact.webhookConfigDigest ===
        gitLabWebhookConfigurationDigest({
          projectId: repository.externalRepositoryId,
          instanceId: gitLabWebhookInstanceId(repository.sourceBaseUrl),
          apiBaseUrl,
          workspaceId,
          userId: fact.userId,
          authorizationId: fact.authorizationId,
        });
    const { status, issue } = resolveGitLabReviewSetupStatus(
      { ...fact, webhookReady },
      runtimeImages
        ? supportedGitLabRuntimeImagesForSource(
            runtimeImages,
            repository.sourceBaseUrl,
          )
        : new Set(),
    );
    return {
      ...repository,
      ...(status === "needs_attention"
        ? { setupStatus: "needs_attention" as const }
        : {}),
      gitLabConnectedByViewer: fact.userId === viewerUserId,
      gitLabReviewSetupStatus: status,
      gitLabReviewPresentation: presentGitLabReview({
        setupStatus: status,
        setupIssue: issue,
      }),
      ...(repository.sourceBaseUrl !== gitLabDotComBaseUrl
        ? { gitLabInstanceId: gitLabInstanceId(repository.sourceBaseUrl) }
        : {}),
    };
  });
}
