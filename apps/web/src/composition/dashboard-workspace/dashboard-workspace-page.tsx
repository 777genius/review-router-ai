import {
  loadGatewayAgentProfileOptions,
  AccountGatewayAccountsSection,
  loadDashboardGatewayAccounts,
  hydrateDashboardGatewayAccounts,
  loadDashboardPersonalAccounts,
  productionGatewayModelAccounts,
} from "../../features/account-gateway/server";
import { ReviewStatisticsSection } from "../../features/review-statistics/server";
import { ReviewHistorySection } from "../../features/review-history/server";
import { ReviewSkillsSection } from "../../features/review-skills/server";
import { listDashboardContextConnections } from "../../features/context-tools/server";
import type { ContextConnectionMetadata } from "@reviewrouter/features-review-context-tools";
import { WorkspaceOtherSettings } from "../../features/provider-setup/ui";
import { Badge, LinkButton } from "@reviewrouter/ui";
import {
  RepositoryFirstRunGuide,
  WorkspaceReviewSettingsForm,
  repositoryScanKey,
} from "../../features/repository/ui";
import { readApiKeySetupIntent } from "../../features/provider-catalog/public";
import {
  ProviderModelCatalogProvider,
  GatewayModelAccountsProvider,
  PersonalConnectProvider,
} from "../../features/account-gateway/ui";
import {
  listGatewayModelAccounts,
  getGatewayModelAccount,
} from "../../features/account-gateway/adapters/actions/gateway-model-account-actions";
import { projectRepositorySetupStatus } from "@reviewrouter/features-workflow-provisioning";
import { notFound, redirect } from "next/navigation";
import {
  defaultWorkspaceReviewPolicy,
  effectiveReviewSettings,
  reviewProviderModeOf,
} from "@reviewrouter/features-review-config";
import {
  loadDashboardBaseShellData,
  loadDashboardShellData,
  WorkspaceSourceConnectionPanel,
} from "../../features/dashboard-workspace/server";
import {
  type DashboardRepositoryAccessScope,
  OrgRulesetAdvancedCard,
} from "../../features/repository/server";
export { listDashboardRepositoryAccess } from "../../features/repository/server";
import { getGitHubAppInstallUrl } from "../../features/source-connections/server";
import {
  resolveDashboardRepositoryReadiness,
  ProviderLine,
  ProviderList,
  ProviderSetupDialog,
  type ProviderSetupDialogTarget,
} from "../../features/provider-setup/server";
import { retryOutboxEventClientAction } from "../../features/repository/adapters/actions/outbox-retry-actions";
import { enableOrgRulesetWorkflowClientAction } from "../../features/provider-setup/adapters/actions/org-ruleset-actions";
import { saveWorkspaceReviewConfigClientAction } from "../../features/provider-setup/adapters/actions/review-config-actions";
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
  showsFirstRunGuide,
  summarizeRepositorySetup,
  isSetupRecoveryIssue,
} from "../../features/repository/public";
import {
  getReviewModelOptions,
  getProviderModelCatalogs,
  type ReviewModelOption,
} from "../../features/provider-catalog/server";
import {
  FormSubmitButton,
  DashboardActionForm,
} from "../../features/dashboard-mutations/ui";
import { NavigationContentReady } from "../../features/site-chrome/ui";
import { DashboardInstallRequestToast } from "../../features/source-connections/ui";
import { ProvidersHubNav } from "../../features/dashboard-navigation/ui";
import {
  dashboardClientNavigationHref,
  dashboardPathFromSearchParams,
  dashboardSectionHref,
  resolveDashboardSection,
  type DashboardSection,
} from "../../features/dashboard-navigation/public";
import {
  credentialStepLabel,
  credentialStepOf,
  isProviderSecretCheckError,
} from "../../features/provider-setup/public";
import {
  MemoryKnowledgeWorkspace,
  MemorySettings,
} from "../../features/memory/ui";
import {
  loadDashboardMemoryKnowledge,
  loadDashboardMemorySettings,
  memoryDashboardPublicError,
} from "../../features/memory/server";
import { HostedPoolSettingsPanel } from "../../features/hosted-account-pool/ui";
import {
  buildPendingOrganizationInstallRequest,
  selectDashboardWorkspace,
  dashboardWorkspaceUrlKey,
  type DashboardWorkspaceSummary,
} from "../../features/source-connections/public";

