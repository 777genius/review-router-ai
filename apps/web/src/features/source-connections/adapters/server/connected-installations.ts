import type { DashboardWorkspaceScope } from "../../../workspace-access/adapters/server/dashboard-mutations";
import { getPrisma } from "../../../../platform/database/prisma";

export async function countConnectedGitHubInstallations(
  workspaceScope: DashboardWorkspaceScope,
): Promise<number> {
  if (workspaceScope.kind === "none") {
    return 0;
  }

  return getPrisma().gitHubInstallation.count({
    where: {
      status: "active",
      ...(workspaceScope.kind === "workspace_ids"
        ? { workspaceId: { in: [...workspaceScope.workspaceIds] } }
        : {}),
    },
  });
}
