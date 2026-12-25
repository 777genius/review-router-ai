import type { PrismaClient } from "@reviewrouter/platform-db";
import { resolveGitLabRuntimeImages } from "@reviewrouter/features-gitlab-integration";
import type { PrismaRepositoryConnectionRepository } from "@reviewrouter/features-repositories";
import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";

type Repository = Awaited<
  ReturnType<PrismaRepositoryConnectionRepository["listWorkspaceRepositories"]>
>[number];

/** Images the worker accepts, or null when this process has no runtime image.
 * Invalid bindings support nothing, because reviews cannot be authorized. */
export function readSupportedGitLabRuntimeImages(
  env: Readonly<Record<string, string | undefined>>,
): ReadonlySet<string> | null {
  const current = env.REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE?.trim();
  if (!current) return null;
  try {
    return resolveGitLabRuntimeImages({
      current,
      rawBindings: env.REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON,
    }).supported;
  } catch {
    return new Set();
  }
}

/** Show the same managed-publisher admission state that the CI registry uses. */
export async function projectGitLabManagedRepositoryStatus(
  prisma: Pick<PrismaClient, "gitLabProjectProvisioning">,
  workspaceId: string,
  repositories: readonly Repository[],
  supportedRuntimeImages: ReadonlySet<string> | null,
  viewerUserId: string | null = null,
): Promise<
  readonly (Repository & { readonly gitLabConnectedByViewer?: boolean })[]
> {
  const projectIds = repositories
    .filter(
      (repository) =>
        repository.provider === "gitlab" &&
        repository.sourceBaseUrl === gitLabDotComBaseUrl,
    )
    .map((repository) => repository.externalRepositoryId);
  if (projectIds.length === 0) return repositories;
  const receipts = await prisma.gitLabProjectProvisioning.findMany({
    where: {
      workspaceId,
      sourceBaseUrl: gitLabDotComBaseUrl,
      projectId: { in: projectIds },
    },
    select: {
      projectId: true,
      phase: true,
      managedBranchState: true,
      managedBranchRuntimeImage: true,
      userId: true,
    },
  });
  const blocked = new Set(
    receipts
      .filter(
        (receipt) =>
          receipt.phase !== "completed" ||
          (receipt.managedBranchState !== null &&
            receipt.managedBranchState !== "ready") ||
          (supportedRuntimeImages !== null &&
            receipt.managedBranchRuntimeImage !== null &&
            !supportedRuntimeImages.has(receipt.managedBranchRuntimeImage)),
      )
      .map((receipt) => receipt.projectId),
  );
  const connectedByViewer = new Set(
    receipts
      .filter((receipt) => receipt.userId === viewerUserId)
      .map((receipt) => receipt.projectId),
  );
  return repositories.map((repository) => {
    if (
      repository.provider !== "gitlab" ||
      repository.sourceBaseUrl !== gitLabDotComBaseUrl
    )
      return repository;
    return {
      ...repository,
      ...(blocked.has(repository.externalRepositoryId)
        ? { setupStatus: "needs_attention" as const }
        : {}),
      gitLabConnectedByViewer: connectedByViewer.has(
        repository.externalRepositoryId,
      ),
    };
  });
}
