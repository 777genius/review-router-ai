import { AccountGatewayAccountsSection } from "../../features/account-gateway/server";
import type { ContextConnectionMetadata } from "@reviewrouter/features-review-context-tools";
import { WorkspaceOtherSettings } from "../../features/provider-setup/ui";
import { Badge, LinkButton } from "@reviewrouter/ui";
import {
  RepositoryFirstRunGuide,
  repositoryScanKey,
} from "../../features/repository/ui";
import { readApiKeySetupIntent } from "../../features/provider-catalog/public";
import { projectRepositorySetupStatus } from "@reviewrouter/features-workflow-provisioning";
import {
  defaultWorkspaceReviewPolicy,
  effectiveReviewSettings,
} from "@reviewrouter/features-review-config";
import { WorkspaceSourceConnectionPanel } from "../../features/dashboard-workspace/server";
import { isGitLabAccountConnectionConfigured } from "../../features/source-connections/server";
import {
  type DashboardRepositoryAccessScope,
  OrgRulesetAdvancedCard,
} from "../../features/repository/server";
import {
  resolveDashboardRepositoryReadiness,
  ProviderLine,
  ProviderList,
  ProviderSetupDialog,
  type ProviderSetupDialogTarget,
} from "../../features/provider-setup/server";
import { enableOrgRulesetWorkflowClientAction } from "../../features/provider-setup/adapters/actions/org-ruleset-actions";
import { setHostedRepositorySessionSourceClientAction } from "../../features/codex-oauth-rotating/adapters/actions/repository-session-source-actions";
import {
  importHostedPoolAccountClientAction,
  pollHostedPoolDeviceLoginClientAction,
  startHostedPoolDeviceLoginClientAction,
  setHostedPoolAccountStateClientAction,
  removeHostedPoolAccountClientAction,
} from "../../features/hosted-account-pool/adapters/actions/hosted-pool-account-actions";
import {
  isRepositoryAvailableForSetup,
  readRepositorySetupFilter,
  readRepositoryProviderFilter,
  showsFirstRunGuide,
  summarizeRepositorySetup,
  isSetupRecoveryIssue,
} from "../../features/repository/public";
import type { ReviewModelOption } from "../../features/provider-catalog/server";
import { DashboardInstallRequestToast } from "../../features/source-connections/ui";
import { ProvidersHubNav } from "../../features/dashboard-navigation/ui";
import {
  dashboardSectionHref,
  type DashboardSection,
} from "../../features/dashboard-navigation/public";
import {
  credentialStepLabel,
  credentialStepOf,
  isProviderSecretCheckError,
} from "../../features/provider-setup/public";
import { HostedPoolSettingsPanel } from "../../features/hosted-account-pool/ui";
import { buildPendingOrganizationInstallRequest } from "../../features/source-connections/public";
import {
  type GatewayAgentProfileOption,
  type AccountsPage,
  type AccountsResult,
} from "../../features/account-gateway/public";
import {
  type DashboardWorkspaceData,
  repositoryEffectiveConfigs,
} from "./dashboard-workspace-data";
import { readParam } from "./dashboard-search-params";
import { DashboardActionToast } from "./dashboard-action-toast";
import { RepositoryAccessRefreshNotice } from "./repository-access-refresh";
import {
  providerLabelWithModel,
  repositoryProviderContext,
  workspaceProviderSummary,
  repositoryProviderSummary,
} from "./workspace-provider-summaries";
import { DashboardSectionHeader } from "./dashboard-section-header";
import { RepositoryTable } from "./repository-table";
import { WorkspaceDiagnostics } from "./workspace-diagnostics";
import { WorkspacePolicySection } from "./workspace-policy-section";
import { WorkspaceActionNotice } from "./workspace-action-notice";
import { ProviderUsageSection } from "./provider-usage-section";
export { listDashboardRepositoryAccess } from "../../features/repository/server";