import { Suspense, type ReactNode } from "react";
import {
  DashboardShell,
  DashboardShellSnapshot,
} from "../../features/dashboard-shell/server";
import { DashboardSectionLoading } from "../../features/dashboard-shell/ui";
import {
  type GatewayAgentProfileOption,
  type AccountsPage,
  type AccountsResult,
} from "../../features/account-gateway/public";
import {
  type DashboardWorkspaceData,
  repositoryEffectiveConfigs,
} from "./dashboard-workspace-data";
import { loadDashboardSectionData } from "./dashboard-section-data";
import {
  readParam,
  buildDashboardAppInstallCallbackRedirect,
} from "./dashboard-search-params";
import { DashboardActionToast } from "./dashboard-action-toast";
import {
  DashboardEmptyAccessState,
  RepositoryAccessRefreshNotice,
} from "./repository-access-refresh";
import {
  providerLabelWithModel,
  repositoryProviderContext,
  workspaceProviderSummary,
  repositoryProviderSummary,
} from "./workspace-provider-summaries";
import { DashboardSectionHeader } from "./dashboard-section-header";
import { RepositoryTable } from "./repository-table";
import { outboxFailureHeadline, SupportMetric } from "./workspace-diagnostics";
import { WorkspaceActionNotice } from "./workspace-action-notice";
import { ProviderUsageSection } from "./provider-usage-section";

export type DashboardWorkspacePageProps = {
  readonly searchParams?:
    | Promise<Record<string, string | string[] | undefined>>
    | undefined;
  readonly forcedSection?: DashboardSection | undefined;
};

export async function DashboardWorkspaceLayout({
  children,
}: {
  readonly children: ReactNode;
}): Promise<React.ReactElement> {
  const { workspaces, mutationStatus } = await loadDashboardBaseShellData();
  return (
    <DashboardShell
      workspaces={workspaces}
      appInstallUrl={getGitHubAppInstallUrl()}
      fallbackUser={{
        githubLogin: mutationStatus.sourceLogin,
        githubAvatarUrl: mutationStatus.sourceAvatarUrl,
      }}
    >
      {children}
    </DashboardShell>
  );
}

export async function DashboardWorkspacePage({
  searchParams,
  forcedSection,
}: DashboardWorkspacePageProps): Promise<React.ReactElement> {
  const params = searchParams ? await searchParams : {};
  const appInstallCallbackRedirect =
    buildDashboardAppInstallCallbackRedirect(params);
  if (appInstallCallbackRedirect) redirect(appInstallCallbackRedirect);
  const selectedSection = forcedSection ?? resolveDashboardSection(params);
  if (!forcedSection && selectedSection === "setup")
    redirect(dashboardPathFromSearchParams(params, "setup"));

  const context = await loadDashboardShellData(
    readParam(params.repository),
    readParam(params.workspace),
    readParam(params.installation_id),
  );
  const { workspaces, mutationStatus, repositoryAccess } = context;
  const appInstallUrl = getGitHubAppInstallUrl();
  const pendingOrganizationInstallRequest =
    buildPendingOrganizationInstallRequest(params);
  if (workspaces.length === 0) {
    if (!mutationStatus.signedIn) redirect("/");
    if (readParam(params.workspace) || readParam(params.installation_id))
      notFound();
    return (
      <>
        <DashboardShellSnapshot workspaces={workspaces} />
        <DashboardInstallRequestToast
          request={pendingOrganizationInstallRequest}
        />
        <DashboardActionToast
          params={params}
          selectedSection={selectedSection}
        />
        <DashboardEmptyAccessState
          repositoryAccess={repositoryAccess}
          githubLogin={mutationStatus.sourceLogin}
          githubAvatarUrl={mutationStatus.sourceAvatarUrl}
          appInstallUrl={appInstallUrl}
        />
        <NavigationContentReady
          completionKey={JSON.stringify(["empty", selectedSection, params])}
        />
      </>
    );
  }
  const selectedWorkspace = selectDashboardWorkspace(
    workspaces,
    readParam(params.workspace),
    readParam(params.installation_id),
  );
  if (!selectedWorkspace) notFound();
  const workspaceKey = dashboardWorkspaceUrlKey(
    selectedWorkspace.workspace,
    workspaces,
  );
  if (selectedSection === "context-tools") {
    redirect(
      dashboardClientNavigationHref(
        dashboardSectionHref(
          "context-tools",
          workspaceKey,
          selectedWorkspace.workspace.id,
        ),
      ),
    );
  }
  const sectionBoundaryKey = JSON.stringify([
    selectedWorkspace.workspace.id,
    selectedSection,
    readParam(params.repository),
  ]);
  return (
    <>
      <DashboardShellSnapshot workspaces={workspaces} />
      <Suspense key={sectionBoundaryKey} fallback={<DashboardSectionLoading />}>
        <DashboardSectionContent
          context={context}
          selectedWorkspace={selectedWorkspace}
          selectedSection={selectedSection}
          params={params}
          workspaceKey={workspaceKey}
        />
        <NavigationContentReady completionKey={sectionBoundaryKey} />
      </Suspense>
    </>
  );
}

