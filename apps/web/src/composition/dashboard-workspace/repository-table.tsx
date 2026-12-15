import { isGatewayReviewV2RepositoryReady } from "../../features/account-gateway/server";
import { RepositorySkillsDialog } from "../../features/review-skills/ui";
import { ReviewPauseControl } from "../../features/provider-setup/ui";
import { Badge } from "@reviewrouter/ui";
import {
  RepositoryNameLink,
  RepositoryStarsBadge,
  RepositoryVisibilityBadge,
  RepositorySelectionProvider,
  RepositoryLiveSearch,
  type RepositorySearchIndexItem,
  RepositorySetupDisclosureToggle,
  RepositorySetupReadyGate,
  RepositoryPolicyEditor,
  RepositorySetupStatusRefresher,
  RepositoryScanStatus,
} from "../../features/repository/ui";
import {
  defaultWorkspaceReviewPolicy,
  effectiveReviewSettings,
} from "@reviewrouter/features-review-config";
import {
  buildRepositorySearchText,
  repositorySourceUrl,
} from "../../features/repository/server";
import {
  ProviderLine,
  type ProviderLineSummary,
  BulkProviderSetupAction,
} from "../../features/provider-setup/server";
import {
  repositoryPolicyActions,
  repositorySetupActions,
} from "../repository-actions";
import { setHostedRepositorySessionSourceClientAction } from "../../features/codex-oauth-rotating/adapters/actions/repository-session-source-actions";
import {
  compareRepositorySetupRows,
  isRepositoryAvailableForSetup,
  repositoryMatchesSetupFilter,
  tokenizeRepositorySearch,
  repositoryWorkflowUpdateCopy,
  repositoryWorkflowVerificationCopy,
  safeGitHubDashboardLink,
} from "../../features/repository/public";
import { PROVIDER_SETUP_MAX_REPOSITORIES } from "../../features/provider-setup/public";
import { RepositorySessionSourceSelector } from "../../features/hosted-account-pool/ui";
import { latestInstallationPerAccount } from "../../features/source-connections/public";
import { SourceProviderLogo } from "../../features/provider-catalog/ui";
import { repositorySettingsOverrides } from "./dashboard-workspace-data";
import { repositoryProviderContext } from "./workspace-provider-summaries";
import { RepositorySetupProgressPanel } from "./repository-setup-progress";
import type { RepositoryTableProps } from "./repository-table-props";
import { RepositoryListEmptyState } from "./repository-list-empty-state";
import {
  GitLabRepositoryDetails,
  gitLabRepositoryStatus,
} from "./gitlab-repository-details";

const MAX_RENDERED_REPOSITORY_ROWS = 24;

