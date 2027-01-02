import { scmProviderCapability } from "@reviewrouter/shared/scm";
import { assertDashboardRepositoryConfigMutationAllowed as authorize } from "../../../workspace-access/server";
import { createGitLabMutationContext } from "../../../source-connections/server";
import {
  loadDashboardRepository,
  assertRepositoryConfigMutable,
  type DashboardRepository,
} from "./dashboard-repository-guards";
import { getPrisma } from "../../../../platform/database/prisma";

/** Assemble SCM adapters at the setup boundary; workspace access owns policy. */
export async function assertDashboardScmRepositoryConfigMutationAllowed(
  workspaceId: string,
  repository: DashboardRepository,
) {
  const actor = await authorize(workspaceId, repository, {
    createContext: createGitLabMutationContext,
    reload: async (original) => {
      const current = await loadDashboardRepository({
        prisma: getPrisma(),
        workspaceId,
        repositoryId: original.id,
      });
      assertRepositoryConfigMutable(current);
      if (!scmProviderCapability(current.provider, "managedReviewSetup"))
        throw new Error("dashboard_action_stale");
      return current as Extract<DashboardRepository, { provider: "gitlab" }>;
    },
  });
  if (scmProviderCapability(repository.provider, "managedReviewSetup")) {
    // A Basic token installation can also be active. Only a completed project
    // setup may use workspace credentials and scheduling controls.
    const receipt = await getPrisma().gitLabProjectProvisioning.findFirst({
      where: {
        workspaceId,
        projectId: repository.externalRepositoryId,
        sourceBaseUrl: repository.sourceBaseUrl,
        phase: "completed",
      },
      select: { id: true },
    });
    if (!receipt) throw new Error("installation_not_active");
  }
  return actor;
}
