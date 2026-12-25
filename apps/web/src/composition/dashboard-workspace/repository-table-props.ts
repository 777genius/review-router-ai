import type { ContextConnectionMetadata } from "@reviewrouter/features-review-context-tools";
import type { WorkspaceReviewPolicy } from "@reviewrouter/features-review-config";
import type {
  DashboardReadinessRepository,
  DashboardRepositoryReadiness,
  ProviderLineSummary,
} from "../../features/provider-setup/server";
import type {
  RepositoryProviderFilter,
  RepositorySetupFilter,
} from "../../features/repository/public";
import type { DashboardWorkspace } from "../../features/source-connections/public";
import type { DashboardRepositoryAccessScope } from "../../features/repository/server";
import type { DashboardWorkspaceData } from "./dashboard-workspace-data";
import type { ProviderDialogProps } from "./repository-setup-progress";

export type RepositoryTableProps = {
  readonly workspacePaused: boolean;
  readonly workspace: DashboardWorkspace;
  readonly repositoryReadiness: readonly DashboardRepositoryReadiness<
    DashboardWorkspaceData["repositories"][number] &
      DashboardReadinessRepository
  >[];
  readonly health: DashboardWorkspaceData["health"];
  readonly provisioning: DashboardWorkspaceData["provisioning"];
  readonly repositoryConfigs: DashboardWorkspaceData["repositoryConfigs"];
  readonly providerSummaries: ReadonlyMap<string, ProviderLineSummary>;
  readonly workspacePolicy: WorkspaceReviewPolicy | null;
  readonly providerDialog: ProviderDialogProps;
  readonly contextConnections?:
    | readonly ContextConnectionMetadata[]
    | undefined;
  readonly mutationsEnabled: boolean;
  readonly workspaceKey: string;
  readonly initialWorkspaceParam: string | null;
  readonly searchQuery: string;
  readonly searchFilter: RepositorySetupFilter;
  readonly searchProvider: RepositoryProviderFilter;
  readonly selectedRepositoryFullName: string | null;
  readonly selectedRepositoryId: string | null;
  readonly directConfigRepositoryIds: ReadonlySet<string> | null;
  readonly hostedPool: DashboardWorkspaceData["hostedPool"];
  readonly hostedPoolMutationsEnabled: boolean;
  readonly gatewayReadiness: DashboardWorkspaceData["gatewayReadiness"];
  readonly repositoryScan: DashboardWorkspaceData["repositoryScan"];
  /** Opened right after a GitHub App install or access change. */
  readonly expectRepositoryScan: boolean;
  readonly activeInstallations: DashboardWorkspace["installations"];
  /** Set only for a workspace with GitLab sources. */
  readonly gitLabAccess?: DashboardRepositoryAccessScope["gitLab"];
};