export function WorkspaceCard({
  data,
  mutationsEnabled,
  selectedSection,
  params,
  repositoryAccess,
  workspaceKey,
  appInstallUrl,
  modelOptions,
  gatewayAccounts,
  agentProfileOptions = [],
  contextConnections = [],
}: {
  readonly data: DashboardWorkspaceData;
  readonly mutationsEnabled: boolean;
  readonly selectedSection: DashboardSection;
  readonly params: Record<string, string | string[] | undefined>;
  readonly repositoryAccess: DashboardRepositoryAccessScope;
  readonly workspaceKey: string;
  readonly appInstallUrl: string | null;
  readonly modelOptions: readonly ReviewModelOption[];
  readonly gatewayAccounts?: AccountsResult<AccountsPage> | undefined;
  readonly contextConnections?:
    | readonly ContextConnectionMetadata[]
    | undefined;
  readonly agentProfileOptions?:
    | readonly GatewayAgentProfileOption[]
    | undefined;
}): React.ReactElement {
  const {
    hasWorkspaceWideAccess,
    workspace,
    repositoryCount,
    repositories,
    health,
    provisioning,
    providerSetup,
    gatewayReadiness,
    repositoryConfigs,
    orgRuleset,
    hostedPool,
    repositoryScan = null,
  } = data;
  const keySetupIntent = readApiKeySetupIntent(params, workspace.id);
  const providerHubNav =
    selectedSection === "setup" || selectedSection === "providers" ? (
      <ProvidersHubNav
        selectedSection={selectedSection}
        providersHref={dashboardSectionHref("providers", workspaceKey)}
        connectionsHref={dashboardSectionHref("setup", workspaceKey)}
      />
    ) : null;
  const continuationRepositories = keySetupIntent?.repositoryIds.map((id) =>
    repositories.find(
      (repository) =>
        repository.id === id && isRepositoryAvailableForSetup(repository),
    ),
  );
  const keySetupTarget: ProviderSetupDialogTarget | null =
    !keySetupIntent || selectedSection !== "providers"
      ? null
      : keySetupIntent.repositoryIds.length === 0
        ? { kind: "workspace" }
        : continuationRepositories?.some((repository) => !repository)
          ? null
          : continuationRepositories?.length === 1
            ? {
                kind: "repository",
                repository: repositoryProviderContext({
                  workspace,
                  repository: continuationRepositories[0]!,
                  summary: repositoryProviderSummary(
                    data,
                    continuationRepositories[0]!.id,
                  ),
                  allowOrganizationSecrets: hasWorkspaceWideAccess,
                  canManageCredentials: mutationsEnabled,
                }),
              }
            : {
                kind: "repositories",
                repositories: continuationRepositories!.map((repository) => ({
                  id: repository!.id,
                  fullName: repository!.fullName,
                })),
              };
  // Setup intentionally does not request policy. Its absent projection says
  // nothing about saved policy and must never enter the policy creation flow.
  if (selectedSection === "setup")
    return (
      <div
        id="dashboard-section-content"
        className="min-w-0 space-y-5 scroll-mt-28"
      >
        <DashboardInstallRequestToast
          request={buildPendingOrganizationInstallRequest(params)}
        />
        <DashboardActionToast
          params={params}
          selectedSection={selectedSection}
        />
        <DashboardSectionHeader selectedSection="providers" />
        {providerHubNav}
        <AccountGatewayAccountsSection
          workspaceId={workspace.id}
          workspaceName={workspace.name}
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
  if (selectedSection === "usage")
    return (
      <div id="dashboard-section-content" className="min-w-0 space-y-5">
        <ProviderUsageSection workspaceId={workspace.id} />
      </div>
    );
  if (selectedSection === "providers")
    return (
      <div
        id="dashboard-section-content"
        className="min-w-0 space-y-5 scroll-mt-28"
      >
        <DashboardActionToast
          params={params}
          selectedSection={selectedSection}
        />
        <DashboardSectionHeader selectedSection="providers" />
        {providerHubNav}
        {keySetupIntent && keySetupTarget ? (
          <ProviderSetupDialog
            workspaceId={workspace.id}
            target={keySetupTarget}
            mode={keySetupTarget.kind === "workspace" ? "add" : "choose"}
            mutationsEnabled={mutationsEnabled}
            modelOptions={modelOptions}
            gatewayAccounts={gatewayAccounts}
            agentProfileOptions={agentProfileOptions}
            initialIntent={keySetupIntent}
            initiallyOpen
            triggerLabel="Continue provider setup"
          />
        ) : keySetupIntent ? (
          <p role="status" className="text-sm text-amber-100">
            Choose your repositories again in Repositories to continue provider
            setup.
          </p>
        ) : null}
        {data.providerList ? (
          <ProviderList
            view={data.providerList}
            mutationsEnabled={mutationsEnabled}
            modelOptions={modelOptions}
            gatewayAccounts={gatewayAccounts}
            agentProfileOptions={agentProfileOptions}
            accessRightsHref={dashboardSectionHref("other", workspaceKey)}
          />
        ) : (
          <p className="max-w-3xl text-sm leading-6 text-slate-400">
            The providers list is for members of this workspace. You can choose
            a provider for a repository you maintain from its row in
            Repositories.
          </p>
        )}
      </div>
    );
  if (selectedSection === "other")
    return (
      <div
        id="dashboard-section-content"
        className="min-w-0 space-y-5 scroll-mt-28"
      >
        <DashboardActionToast
          params={params}
          selectedSection={selectedSection}
        />
        <DashboardSectionHeader selectedSection="other" />
        <WorkspaceOtherSettings
          workspaceId={workspace.id}
          reviewsPaused={data.reviewsPaused === true}
          reviewDraftPullRequests={data.reviewDraftPullRequests === true}
          providerManagementAdminOnly={
            data.providerManagementAdminOnly === true
          }
          canEdit={mutationsEnabled && data.canEditOtherSettings === true}
          mutationsEnabled={mutationsEnabled}
        />
      </div>
    );
  // Settings come from the stored workspace document; a workspace without
  // one shows the built-in settings its first save creates.
  const workspaceSettings = effectiveReviewSettings(
    data.workspacePolicy ?? defaultWorkspaceReviewPolicy(),
    null,
  );
  const defaultSummary = workspaceProviderSummary(data);
  const providerDialog = {
    workspaceId: workspace.id,
    mutationsEnabled,
    modelOptions,
    gatewayAccounts,
    agentProfileOptions,
    initialIntent: keySetupIntent ?? undefined,
  } as const;
  const requestedRepositoryFullName = readParam(params.repository);
  const requestedRepositoryId = readParam(params.repository_id);
  const providerSecretCheckFailedRepositoryFullName =
    isProviderSecretCheckError(readParam(params.error))
      ? requestedRepositoryFullName
      : null;
  const repositorySearchQuery = readParam(params.q);
  const repositorySearchFilter = readRepositorySetupFilter((name) =>
    readParam(params[name]),
  );
  const matchingRepositories = repositories.filter(
    (repository) => repository.fullName === requestedRepositoryFullName,
  );
  const requestedRepository = requestedRepositoryId
    ? repositories.find(
        (repository) =>
          repository.id === requestedRepositoryId &&
          repository.fullName === requestedRepositoryFullName,
      )
    : matchingRepositories.length === 1
      ? matchingRepositories[0]
      : undefined;
  const selectedRepository = requestedRepository ?? null;
  const selectedRepositoryLegacy =
    selectedRepository != null &&
    repositoryConfigs.some(
      (item) =>
        item.repositoryId === selectedRepository.id &&
        item.status === "resave_required" &&
        item.expectedVersion != null,
    );
  const provisioningByRepositoryId = new Map(
    provisioning.map((item) => [item.repositoryId, item] as const),
  );
  const repositoryReadiness = resolveDashboardRepositoryReadiness({
    repositories: repositories.map((repository) => {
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
    health,
    providerSetup,
    ...repositoryEffectiveConfigs(repositoryConfigs),
    hostedRepositories: hostedPool.repositories,
    gatewayAccounts,
    gatewayReadiness,
    runtimeReleases: data.runtimeReleases ?? null,
    providerSecretCheckFailedRepositoryFullName:
      providerSecretCheckFailedRepositoryFullName || null,
  });
  const repositoryStates = repositoryReadiness.map(({ state }) => state);
  const workspaceHealth = summarizeRepositorySetup(repositoryStates);
  const firstRunGuide = showsFirstRunGuide(repositoryStates);
  const workspaceProviderStep = data.canSetDefaultProvider ? (
    <ProviderLine
      {...providerDialog}
      summary={defaultSummary}
      target={{ kind: "workspace" }}
    />
  ) : defaultSummary.profile ? (
    <p className="text-sm leading-6 text-slate-400">
      Reviews use the workspace default provider,{" "}
      {providerLabelWithModel(defaultSummary.profile)}.
    </p>
  ) : (
    <p role="status" className="text-sm leading-6 text-amber-100">
      This workspace has no default provider. Choose a provider for a repository
      below, or ask a workspace owner or admin to set a default.
    </p>
  );
  const activeInstallations = workspace.installations.filter(
    (installation) => installation.status === "active",
  );
  const selectedProviderContext =
    selectedRepository && !selectedRepositoryLegacy
      ? repositoryProviderContext({
          workspace,
          repository: selectedRepository,
          summary: repositoryProviderSummary(data, selectedRepository.id),
          allowOrganizationSecrets: hasWorkspaceWideAccess,
          canManageCredentials:
            mutationsEnabled &&
            selectedRepository.selected &&
            !selectedRepository.archived,
        })
      : null;
  const selectedCredentialStep = selectedProviderContext?.effective
    ? credentialStepOf(selectedProviderContext.effective)
    : null;
  const setupReadyEnableReviewAction =
    readParam(params.notice) === "setup_pr_ready" && selectedProviderContext ? (
      selectedProviderContext.effective?.credentialKind ===
      "gateway_binding" ? (
        <LinkButton
          href={dashboardSectionHref("setup", workspaceKey)}
          size="sm"
        >
          Manage accounts
        </LinkButton>
      ) : selectedCredentialStep ? (
        <ProviderSetupDialog
          {...providerDialog}
          target={{ kind: "repository", repository: selectedProviderContext }}
          initialStep="credentials"
          triggerLabel={credentialStepLabel(selectedCredentialStep)}
          triggerVariant="solid"
          triggerSize="sm"
          triggerClassName="rounded-xl"
        />
      ) : null
    ) : null;

  return (
    <>
      <div
        id="dashboard-section-content"
        className="min-w-0 space-y-5 scroll-mt-28"
      >
        <DashboardInstallRequestToast
          request={buildPendingOrganizationInstallRequest(params)}
        />
        <DashboardActionToast
          params={params}
          selectedSection={selectedSection}
          secondaryAction={setupReadyEnableReviewAction}
        />
        <DashboardSectionHeader
          selectedSection={selectedSection}
          repositoryCount={repositoryCount}
          workspaceHealth={workspaceHealth}
          defaultProvider={defaultSummary}
        />
        {!hasWorkspaceWideAccess || repositoryAccess.status !== "ready" ? (
          <RepositoryAccessRefreshNotice
            repositoryAccess={repositoryAccess}
            workspaceKey={workspaceKey}
            selectedSection={selectedSection}
          />
        ) : null}
        <WorkspaceActionNotice params={params} orgRuleset={orgRuleset} />
        {hasWorkspaceWideAccess && selectedSection === "policy" ? (
          <a
            className="inline-block text-sm text-cyan-200 underline"
            href={`/dashboard/context-tools?workspaceId=${encodeURIComponent(workspace.id)}`}
          >
            Manage HTTPS MCP context connections
          </a>
        ) : null}

        {selectedSection === "repositories" ? (
          <>
            <WorkspaceSourceConnectionPanel
              workspaceId={workspace.id}
              workspaceKey={workspaceKey}
              installations={activeInstallations}
              gitLabInstallations={workspace.gitLabInstallations}
              gitLabAccountAvailable={isGitLabAccountConnectionConfigured()}
              repositories={repositories}
              scanQueryKey={
                repositoryScan
                  ? repositoryScanKey(repositoryScan.actorId, workspace.id)
                  : null
              }
              hasWorkspaceWideAccess={hasWorkspaceWideAccess}
              mutationsEnabled={mutationsEnabled}
            />
            {firstRunGuide ? (
              <RepositoryFirstRunGuide providerStep={workspaceProviderStep} />
            ) : defaultSummary.profile ? null : (
              workspaceProviderStep
            )}
            <RepositoryTable
              workspacePaused={data.reviewsPaused === true}
              workspace={workspace}
              repositoryReadiness={repositoryReadiness}
              health={health}
              provisioning={provisioning}
              repositoryConfigs={repositoryConfigs}
              providerSummaries={
                new Map(
                  repositories.map((repository) => [
                    repository.id,
                    repositoryProviderSummary(data, repository.id),
                  ]),
                )
              }
              workspacePolicy={data.workspacePolicy}
              providerDialog={providerDialog}
              contextConnections={contextConnections}
              mutationsEnabled={mutationsEnabled}
              workspaceKey={workspaceKey}
              initialWorkspaceParam={readParam(params.workspace) || null}
              searchQuery={repositorySearchQuery}
              searchFilter={repositorySearchFilter}
              searchProvider={readRepositoryProviderFilter(
                readParam(params.provider),
              )}
              selectedRepositoryFullName={selectedRepository?.fullName ?? null}
              selectedRepositoryId={selectedRepository?.id ?? null}
              directConfigRepositoryIds={
                hasWorkspaceWideAccess
                  ? null
                  : repositoryAccess.directConfigRepositoryIds
              }
              hostedPool={hostedPool}
              hostedPoolMutationsEnabled={
                mutationsEnabled && hasWorkspaceWideAccess
              }
              gatewayReadiness={gatewayReadiness}
              repositoryScan={repositoryScan}
              expectRepositoryScan={
                readParam(params.notice) === "app_installed"
              }
              activeInstallations={activeInstallations}
            />
            {hasWorkspaceWideAccess ? (
              <OrgRulesetAdvancedCard
                enableOrgRulesetWorkflow={enableOrgRulesetWorkflowClientAction}
                workspace={workspace}
                orgRuleset={orgRuleset}
                mutationsEnabled={mutationsEnabled}
                appInstallUrl={appInstallUrl}
                permissionUpgradeNeeded={
                  readParam(params.error) === "org_admin_permission_required" ||
                  readParam(params.error) ===
                    "org_ruleset_permission_update_pending"
                }
              />
            ) : null}
          </>
        ) : null}

        {selectedSection === "policy" ? (
          <WorkspacePolicySection
            data={data}
            workspaceSettings={workspaceSettings}
            defaultSummary={defaultSummary}
            workspaceKey={workspaceKey}
            contextConnections={contextConnections}
            mutationsEnabled={mutationsEnabled}
          />
        ) : null}

        {selectedSection === "repositories" &&
        repositories.some(
          (repository) => repository.visibility === "public",
        ) ? (
          <div className="rounded-xl border border-cyan-200/10 bg-slate-950/50 p-4 text-sm leading-6 text-slate-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Badge tone="neutral">Public repo default</Badge>
              <span className="font-mono text-[0.65rem] font-semibold uppercase tracking-[0.16em] text-slate-500">
                Fork PR protection
              </span>
            </div>
            <p>
              Fork pull request reviews are skipped by default when a
              secret-backed provider is used. This keeps provider secrets out of
              untrusted fork code paths; maintainers can add a trusted rerun
              flow later.
            </p>
          </div>
        ) : null}

        {selectedSection === "diagnostics" ? (
          <WorkspaceDiagnostics
            workspace={workspace}
            workspaceHealth={workspaceHealth}
            supportDiagnostics={data.supportDiagnostics}
            outboxFailures={data.outboxFailures}
            hasWorkspaceWideAccess={hasWorkspaceWideAccess}
            mutationsEnabled={mutationsEnabled}
          />
        ) : null}
      </div>
    </>
  );
}
