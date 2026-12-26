import type { GitLabReviewStatusDependencies } from "../../features/source-connections/server";
import {
  loadDashboardGatewayAccounts,
  loadDashboardPersonalAccounts,
} from "../../features/account-gateway/server";
import { isGatewayProviderSetupReady } from "../../features/provider-setup/server";

/** Same account/catalog observation used by repository readiness, without
 * reserving a Gateway execution or quota. Called once for the selected project. */
export const gitLabReviewStatusDependencies: GitLabReviewStatusDependencies = {
  async readModelAvailability(workspaceId, configuration) {
    const personal = await loadDashboardPersonalAccounts(workspaceId);
    const accounts = await loadDashboardGatewayAccounts(workspaceId, personal, [
      configuration,
    ]);
    return accounts.status === "ok"
      ? isGatewayProviderSetupReady(configuration, accounts)
      : undefined;
  },
};
