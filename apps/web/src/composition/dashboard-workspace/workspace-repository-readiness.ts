import { projectRepositorySetupStatus } from "@reviewrouter/features-workflow-provisioning";
import { resolveDashboardRepositoryReadiness } from "../../features/provider-setup/server";
import { isSetupRecoveryIssue } from "../../features/repository/public";
import type { DashboardWorkspaceData } from "./dashboard-workspace-data";
import { repositoryEffectiveConfigs } from "./dashboard-workspace-data";
import type { AccountsPage, AccountsResult } from "../../features/account-gateway/public";

export type WorkspaceRepositoryReadinessOptions = Readonly<{
  gatewayAccounts?: AccountsResult<AccountsPage> | undefined;
  providerSecretCheckFailedRepositoryFullName?: string | null;
}>;

export function resolveWorkspaceRepositoryReadiness(
  data: DashboardWorkspaceData,
  options: WorkspaceRepositoryReadinessOptions = {},
) {
  const provisioningByRepositoryId = new Map(
    data.provisioning.map((item) => [item.repositoryId, item] as const),
  );
  return resolveDashboardRepositoryReadiness({
    repositories: data.repositories.map((repository) => {
      const repositoryProvisioning = provisioningByRepositoryId.get(
        repository.id,
      );
      return {
        ...repository,
        setupStatus:
          repository.provider === "gitlab"
            ? repository.setupStatus
            : projectRepositorySetupStatus({
                workflowProvisioningStatus:
                  repositoryProvisioning?.status ?? null,
                legacySetupStatus: repository.setupStatus,
              }),
        setupNeedsAttention:
          repository.provider === "github" &&
          isSetupRecoveryIssue(repositoryProvisioning?.errorMessage ?? null),
        installedWorkflowRequirement:
          repositoryProvisioning?.installedWorkflowRequirement ?? null,
        workflowProvisioning:
          repository.provider === "github"
            ? (repositoryProvisioning ?? null)
            : null,
      };
    }),
    health: data.health,
    providerSetup: data.providerSetup,
    ...repositoryEffectiveConfigs(data.repositoryConfigs),
    hostedRepositories: data.hostedPool.repositories,
    gatewayAccounts: options.gatewayAccounts,
    gatewayReadiness: data.gatewayReadiness,
    runtimeReleases: data.runtimeReleases ?? null,
    providerSecretCheckFailedRepositoryFullName:
      options.providerSecretCheckFailedRepositoryFullName ?? null,
  });
}