export async function DashboardSectionContent({
  context,
  selectedWorkspace,
  selectedSection,
  params,
  workspaceKey,
}: {
  readonly context: Awaited<ReturnType<typeof loadDashboardShellData>>;
  readonly selectedWorkspace: DashboardWorkspaceSummary;
  readonly selectedSection: DashboardSection;
  readonly params: Record<string, string | string[] | undefined>;
  readonly workspaceKey: string;
}): Promise<React.ReactElement> {
  if (selectedSection === "skills")
    return (
      <ReviewSkillsSection
        workspaceId={selectedWorkspace.workspace.id}
        workspaceKey={workspaceKey}
        initialSkillId={typeof params.skill === "string" ? params.skill : ""}
      />
    );
  if (selectedSection === "memory") {
    const settings = await loadDashboardMemorySettings(
      selectedWorkspace.workspace.id,
    ).catch(() => null);
    const settingsSection = settings ? (
      <MemorySettings
        workspaceId={selectedWorkspace.workspace.id}
        {...settings}
      />
    ) : (
      <section
        aria-label="Memory settings"
        className="mx-auto w-full max-w-5xl border-t border-white/10 py-6"
      >
        <h2 className="text-lg font-semibold text-slate-100">Settings</h2>
        <p role="status" className="mt-3 text-sm text-slate-400">
          Memory settings are temporarily unavailable. Refresh this page to try
          again.
        </p>
      </section>
    );
    try {
      const page = await loadDashboardMemoryKnowledge({
        workspaceId: selectedWorkspace.workspace.id,
        repositoryId:
          typeof params.memoryRepository === "string"
            ? params.memoryRepository
            : null,
        cursor:
          typeof params.memoryCursor === "string" ? params.memoryCursor : null,
        topicId:
          typeof params.memoryTopic === "string" ? params.memoryTopic : null,
      });
      return (
        <>
          <MemoryKnowledgeWorkspace initialData={page} />
          {settingsSection}
        </>
      );
    } catch (error) {
      const safe = memoryDashboardPublicError(error);
      return (
        <>
          <section
            aria-labelledby="memory-unavailable-title"
            className="max-w-3xl py-8"
          >
            <h1
              id="memory-unavailable-title"
              className="text-3xl font-semibold"
            >
              Memory
            </h1>
            <p role="status" className="mt-4 text-sm leading-6 text-slate-400">
              {safe.status === 403
                ? "You do not have permission to view memory in this workspace."
                : "Memory is temporarily unavailable. Please refresh this page to try again."}
            </p>
          </section>
          {settingsSection}
        </>
      );
    }
  }
  if (selectedSection === "reviews") {
    return (
      <ReviewHistorySection
        workspaceId={selectedWorkspace.workspace.id}
        params={params}
      />
    );
  }
  if (selectedSection === "statistics") {
    return (
      <ReviewStatisticsSection
        workspaceId={selectedWorkspace.workspace.id}
        params={params}
      />
    );
  }
  const { workspaceScope, mutationStatus, repositoryAccess } = context;
  const supportAudit =
    workspaceScope.kind === "all" &&
    workspaceScope.reason === "local_admin_override" &&
    mutationStatus.sourceLogin
      ? {
          actor: `support:${mutationStatus.sourceLogin}`,
          reason: "local_admin_override" as const,
        }
      : undefined;
  const wantsAccounts = [
    "repositories",
    "providers",
    "policy",
    "diagnostics",
    "setup",
  ].includes(selectedSection);
  const wantsProviderDialog =
    selectedSection === "repositories" ||
    selectedSection === "providers" ||
    selectedSection === "policy";
  const personal = wantsAccounts
    ? await loadDashboardPersonalAccounts(selectedWorkspace.workspace.id)
    : null;
  const dataPromise = loadDashboardSectionData(
    selectedWorkspace,
    selectedSection,
    repositoryAccess,
    supportAudit,
    context.signedInActor,
  );
  const [
    data,
    modelOptions,
    initialGatewayAccounts,
    contextConnections,
    modelCatalogSnapshots,
  ] = await Promise.all([
    dataPromise,
    wantsProviderDialog ? getReviewModelOptions() : Promise.resolve([]),
    wantsProviderDialog || selectedSection === "diagnostics"
      ? loadDashboardGatewayAccounts(selectedWorkspace.workspace.id, personal)
      : Promise.resolve(undefined),
    selectedSection === "repositories" || selectedSection === "policy"
      ? listDashboardContextConnections(selectedWorkspace.workspace.id).catch(
          () => [],
        )
      : Promise.resolve([]),
    wantsProviderDialog ? getProviderModelCatalogs() : Promise.resolve([]),
  ]);
  const gatewayAccounts = await hydrateDashboardGatewayAccounts(
    selectedWorkspace.workspace.id,
    personal,
    initialGatewayAccounts,
    [
      data.reviewConfig?.config,
      ...data.repositoryConfigs.map((row) => row.effective),
    ].flatMap(
      (config) =>
        config?.providers.flatMap((provider) =>
          provider.authMode === "codex_account_gateway"
            ? [provider.gatewayBindingId]
            : [],
        ) ?? [],
    ),
  );
  // Approved engine profiles for the Account Gateway provider row; derived
  // from the producer-release approved profile authority, never user input.
  const agentProfileOptions = loadGatewayAgentProfileOptions();
  // Provider dialogs connect the viewer's own account in place (79).
  const connectPlace =
    personal && wantsProviderDialog
      ? {
          scope: personal.scope,
          workspaceId: selectedWorkspace.workspace.id,
          workspaceName: selectedWorkspace.workspace.name,
        }
      : null;
  const content = (
    <PersonalConnectProvider place={connectPlace}>
      <WorkspaceCard
        data={data}
        mutationsEnabled={mutationStatus.enabled}
        selectedSection={selectedSection}
        params={params}
        repositoryAccess={repositoryAccess}
        workspaceKey={workspaceKey}
        appInstallUrl={getGitHubAppInstallUrl()}
        modelOptions={modelOptions}
        gatewayAccounts={gatewayAccounts}
        agentProfileOptions={agentProfileOptions}
        contextConnections={contextConnections}
      />
    </PersonalConnectProvider>
  );
  const modelAccountScope =
    personal?.scope ??
    (wantsAccounts
      ? await productionGatewayModelAccounts(selectedWorkspace.workspace.id)
          .then((value) => value.scope)
          .catch(() => null)
      : null);
  const wrappedContent = modelAccountScope ? (
    <GatewayModelAccountsProvider
      scope={`${modelAccountScope}:workspace:${selectedWorkspace.workspace.id}`}
      api={{
        list: listGatewayModelAccounts.bind(
          null,
          modelAccountScope,
          selectedWorkspace.workspace.id,
        ),
        get: getGatewayModelAccount.bind(
          null,
          modelAccountScope,
          selectedWorkspace.workspace.id,
        ),
      }}
    >
      {content}
    </GatewayModelAccountsProvider>
  ) : (
    content
  );
  return (
    <ProviderModelCatalogProvider snapshots={modelCatalogSnapshots}>
      {wrappedContent}
    </ProviderModelCatalogProvider>
  );
}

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
    outboxFailures,
    supportDiagnostics,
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
  const providerSecretCheckFailedRepositoryFullName =
    isProviderSecretCheckError(readParam(params.error))
      ? requestedRepositoryFullName
      : null;
  const repositorySearchQuery = readParam(params.q);
  const repositorySearchFilter = readRepositorySetupFilter((name) =>
    readParam(params[name]),
  );
  const requestedRepository = requestedRepositoryFullName
    ? repositories.find(
        (repository) => repository.fullName === requestedRepositoryFullName,
      )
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
        setupStatus: projectRepositorySetupStatus({
          workflowProvisioningStatus: repositoryProvisioning?.status ?? null,
          legacySetupStatus: repository.setupStatus,
        }),
        setupNeedsAttention: isSetupRecoveryIssue(
          repositoryProvisioning?.errorMessage ?? null,
        ),
        installedWorkflowRequirement:
          repositoryProvisioning?.installedWorkflowRequirement ?? null,
        workflowProvisioning: repositoryProvisioning ?? null,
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
              selectedRepositoryFullName={selectedRepository?.fullName ?? null}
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
          <section className="space-y-5">
            {hasWorkspaceWideAccess ? (
              <>
                <p className="max-w-3xl text-sm leading-6 text-slate-400">
                  Repositories without a provider of their own review with the
                  default provider and these settings. A repository can override
                  both from its row in Repositories.
                </p>
                <p
                  className="text-sm text-slate-300"
                  aria-label="Default review provider"
                >
                  {(defaultSummary.profiles?.length ?? 0) > 1
                    ? `Default reviewers: ${defaultSummary.profiles!.map((profile) => (profile ? providerLabelWithModel(profile) : "Unavailable reviewer")).join("; ")}`
                    : defaultSummary.profile
                      ? `Default provider: ${providerLabelWithModel(defaultSummary.profile)}`
                      : defaultSummary.source === "unreadable"
                        ? "Default provider unavailable: saved settings use a retired format."
                        : "No default provider selected."}
                </p>
                <a
                  className="inline-block text-sm text-cyan-200 underline"
                  href={dashboardSectionHref("providers", workspaceKey)}
                >
                  Manage providers and workspace default
                </a>
                <WorkspaceReviewSettingsForm
                  saveWorkspaceReviewConfig={
                    saveWorkspaceReviewConfigClientAction
                  }
                  workspaceId={workspace.id}
                  expectedVersion={data.reviewConfigExpectedVersion}
                  settings={workspaceSettings}
                  providerCount={
                    // A fallback roster runs one reviewer at a time, so the
                    // parallel limits do not apply to it.
                    data.workspacePolicy &&
                    reviewProviderModeOf(data.workspacePolicy) === "fallback"
                      ? 1
                      : (data.workspacePolicy?.providers?.length ?? 1)
                  }
                  primaryAuthMode={defaultSummary.profile?.authMode}
                  contextConnections={contextConnections}
                  mutationsEnabled={mutationsEnabled}
                  submitLabel={
                    data.reviewConfigStatus === "resave_required" &&
                    data.workspacePolicy === null
                      ? "Replace retired settings"
                      : undefined
                  }
                />
              </>
            ) : (
              <p className="max-w-3xl text-sm leading-6 text-slate-400">
                Workspace owners and admins manage the default provider and
                workspace settings. You can change the provider and settings of
                repositories you maintain from their rows in Repositories.
              </p>
            )}
          </section>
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
          <>
            <div className="rounded-[1.5rem] border border-cyan-200/10 bg-slate-950/60 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <Badge tone={workspaceHealth.tone}>Readiness</Badge>
                <span className="text-xs uppercase tracking-[0.16em] text-slate-400">
                  {workspaceHealth.ready} ready / {workspaceHealth.settingUp}{" "}
                  setting up / {workspaceHealth.attention} attention /{" "}
                  {workspaceHealth.notSetUp} not set up
                </span>
              </div>
              <p className="text-sm leading-6 text-slate-300">
                This is metadata-only repository health. It does not include
                code, diffs, prompts, or provider output.
              </p>
            </div>

            {supportDiagnostics ? (
              <div className="rounded-[1.5rem] border border-magenta-300/20 bg-fuchsia-400/10 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <Badge tone="accent">Support diagnostics</Badge>
                  <span className="text-xs uppercase tracking-[0.16em] text-slate-400">
                    metadata only / no code, diffs, prompts, or secrets
                  </span>
                </div>
                <div className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-6">
                  <SupportMetric
                    label="Repositories"
                    value={`${supportDiagnostics.repositoryCounts.selected}/${supportDiagnostics.repositoryCounts.total}`}
                    hint={`${supportDiagnostics.repositoryCounts.notConfigured} missing workflow`}
                  />
                  <SupportMetric
                    label="Provider"
                    value={`${supportDiagnostics.providerCounts.configured} configured`}
                    hint={`${supportDiagnostics.providerCounts.missing + supportDiagnostics.providerCounts.staleOrInvalid} need setup`}
                  />
                  <SupportMetric
                    label="Outbox"
                    value={`${supportDiagnostics.outboxCounts.deadLetter} dead-letter`}
                    hint={`${supportDiagnostics.outboxCounts.pending} pending`}
                  />
                  <SupportMetric
                    label="Workflow PRs"
                    value={`${supportDiagnostics.workflowProvisioningCounts.setup_pr_open ?? 0} open`}
                    hint={`${supportDiagnostics.workflowProvisioningCounts.failed ?? 0} failed`}
                  />
                  <SupportMetric
                    label="Action runs"
                    value={`${supportDiagnostics.actionRunCounts.repositoriesWithReports} reports`}
                    hint={`${supportDiagnostics.actionRunCounts.criticalFindings} critical / ${supportDiagnostics.actionRunCounts.inlineComments} inline`}
                  />
                  <SupportMetric
                    label="Previous memory"
                    value={`${supportDiagnostics.memoryCounts.items.total} retained records`}
                    hint="Kept for migration review"
                  />
                </div>
                {supportDiagnostics.recentAuditActions.length > 0 ? (
                  <p className="mt-3 text-xs leading-5 text-slate-400">
                    Recent audit actions:{" "}
                    {supportDiagnostics.recentAuditActions
                      .slice(0, 4)
                      .join(", ")}
                  </p>
                ) : null}
              </div>
            ) : null}

            {hasWorkspaceWideAccess ? (
              <>
                <div className="rounded-[1.5rem] border border-cyan-200/10 bg-slate-950/60 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]">
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <Badge
                      tone={outboxFailures.length > 0 ? "warning" : "success"}
                    >
                      Operational queue
                    </Badge>
                    <span className="text-xs uppercase tracking-[0.16em] text-slate-400">
                      dead letters / retries
                    </span>
                  </div>
                  {outboxFailures.length === 0 ? (
                    <p className="text-sm leading-6 text-slate-400">
                      No stuck or failed background events for this workspace.
                    </p>
                  ) : (
                    <div className="grid gap-3">
                      {outboxFailures.map((event) => (
                        <div
                          key={event.id}
                          className="grid gap-3 rounded-lg border border-amber-200/10 bg-amber-300/10 p-3 md:grid-cols-[1fr_auto]"
                        >
                          <div>
                            <p className="text-sm font-semibold text-amber-50">
                              {event.type}@v{event.version} / {event.status}
                            </p>
                            <p className="mt-1 text-xs leading-5 text-slate-300">
                              Attempts {event.attempts}/{event.maxAttempts}
                              {event.lastErrorCode
                                ? ` - ${event.lastErrorCode}`
                                : ""}
                            </p>
                            {event.safeLastErrorSummary ? (
                              <details className="mt-1">
                                <summary className="cursor-pointer text-xs font-semibold text-slate-300">
                                  {outboxFailureHeadline(event.lastErrorCode)}
                                </summary>
                                <p className="mt-1 text-xs leading-5 text-slate-400">
                                  {event.safeLastErrorSummary}
                                </p>
                              </details>
                            ) : null}
                            <p className="mt-1 text-[11px] uppercase tracking-[0.14em] text-slate-500">
                              Updated {event.updatedAt.toISOString()}
                            </p>
                          </div>
                          <DashboardActionForm
                            action={retryOutboxEventClientAction}
                            fallbackParams={{
                              error: "dashboard_action_failed",
                              workspace: workspace.id,
                              section: "diagnostics",
                            }}
                            className="self-center"
                          >
                            <input
                              type="hidden"
                              name="workspaceId"
                              value={workspace.id}
                            />
                            <input
                              type="hidden"
                              name="eventId"
                              value={event.id}
                            />
                            <FormSubmitButton
                              variant="outline"
                              size="sm"
                              disabled={
                                !mutationsEnabled ||
                                event.status !== "dead_letter"
                              }
                              idleLabel="Retry"
                              pendingLabel="Retrying..."
                            />
                          </DashboardActionForm>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-[1.5rem] border border-cyan-200/10 bg-slate-950/60 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]">
                  <p className="mb-3 text-xs uppercase tracking-[0.16em] text-cyan-100">
                    Recent audit
                  </p>
                  {workspace.auditEvents.length === 0 ? (
                    <p className="text-sm text-slate-400">
                      No audit events yet.
                    </p>
                  ) : (
                    <ul className="space-y-2 text-sm text-slate-300">
                      {workspace.auditEvents.map((event) => (
                        <li
                          key={`${event.action}-${event.targetType}-${event.createdAt.toISOString()}`}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <span>
                            {event.action} by {event.actor}
                          </span>
                          <span className="text-xs text-slate-500">
                            {event.createdAt.toISOString()}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            ) : null}
          </>
        ) : null}
      </div>
    </>
  );
}
