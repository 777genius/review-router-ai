import { isHostedCodexPoolEnabled } from "@reviewrouter/platform-config";
import { assertDashboardMutationAllowed } from "../../../workspace-access/adapters/server/dashboard-mutations";
import { assertDashboardEntitlement } from "../../../repository/adapters/server/dashboard-repository-guards";
import { getPrisma } from "../../../../platform/database/prisma";
import { type HostedPoolDashboardMutationDependencies } from "./hosted-pool-dashboard";
import { createPrismaHostedPoolDashboardMutationPort } from "./prisma-hosted-pool-mutations";

export function createHostedPoolDashboardMutationDependencies(): HostedPoolDashboardMutationDependencies {
  const prisma = getPrisma();
  return {
    featureEnabled: isHostedCodexPoolEnabled(),
    authorizeWorkspaceAdmin: async (workspaceId) => {
      const actor = await assertDashboardMutationAllowed(workspaceId);
      return { actor: actor.actor };
    },
    assertEntitled: async (workspaceId, actor) =>
      assertDashboardEntitlement({
        prisma,
        workspaceId,
        actor,
        feature: "hosted_codex_pool",
      }),
    getRepository: async (repositoryId) =>
      prisma.repositoryConnection.findUnique({
        where: { id: repositoryId },
        select: {
          id: true,
          workspaceId: true,
          fullName: true,
          visibility: true,
        },
      }),
    mutations: createPrismaHostedPoolDashboardMutationPort({
      prisma,
      env: process.env,
    }),
    now: () => new Date(),
  };
}
