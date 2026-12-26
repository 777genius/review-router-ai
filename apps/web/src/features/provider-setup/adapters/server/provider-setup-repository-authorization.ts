import { assertDashboardScmRepositoryConfigMutationAllowed as assertDashboardRepositoryConfigMutationAllowed } from "../../../repository/server";
import { type DashboardMutationActor } from "../../../workspace-access/server";
import { createDashboardRateLimitPolicy } from "../../../dashboard-mutations/server";
import {
  assertDashboardEntitlement,
  assertRepositoryConfigMutable,
  loadDashboardRepository,
  type DashboardRepository,
} from "../../../repository/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { safeDashboardErrorCode } from "../../../dashboard-mutations/public";
import type { ProviderSetupAssignmentResult } from "../../application/provider-setup-action-results";

type AuthorizedRepository = Readonly<{
  repository: DashboardRepository;
  actor: DashboardMutationActor;
}>;

/**
 * Authorizes each repository on its own: one the actor cannot change is
 * reported and the others continue. Entitlement and the rate limit are
 * checked before any write.
 */
export async function authorizeRepositories(
  workspaceId: string,
  repositoryIds: readonly string[],
): Promise<
  Readonly<{
    allowed: readonly AuthorizedRepository[];
    refused: readonly ProviderSetupAssignmentResult[];
  }>
> {
  const prisma = getPrisma();
  const allowed: AuthorizedRepository[] = [];
  const refused: ProviderSetupAssignmentResult[] = [];
  let entitled = false;
  for (const repositoryId of [...new Set(repositoryIds)]) {
    let fullName = "";
    try {
      const repository = await loadDashboardRepository({
        prisma,
        workspaceId,
        repositoryId,
      });
      assertRepositoryConfigMutable(repository);
      const actor = await assertDashboardRepositoryConfigMutationAllowed(
        workspaceId,
        repository,
      );
      fullName = repository.fullName;
      if (!entitled) {
        await assertDashboardEntitlement({
          prisma,
          workspaceId,
          actor: actor.actor,
          feature: "action_control_plane",
        });
        entitled = true;
      }
      await createDashboardRateLimitPolicy(
        prisma,
      ).assertReviewConfigSaveAllowed({
        workspaceId,
        resourceId: repositoryId,
      });
      allowed.push({ repository, actor });
    } catch (error) {
      if (isEntitlementError(error)) throw error;
      const code = safeDashboardErrorCode(error);
      refused.push({
        repositoryId,
        fullName,
        status:
          code === "repository_config_mutation_forbidden" ||
          code === "repository_mutation_forbidden" ||
          code === "workspace_mutation_forbidden"
            ? "denied"
            : "failed",
        error: code,
      });
    }
  }
  return { allowed, refused };
}

function isEntitlementError(error: unknown): boolean {
  return (
    error instanceof Error && error.message.startsWith("entitlement_denied:")
  );
}
