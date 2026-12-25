import type { PrismaClient } from "@reviewrouter/platform-db";
import type {
  GitLabRepositoryContext,
  GitLabRepositoryIdentity,
  GitLabRepositoryPort,
} from "@reviewrouter/features-gitlab-integration";

export class PrismaGitLabRepositoryRegistry implements GitLabRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  async findRepositoryByGitLabProjectIdentity(
    identity: GitLabRepositoryIdentity,
  ): Promise<GitLabRepositoryContext | null> {
    const repository = await this.prisma.repositoryConnection.findUnique({
      where: {
        provider_externalRepositoryId_sourceBaseUrl: {
          provider: "gitlab",
          externalRepositoryId: identity.gitlabProjectId,
          sourceBaseUrl: identity.sourceBaseUrl,
        },
      },
      select: {
        id: true,
        workspaceId: true,
        externalRepositoryId: true,
        sourceBaseUrl: true,
        fullName: true,
        owner: true,
        selected: true,
        gitlabInstallation: { select: { status: true } },
      },
    });
    const setup = await this.prisma.gitLabProjectProvisioning.findUnique({
      where: {
        sourceBaseUrl_projectId: {
          sourceBaseUrl: identity.sourceBaseUrl,
          projectId: identity.gitlabProjectId,
        },
      },
      select: { workspaceId: true, phase: true, accountId: true },
    });
    // An unfinished managed setup is an authoritative denial even before an
    // inventory row exists. Do not allow a static fallback to bypass it.
    if (!repository) {
      if (setup) throw new Error("repository_not_selected");
      return null;
    }

    // Return deselected records too: the application denies them, while the
    // fallback registry must not reinterpret the DB denial as a missing row.
    return {
      workspaceId: repository.workspaceId,
      repositoryId: repository.id,
      gitlabProjectId: repository.externalRepositoryId,
      sourceBaseUrl: repository.sourceBaseUrl,
      fullName: repository.fullName,
      owner: repository.owner,
      ...(setup ? { requiresJobToken: true } : {}),
      ...(setup?.accountId ? { publisherAccountId: setup.accountId } : {}),
      selected:
        repository.selected &&
        (!setup ||
          (setup.phase === "completed" &&
            setup.workspaceId === repository.workspaceId)),
      installationStatus: repository.gitlabInstallation?.status ?? "removed",
    };
  }
}