export function RepositoryTable({
  workspacePaused,
  workspace,
  repositoryReadiness,
  health,
  provisioning,
  repositoryConfigs,
  providerSummaries,
  workspacePolicy,
  providerDialog,
  contextConnections = [],
  mutationsEnabled,
  workspaceKey,
  initialWorkspaceParam,
  searchQuery,
  searchFilter,
  searchProvider,
  selectedRepositoryFullName,
  directConfigRepositoryIds,
  hostedPool,
  hostedPoolMutationsEnabled,
  gatewayReadiness,
  repositoryScan,
  expectRepositoryScan,
  activeInstallations,
}: RepositoryTableProps): React.ReactElement {
  const repositoryConfigById = new Map(
    repositoryConfigs.map((item) => [item.repositoryId, item] as const),
  );
  const repositoryHealthById = new Map(
    health.map((item) => [item.repositoryId, item] as const),
  );
  const repositoryProvisioningById = new Map(
    provisioning.map((item) => [item.repositoryId, item] as const),
  );
  const repositories = repositoryReadiness.map(({ repository }) => repository);
  const workspaceDocument = workspacePolicy ?? defaultWorkspaceReviewPolicy();
  const canEditSettings = (repositoryId: string) =>
    directConfigRepositoryIds === null ||
    directConfigRepositoryIds.has(repositoryId);
  const noProvider: ProviderLineSummary = { source: "none", profile: null };

  // Repositories that need the person come first, untouched ones last.
  const orderedReadiness = [...repositoryReadiness].sort((left, right) =>
    compareRepositorySetupRows(
      { state: left.state, fullName: left.repository.fullName },
      { state: right.state, fullName: right.repository.fullName },
    ),
  );
  const rows = orderedReadiness.map(
    ({
      repository,
      healthStatus,
      workflowCurrent,
      runtimeCompatibility,
      verificationNeeded,
      gatewayAuthorization,
      step,
      state,
    }) => {
      const repositoryHealth = repositoryHealthById.get(repository.id);
      const repositoryProvisioning = repositoryProvisioningById.get(
        repository.id,
      );
      const setupPullRequestUrl = safeGitHubDashboardLink(
        repositoryProvisioning?.pullRequestUrl ?? "",
      );
      const setupIssue = repositoryProvisioning?.errorMessage ?? null;
      const searchableText = buildRepositorySearchText({
        fullName: repository.fullName,
        owner: repository.owner,
        name: repository.name,
        defaultBranch: repository.defaultBranch,
        visibility: repository.visibility,
        stargazersCount: repository.stargazersCount,
        archived: repository.archived,
        selected: repository.selected,
        setupStatus: repository.setupStatus,
        healthStatus,
        healthSummary: repositoryHealth?.summary,
      });

      return {
        repository,
        repositoryHealth,
        setupPullRequestUrl,
        setupIssue,
        workflowCurrent,
        runtimeCompatibility,
        verificationNeeded,
        gatewayAuthorizationBlocked: gatewayAuthorization === "blocked",
        setupProgressStep: step,
        state,
        searchableText,
      };
    },
  );

  const searchIndex = rows.map(
    (row): RepositorySearchIndexItem => ({
      id: row.repository.id,
      fullName: row.repository.fullName,
      sourceUrl: repositorySourceUrl(row.repository),
      searchText: row.searchableText,
      provider: row.repository.provider === "gitlab" ? "gitlab" : "github",
      visibility: row.repository.visibility,
      state: row.state,
      setupProgressStep: row.setupProgressStep,
      ...(row.repository.provider === "gitlab"
        ? { providerStatus: gitLabRepositoryStatus(row.repository) }
        : {}),
      stargazersCount: row.repository.stargazersCount,
      archived: row.repository.archived,
    }),
  );
  const initialSearchTokens = tokenizeRepositorySearch(searchQuery);
  const matchingRows =
    initialSearchTokens.length === 0 &&
    searchFilter === "all" &&
    searchProvider === "all"
      ? rows
      : rows.filter(
          (row) =>
            (searchProvider === "all" ||
              (row.repository.provider === "gitlab" ? "gitlab" : "github") ===
                searchProvider) &&
            repositoryMatchesSetupFilter(
              { visibility: row.repository.visibility, state: row.state },
              searchFilter,
            ) &&
            initialSearchTokens.every((token) =>
              row.searchableText.includes(token),
            ),
        );
  const selectedRow = selectedRepositoryFullName
    ? (rows.find(
        (row) => row.repository.fullName === selectedRepositoryFullName,
      ) ?? null)
    : null;
  const cappedRows = matchingRows.slice(0, MAX_RENDERED_REPOSITORY_ROWS);
  const selectedRowMatches = Boolean(
    selectedRow &&
    matchingRows.some((row) => row.repository.id === selectedRow.repository.id),
  );
  const displayRows =
    selectedRow &&
    selectedRowMatches &&
    !cappedRows.some((row) => row.repository.id === selectedRow.repository.id)
      ? [selectedRow, ...cappedRows.slice(0, MAX_RENDERED_REPOSITORY_ROWS - 1)]
      : cappedRows;
  const emptyState =
    repositories.length === 0 ? (
      <RepositoryListEmptyState
        installation={
          latestInstallationPerAccount(activeInstallations)[0] ?? null
        }
        canRequestScan={Boolean(repositoryScan)}
      />
    ) : null;
  return (
    <RepositorySelectionProvider
      key={workspace.id}
      workspaceId={workspace.id}
      disabled={!mutationsEnabled}
      inventory={repositories.map((repository) => ({
        repositoryId: repository.id,
        fullName: repository.fullName,
        available: isRepositoryAvailableForSetup(repository),
      }))}
    >
      <div
        data-repository-table
        className="rounded-[1.5rem] border border-cyan-200/10 bg-slate-950/62 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]"
      >
        {providerDialog.initialIntent?.storage === "github_secrets" ? (
          <p
            role="status"
            className="border-b border-cyan-200/10 px-4 py-3 text-sm leading-6 text-slate-300"
          >
            Choose the repository rows, then Configure providers. Your provider
            and GitHub Secrets choice are kept; you can paste the key once and
            install it in the selected repositories when automatic installation
            is available.
          </p>
        ) : null}
        {repositoryScan ? (
          <RepositoryScanStatus
            scope={{
              actorId: repositoryScan.actorId,
              workspaceId: workspace.id,
            }}
            initialSnapshot={repositoryScan.snapshot}
            hasRepositories={repositories.length > 0}
            mutationsEnabled={mutationsEnabled}
            expectScan={expectRepositoryScan}
          >
            {emptyState}
          </RepositoryScanStatus>
        ) : (
          emptyState
        )}
        {repositories.length === 0 ? null : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-200/10 px-4 py-3 lg:px-6">
              <p className="text-sm font-semibold text-cyan-100">
                Repository providers
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <RepositorySkillsDialog workspaceId={workspace.id} />
                <BulkProviderSetupAction
                  {...providerDialog}
                  limit={PROVIDER_SETUP_MAX_REPOSITORIES}
                  editableRepositoryIds={repositories
                    .filter(
                      (repository) =>
                        mutationsEnabled &&
                        isRepositoryAvailableForSetup(repository) &&
                        canEditSettings(repository.id),
                    )
                    .map((repository) => repository.id)}
                />
              </div>
            </div>
            <RepositoryLiveSearch
              key={workspaceKey}
              workspaceKey={workspaceKey}
              initialWorkspaceParam={initialWorkspaceParam}
              selectedRepositoryFullName={selectedRepositoryFullName}
              selectedRepositoryId={selectedRow?.repository.id ?? null}
              initialQuery={searchQuery}
              initialFilter={searchFilter}
              initialProvider={searchProvider}
              searchIndex={searchIndex}
              totalRepositoryCount={rows.length}
              rowLimit={MAX_RENDERED_REPOSITORY_ROWS}
              richRowIds={displayRows.map((row) => row.repository.id)}
              selectable
            >
              {displayRows.map(
                ({
                  repository,
                  setupPullRequestUrl,
                  setupIssue,
                  workflowCurrent,
                  runtimeCompatibility,
                  verificationNeeded,
                  gatewayAuthorizationBlocked,
                  setupProgressStep,
                }) => {
                  const repositoryPolicy = repositoryConfigById.get(
                    repository.id,
                  );
                  const reviewProviders =
                    repositoryPolicy?.effective?.providers ?? [];
                  const summary =
                    providerSummaries.get(repository.id) ?? noProvider;
                  const canEditRepositorySettings = canEditSettings(
                    repository.id,
                  );
                  const providerContext = repositoryProviderContext({
                    workspace,
                    repository,
                    summary,
                    allowOrganizationSecrets:
                      directConfigRepositoryIds === null,
                    canManageCredentials:
                      mutationsEnabled &&
                      repository.selected &&
                      !repository.archived,
                  });
                  const providerTarget = {
                    kind: "repository",
                    repository: providerContext,
                  } as const;
                  const legacy =
                    repositoryPolicy?.status === "resave_required" &&
                    repositoryPolicy.expectedVersion !== null &&
                    repositoryPolicy.policy === null;
                  const repositoryUrl = repositorySourceUrl(repository);
                  const hostedRepository = hostedPool.repositories.find(
                    (candidate) => candidate.id === repository.id,
                  );
                  const setupDisclosureId = `repo-setup-${repository.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
                  const isSelectedRepository =
                    repository.fullName === selectedRepositoryFullName;
                  return (
                    <div
                      key={repository.id}
                      data-repository-row-id={repository.id}
                      data-repository-setup-row
                      data-disclosure-id={setupDisclosureId}
                      className="grid cursor-pointer gap-3 px-4 py-3 transition-colors lg:px-6 lg:py-3.5"
                    >
                      <input
                        id={setupDisclosureId}
                        type="checkbox"
                        defaultChecked={isSelectedRepository}
                        className="repository-setup-disclosure peer sr-only"
                      />
                      {repository.provider === "github" &&
                      repository.setupStatus === "setup_pr_open" ? (
                        <RepositorySetupStatusRefresher
                          confirmSetupPullRequestMerged={
                            repositorySetupActions.confirmSetupPullRequestMerged
                          }
                          enabled
                          workspaceId={workspace.id}
                          repositoryId={repository.id}
                          disclosureId={setupDisclosureId}
                        />
                      ) : null}
                      <div className="repository-setup-row-header grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span
                            title={`${
                              repository.provider === "gitlab"
                                ? "GitLab"
                                : "GitHub"
                            } repository`}
                            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-cyan-200/15 bg-cyan-300/[0.07]"
                          >
                            <SourceProviderLogo
                              provider={
                                repository.provider === "gitlab"
                                  ? "gitlab"
                                  : "github"
                              }
                              className="h-3.5 w-3.5"
                            />
                          </span>
                          <RepositoryNameLink
                            fullName={repository.fullName}
                            repositoryUrl={repositoryUrl}
                            className="min-w-0 break-words text-sm font-semibold leading-snug text-cyan-50 sm:text-[0.95rem]"
                          />
                          <Badge tone="neutral">
                            {repository.provider === "gitlab"
                              ? "GitLab"
                              : "GitHub"}
                          </Badge>
                          {repository.provider === "github" ? (
                            <RepositoryStarsBadge
                              stargazersCount={repository.stargazersCount}
                            />
                          ) : null}
                          {repository.provider === "github" ? (
                            <span
                              data-row-provider-line
                              className="flex w-full min-w-0"
                            >
                              <ProviderLine
                                {...providerDialog}
                                compact
                                compactReturnFocusId={setupDisclosureId}
                                summary={summary}
                                target={providerTarget}
                              />
                            </span>
                          ) : (
                            <span className="w-full text-xs text-slate-400">
                              GitLab reviews run in the project's CI pipeline.
                            </span>
                          )}
                        </div>
                        <div className="repository-setup-toggle-row flex flex-wrap items-center gap-2 peer-focus-visible:[&_.setup-toggle]:outline peer-focus-visible:[&_.setup-toggle]:outline-2 peer-focus-visible:[&_.setup-toggle]:outline-offset-2 peer-focus-visible:[&_.setup-toggle]:outline-cyan-200 sm:justify-end">
                          <RepositoryVisibilityBadge
                            visibility={repository.visibility}
                          />
                          {/* Visible while the panel with the control is closed. */}
                          {repository.reviewsPaused === true ? (
                            <Badge tone="warning">Paused</Badge>
                          ) : null}
                          {repository.archived ? (
                            <Badge tone="warning">Archived</Badge>
                          ) : null}
                          {repository.provider === "gitlab" ? (
                            <label
                              htmlFor={setupDisclosureId}
                              className="setup-toggle cursor-pointer rounded-full border border-cyan-300/25 px-3 py-1 text-xs text-cyan-50"
                            >
                              {gitLabRepositoryStatus(repository)}
                            </label>
                          ) : (
                            <RepositorySetupDisclosureToggle
                              repositoryId={repository.id}
                              disclosureId={setupDisclosureId}
                              currentStep={setupProgressStep}
                              runtimeCompatibility={runtimeCompatibility}
                              runtimeVerificationNeeded={verificationNeeded}
                              gatewayReviewV2Ready={isGatewayReviewV2RepositoryReady(
                                gatewayReadiness.get(repository.id),
                              )}
                              expectedProviderAuthModes={reviewProviders.map(
                                (provider) => provider.authMode,
                              )}
                            />
                          )}
                        </div>
                      </div>

                      <div
                        className="hidden peer-checked:block"
                        data-repository-setup-panel
                      >
                        {repository.provider === "gitlab" ? (
                          <GitLabRepositoryDetails
                            repository={repository}
                            workspaceId={workspace.id}
                            canManage={
                              mutationsEnabled && canEditRepositorySettings
                            }
                          />
                        ) : (
                          <div className="rounded-2xl border border-cyan-200/10 bg-slate-950/45 px-4 pb-1 pt-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] sm:px-5">
                            {runtimeCompatibility === "update_required" ? (
                              <p
                                className="mb-3 text-sm leading-6 text-amber-200"
                                role="status"
                              >
                                {repositoryWorkflowUpdateCopy.status}
                              </p>
                            ) : verificationNeeded &&
                              !gatewayAuthorizationBlocked ? (
                              <p
                                className="mb-3 text-sm leading-6 text-slate-400"
                                role="status"
                              >
                                {repositoryWorkflowVerificationCopy.status}
                              </p>
                            ) : null}
                            <RepositorySetupProgressPanel
                              workspace={workspace}
                              workspaceKey={workspaceKey}
                              repository={repository}
                              setupPullRequestUrl={setupPullRequestUrl}
                              setupIssue={setupIssue}
                              workflowCurrent={workflowCurrent}
                              runtimeCompatibility={runtimeCompatibility}
                              mutationsEnabled={mutationsEnabled}
                              providerDialog={providerDialog}
                              providerSummary={summary}
                              providerContext={providerContext}
                              effectiveConfig={
                                repositoryPolicy?.effective ?? null
                              }
                              currentStep={setupProgressStep}
                              verificationNeeded={verificationNeeded}
                              gatewayAuthorizationBlocked={
                                gatewayAuthorizationBlocked
                              }
                              providerRequired={
                                repositoryPolicy?.status ===
                                "provider_selection_required"
                              }
                              gatewayReviewV2Readiness={gatewayReadiness.get(
                                repository.id,
                              )}
                            />
                            {repository.provider === "github" ? (
                              <ReviewPauseControl
                                workspaceId={workspace.id}
                                repositoryId={repository.id}
                                paused={repository.reviewsPaused === true}
                                workspacePaused={workspacePaused}
                                canEdit={
                                  mutationsEnabled && canEditRepositorySettings
                                }
                              />
                            ) : null}
                          </div>
                        )}
                      </div>
                      {repository.provider === "github" ? (
                        <>
                          <RepositorySetupReadyGate
                            repositoryId={repository.id}
                            currentStep={setupProgressStep}
                            runtimeCompatibility={runtimeCompatibility}
                            gatewayReviewV2Ready={isGatewayReviewV2RepositoryReady(
                              gatewayReadiness.get(repository.id),
                            )}
                            expectedProviderAuthModes={reviewProviders.map(
                              (provider) => provider.authMode,
                            )}
                          >
                            <RepositoryPolicyEditor
                              actions={repositoryPolicyActions}
                              workspaceId={workspace.id}
                              repository={repository}
                              settings={effectiveReviewSettings(
                                workspaceDocument,
                                repositoryPolicy?.policy ?? null,
                              )}
                              overrides={repositorySettingsOverrides(
                                repositoryPolicy?.policy ?? null,
                              )}
                              legacy={legacy}
                              expectedVersion={
                                repositoryPolicy?.expectedVersion ?? null
                              }
                              providerCount={
                                // A fallback roster runs one reviewer at a time.
                                repositoryPolicy?.effective?.providerMode ===
                                "fallback"
                                  ? 1
                                  : Math.max(reviewProviders.length, 1)
                              }
                              primaryAuthMode={reviewProviders[0]?.authMode}
                              contextConnections={contextConnections}
                              mutationsEnabled={
                                mutationsEnabled && canEditRepositorySettings
                              }
                              editDisabledReason={
                                canEditRepositorySettings
                                  ? undefined
                                  : "Maintain or admin access is required to change repo settings directly."
                              }
                            />
                          </RepositorySetupReadyGate>
                          {hostedPool.gate === "enabled" && hostedRepository ? (
                            <RepositorySessionSourceSelector
                              workspaceId={workspace.id}
                              repository={hostedRepository}
                              action={
                                setHostedRepositorySessionSourceClientAction
                              }
                              mutationsEnabled={hostedPoolMutationsEnabled}
                              hostedPoolReady={
                                (hostedPool.pool?.healthyAccountCount ?? 0) > 0
                              }
                            />
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  );
                },
              )}
            </RepositoryLiveSearch>
          </>
        )}
      </div>
    </RepositorySelectionProvider>
  );
}
