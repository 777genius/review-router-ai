import type { PrismaClient } from "@reviewrouter/platform-db";
import type { PrismaRepositoryConnectionRepository } from "@reviewrouter/features-repositories";

type Repository = Awaited<
  ReturnType<PrismaRepositoryConnectionRepository["listWorkspaceRepositories"]>
>[number];

/** Show the same managed-publisher admission state that the CI registry uses. */
export async function projectGitLabManagedRepositoryStatus(
  prisma: Pick<PrismaClient, "gitLabProjectProvisioning">,
  workspaceId: string,
  repositories: readonly Repository[],
  viewerUserId: string | null = null,
): Promise<
  readonly (Repository & { readonly gitLabConnectedByViewer?: boolean })[]
> {
  const projectIds = repositories
    .filter(
      (repository) =>
        repository.provider === "gitlab" &&
        repository.sourceBaseUrl === "https://gitlab.com",
    )
    .map((repository) => repository.externalRepositoryId);
  if (projectIds.length === 0) return repositories;
  const receipts = await prisma.gitLabProjectProvisioning.findMany({
    where: { workspaceId, projectId: { in: projectIds } },
    select: { projectId: true, phase: true, userId: true },
  });
  const blocked = new Set(
    receipts
      .filter((receipt) => receipt.phase !== "completed")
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
      repository.sourceBaseUrl !== "https://gitlab.com"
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
