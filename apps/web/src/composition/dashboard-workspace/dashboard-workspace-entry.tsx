import {
  loadGatewayAgentProfileOptions,
  loadDashboardGatewayAccounts,
  hydrateDashboardGatewayAccounts,
  loadDashboardPersonalAccounts,
  productionGatewayModelAccounts,
} from "../../features/account-gateway/server";
import { ReviewStatisticsSection } from "../../features/review-statistics/server";
import { ReviewHistorySection } from "../../features/review-history/server";
import { ReviewSkillsSection } from "../../features/review-skills/server";
import { listDashboardContextConnections } from "../../features/context-tools/server";
import {
  ProviderModelCatalogProvider,
  GatewayModelAccountsProvider,
  PersonalConnectProvider,
} from "../../features/account-gateway/ui";
import {
  listGatewayModelAccounts,
  getGatewayModelAccount,
} from "../../features/account-gateway/adapters/actions/gateway-model-account-actions";
import { notFound, redirect } from "next/navigation";
import { loadDashboardShellData } from "../../features/dashboard-workspace/server";
import { getGitHubAppInstallUrl } from "../../features/source-connections/server";
import {
  getReviewModelOptions,
  getProviderModelCatalogs,
} from "../../features/provider-catalog/server";
import { NavigationContentReady } from "../../features/site-chrome/ui";
import { dashboardHasNoSession } from "../../features/auth/server";
import { DashboardInstallRequestToast } from "../../features/source-connections/ui";
import {
  dashboardClientNavigationHref,
  dashboardPathFromSearchParams,
  dashboardSectionHref,
  resolveDashboardSection,
  type DashboardSection,
} from "../../features/dashboard-navigation/public";
import {
  MemoryKnowledgeWorkspace,
  MemorySettings,
} from "../../features/memory/ui";
import {
  loadDashboardMemoryKnowledge,
  loadDashboardMemorySettings,
  memoryDashboardPublicError,
} from "../../features/memory/server";
import {
  buildPendingOrganizationInstallRequest,
  selectDashboardWorkspace,
  isGitLabOnlyWorkspace,
  dashboardWorkspaceUrlKey,
  type DashboardWorkspaceSummary,
} from "../../features/source-connections/public";
import { Suspense } from "react";
import { DashboardShellSnapshot } from "../../features/dashboard-shell/server";
import { DashboardSectionLoading } from "../../features/dashboard-shell/ui";
import { loadDashboardSectionData } from "./dashboard-section-data";
import {
  readParam,
  buildDashboardAppInstallCallbackRedirect,
} from "./dashboard-search-params";
import { DashboardActionToast } from "./dashboard-action-toast";
import { DashboardEmptyAccessState } from "./repository-access-refresh";
import { GitLabAccessCheck } from "./gitlab-access-check";
import { WorkspaceCard } from "./dashboard-workspace-page";

export type DashboardWorkspacePageProps = {
  readonly searchParams?:
    | Promise<Record<string, string | string[] | undefined>>
    | undefined;
  readonly forcedSection?: DashboardSection | undefined;
};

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
    if (!mutationStatus.signedIn)
      // Without a session the sign-in page keeps this destination: an ended
      // Identity session returns here without a click, and a failed silent
      // return lands back here after one click. A live session without a
      // usable owner goes home; sign-in would only loop.
      redirect(
        (await dashboardHasNoSession())
          ? "/auth/signin?" +
              new URLSearchParams({
                callbackUrl: dashboardPathFromSearchParams(
                  params,
                  forcedSection,
                ),
              }).toString()
          : "/",
      );
    // An expired GitLab check hides the workspace only until it is repeated.
    if (
      (readParam(params.workspace) || readParam(params.installation_id)) &&
      repositoryAccess.gitLab !== "check_needed"
    )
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
  if (!selectedWorkspace) {
    if (repositoryAccess.gitLab !== "check_needed") notFound();
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
        <GitLabAccessCheck state={repositoryAccess.gitLab} />
        <NavigationContentReady
          completionKey={JSON.stringify(["gitlab-check", params])}
        />
      </main>
    );
  }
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
      <div className="mb-4 flex justify-end empty:hidden">
        <GitLabAccessCheck
          state={repositoryAccess.gitLab}
          quiet={selectedSection !== "repositories"}
        />
      </div>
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
        gitLabOnly={isGitLabOnlyWorkspace(selectedWorkspace.workspace)}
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
