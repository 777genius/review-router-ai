import { scmProviderCapability } from "@reviewrouter/shared/scm";
import type { GitLabConnectionDependencies } from "@reviewrouter/features-auth/gitlab-connection";
import type { GitLabInstance } from "@reviewrouter/shared/scm";
import { withGitLabConnection } from "@reviewrouter/features-auth/gitlab-connection";
import { readGitLabProjectMutationPermission } from "@reviewrouter/features-gitlab-integration";
import {
  assertDashboardActorCurrent,
  repositoryPermissionAllowsCapability,
  type DashboardMutationActor,
  type DashboardRepositoryCapability,
  type DashboardMutationAccessSource,
} from "../../../auth/server";
import { DashboardMutationRefusedError } from "../../../dashboard-mutations/server";

export type GitLabMutationRepository = Readonly<{
  id: string;
  workspaceId: string;
  provider: "gitlab";
  sourceBaseUrl: string;
  externalRepositoryId: string;
  fullName: string;
  gitlabInstallationId: string;
  scmRepositoryIdentityId: string | null;
  scmRepositoryIdentityVersion: number | null;
  updatedAt: Date;
}>;
export type GitLabMutationDependencies = Readonly<{
  createContext(sourceBaseUrl: string): Promise<{
    connection: GitLabConnectionDependencies;
    instance: GitLabInstance;
  }>;
  reload(
    repository: GitLabMutationRepository,
  ): Promise<GitLabMutationRepository>;
}>;

export async function assertGitLabRepositoryMutationAccess(
  input: {
    readonly workspaceId: string;
    readonly actor: DashboardMutationActor;
    readonly repository: GitLabMutationRepository;
    readonly capability: DashboardRepositoryCapability;
  },
  dependencies: GitLabMutationDependencies,
): Promise<Extract<DashboardMutationAccessSource, { source: "repo_manager" }>> {
  const { actor, repository } = input;
  if (repository.workspaceId !== input.workspaceId)
    throw new Error("repository_not_found");
  const context = await dependencies.createContext(repository.sourceBaseUrl);
  return withGitLabConnection(
    context.connection,
    async (lease, assertCurrent) => {
      if (
        lease.userId !== actor.userId ||
        !["read_api", "api"].includes(lease.scope)
      )
        throw new DashboardMutationRefusedError(
          "repository_config_mutation_forbidden",
        );
      const permission = await readGitLabProjectMutationPermission({
        instance: context.instance,
        accessToken: lease.accessToken,
        projectId: repository.externalRepositoryId,
        externalUserId: lease.externalUserId,
        fullName: repository.fullName,
        assertCurrent,
      }).catch((error: unknown) => {
        const code = error instanceof Error ? error.message : "";
        // The connection owner invalidates the lease on 401. Leave its
        // session and grant checks intact, including mid-request revocation.
        if (
          code === "gitlab_api_error_401" ||
          code.startsWith("gitlab_connection_")
        )
          throw error;
        if (
          code === "gitlab_api_error_403" ||
          code === "gitlab_api_error_404" ||
          code === "repository_mutation_forbidden"
        )
          throw new DashboardMutationRefusedError(
            "repository_config_mutation_forbidden",
          );
        throw new Error("gitlab_project_permission_unavailable", {
          cause: error,
        });
      });
      await assertDashboardActorCurrent(actor);
      await assertCurrent();
      const current = await dependencies.reload(repository);
      if (
        !scmProviderCapability(current.provider, "managedReviewSetup") ||
        current.sourceBaseUrl !== repository.sourceBaseUrl ||
        current.externalRepositoryId !== repository.externalRepositoryId ||
        current.gitlabInstallationId !== repository.gitlabInstallationId ||
        current.scmRepositoryIdentityId !==
          repository.scmRepositoryIdentityId ||
        current.scmRepositoryIdentityVersion !==
          repository.scmRepositoryIdentityVersion ||
        current.updatedAt.getTime() !== repository.updatedAt.getTime()
      )
        throw new Error("dashboard_action_stale");
      if (
        !repositoryPermissionAllowsCapability({ permission }, input.capability)
      )
        throw new DashboardMutationRefusedError(
          "repository_config_mutation_forbidden",
        );
      await assertDashboardActorCurrent(actor);
      await assertCurrent();
      return {
        source: "repo_manager",
        scmProvider: "gitlab",
        gitlabGrant: { id: lease.authorizationId, revision: lease.revision },
        capability: input.capability,
        permission,
        roleName: null,
      };
    },
  );
}
