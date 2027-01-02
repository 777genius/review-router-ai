import { AccountGatewayAccountsSection } from "../../features/account-gateway/server";
import { setHostedRepositorySessionSourceClientAction } from "../../features/codex-oauth-rotating/adapters/actions/repository-session-source-actions";
import {
  importHostedPoolAccountClientAction,
  pollHostedPoolDeviceLoginClientAction,
  startHostedPoolDeviceLoginClientAction,
  setHostedPoolAccountStateClientAction,
  removeHostedPoolAccountClientAction,
} from "../../features/hosted-account-pool/adapters/actions/hosted-pool-account-actions";
import { HostedPoolSettingsPanel } from "../../features/hosted-account-pool/ui";
import { DashboardInstallRequestToast } from "../../features/source-connections/ui";
import { buildPendingOrganizationInstallRequest } from "../../features/source-connections/public";
import type { DashboardWorkspaceData } from "./dashboard-workspace-data";
import { DashboardActionToast } from "./dashboard-action-toast";
import { DashboardSectionHeader } from "./dashboard-section-header";

export function WorkspaceSetupSection({
  params,
  providerHubNav,
  workspace,
  hostedPool,
  hasWorkspaceWideAccess,
  mutationsEnabled,
}: {
  readonly params: Record<string, string | string[] | undefined>;
  readonly providerHubNav: React.ReactNode;
  readonly workspace: DashboardWorkspaceData["workspace"];
  readonly hostedPool: DashboardWorkspaceData["hostedPool"];
  readonly hasWorkspaceWideAccess: boolean;
  readonly mutationsEnabled: boolean;
}): React.ReactElement {
  return (
    <div
      id="dashboard-section-content"
      className="min-w-0 space-y-5 scroll-mt-28"
    >
      <DashboardInstallRequestToast
        request={buildPendingOrganizationInstallRequest(params)}
      />
      <DashboardActionToast params={params} selectedSection="setup" />
      <DashboardSectionHeader selectedSection="providers" />
      {providerHubNav}
      <AccountGatewayAccountsSection
        workspaceId={workspace.id}
        workspaceName={workspace.name}
        autoOpenAddAccount={params.dialog === "add-account"}
      />

      {hasWorkspaceWideAccess ? (
        <HostedPoolSettingsPanel
          workspaceId={workspace.id}
          view={hostedPool}
          mutationsEnabled={mutationsEnabled}
          actions={{
            importAccount: importHostedPoolAccountClientAction,
            startDeviceLogin: startHostedPoolDeviceLoginClientAction,
            pollDeviceLogin: pollHostedPoolDeviceLoginClientAction,
            setAccountState: setHostedPoolAccountStateClientAction,
            removeAccount: removeHostedPoolAccountClientAction,
            setRepositorySource: setHostedRepositorySessionSourceClientAction,
          }}
        />
      ) : (
        <section className="rounded-[1.5rem] border border-cyan-200/10 bg-slate-950/60 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]">
          <h3 className="text-sm font-semibold text-cyan-50">
            ChatGPT accounts for reviews
          </h3>
          <p className="mt-3 text-sm leading-6 text-slate-400">
            Only workspace owners and admins can connect ChatGPT sessions.
            GitHub and GitLab repository connections are on Repositories.
          </p>
        </section>
      )}
    </div>
  );
}
