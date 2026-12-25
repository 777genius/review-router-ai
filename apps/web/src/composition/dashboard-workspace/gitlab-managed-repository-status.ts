import type { PrismaClient } from "@reviewrouter/platform-db";
import {
  gitLabInstanceId,
  resolveGitLabRuntimeImages,
} from "@reviewrouter/features-gitlab-integration";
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
  readonly (Repository & {
    readonly gitLabConnectedByViewer?: boolean;
    readonly gitLabInstanceId?: string;
  })[]
> {
  const gitLab = repositories.filter(
    (repository) => repository.provider === "gitlab",
  );
  if (gitLab.length === 0) return repositories;
  // Project ids repeat across instances.
  const key = (sourceBaseUrl: string, projectId: string) =>
    `${sourceBaseUrl}\n${projectId}`;
  const receipts = await prisma.gitLabProjectProvisioning.findMany({
    where: {
      workspaceId,
      sourceBaseUrl: {
        in: [...new Set(gitLab.map((item) => item.sourceBaseUrl))],
      },
      projectId: { in: gitLab.map((item) => item.externalRepositoryId) },
    },
    select: {
      sourceBaseUrl: true,
      projectId: true,
      phase: true,
      managedBranchState: true,
      managedBranchRuntimeImage: true,
      userId: true,
    },
  });
  const byProject = new Map(
    receipts.map((receipt) => [
      key(receipt.sourceBaseUrl, receipt.projectId),
      receipt,
    ]),
  );
  return repositories.map((repository) => {
    if (repository.provider !== "gitlab") return repository;
    const receipt = byProject.get(
      key(repository.sourceBaseUrl, repository.externalRepositoryId),
    );
    const userInstance = repository.sourceBaseUrl !== gitLabDotComBaseUrl;
    // Basic setup on a user instance has no receipt: nothing to continue.
    if (userInstance && !receipt) return repository;
    const blocked =
      receipt !== undefined &&
      (receipt.phase !== "completed" ||
        (receipt.managedBranchState !== null &&
          receipt.managedBranchState !== "ready") ||
        (supportedRuntimeImages !== null &&
          receipt.managedBranchRuntimeImage !== null &&
          !supportedRuntimeImages.has(receipt.managedBranchRuntimeImage)));
    return {
      ...repository,
      ...(blocked ? { setupStatus: "needs_attention" as const } : {}),
      gitLabConnectedByViewer:
        receipt !== undefined && receipt.userId === viewerUserId,
      ...(userInstance
        ? { gitLabInstanceId: gitLabInstanceId(repository.sourceBaseUrl) }
        : {}),
    };
  });
}
