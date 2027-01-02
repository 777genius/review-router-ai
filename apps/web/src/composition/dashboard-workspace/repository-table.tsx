import { scmProviderCapability } from "@reviewrouter/shared/scm";
import { isGatewayReviewV2RepositoryReady } from "../../features/account-gateway/server";
import { RepositorySkillsDialog } from "../../features/review-skills/ui";
import { ReviewPauseControl } from "../../features/provider-setup/ui";
import { Badge, LinkButton } from "@reviewrouter/ui";
import {
  RepositoryNameLink,
  RepositoryStarsBadge,
  RepositoryVisibilityBadge,
  RepositorySelectionProvider,
  RepositoryLiveSearch,
  RepositorySetupDisclosureToggle,
  SetupDisclosureChevron,
  RepositorySetupReadyGate,
  RepositorySetupStatusRefresher,
  RepositoryScanStatus,
} from "../../features/repository/ui";
import { defaultWorkspaceReviewPolicy } from "@reviewrouter/features-review-config";
import { repositorySourceUrl } from "../../features/repository/server";
import {
  ProviderLine,
  type ProviderLineSummary,
  BulkProviderSetupAction,
} from "../../features/provider-setup/server";
import { repositorySetupActions } from "../repository-actions";
import { setHostedRepositorySessionSourceClientAction } from "../../features/codex-oauth-rotating/adapters/actions/repository-session-source-actions";
import {
  isRepositoryAvailableForSetup,
  repositoryWorkflowVerificationCopy,
} from "../../features/repository/public";
import { PROVIDER_SETUP_MAX_REPOSITORIES } from "../../features/provider-setup/public";
import { RepositorySessionSourceSelector } from "../../features/hosted-account-pool/ui";
import { latestInstallationPerAccount } from "../../features/source-connections/public";
import { SourceProviderLogo } from "../../features/provider-catalog/ui";
import { getScmProviderPort } from "../scm-provider-registry";
import { RepositoryReviewControls } from "./repository-review-controls";
import { repositoryProviderContext } from "./workspace-provider-summaries";
import { RepositorySetupProgressPanel } from "./repository-setup-progress";
import type { RepositoryTableProps } from "./repository-table-props";
import { RefreshRepositories } from "./refresh-repositories";
import { RepositoryListEmptyState } from "./repository-list-empty-state";
import {
  GitLabRepositoryDetails,
  gitLabRepositoryStatus,
} from "./gitlab-repository-details";
import {
  buildRepositoryTableRows,
  MAX_RENDERED_REPOSITORY_ROWS,
} from "./repository-table-rows";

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
  selectedRepositoryId,
  directConfigRepositoryIds,
  hostedPool,
  hostedPoolMutationsEnabled,
  gatewayReadiness,
  repositoryScan,
  expectRepositoryScan,
  activeInstallations,
  gitLabAccess,
}: RepositoryTableProps): React.ReactElement {
  const repositoryConfigById = new Map(
    repositoryConfigs.map((item) => [item.repositoryId, item] as const),
  );
  const repositories = repositoryReadiness.map(({ repository }) => repository);
  const workspaceDocument = workspacePolicy ?? defaultWorkspaceReviewPolicy();
  const canEditSettings = (repositoryId: string) =>
    directConfigRepositoryIds === null ||
    directConfigRepositoryIds.has(repositoryId);
  const hasManagedSetup = (repository: (typeof repositories)[number]) =>
    !getScmProviderPort(repository.provider).capabilities.namespaceWorkspaces ||
    (repository.gitLabReviewSetupStatus !== undefined &&
      repository.gitLabReviewSetupStatus !== "unknown");
  const supportsSettings = (repository: (typeof repositories)[number]) =>
    scmProviderCapability(repository.provider, "managedReviewSetup")
      ? repository.selected &&
        !repository.archived &&
        hasManagedSetup(repository)
      : isRepositoryAvailableForSetup(repository);
  const noProvider: ProviderLineSummary = { source: "none", profile: null };

  const { rows, searchIndex, selectedRow, displayRows } =
    buildRepositoryTableRows({
      repositoryReadiness,
      health,
      provisioning,
      searchQuery,
      searchFilter,
      searchProvider,
      selectedRepositoryId,
    });
  // A scan snapshot is read only for a viewer with workspace-wide access.
  const refreshInstallationIds =
    repositoryScan && mutationsEnabled
      ? latestInstallationPerAccount(activeInstallations).map(
          (installation) => installation.githubInstallationId,
        )
      : [];
  const refreshGitLab = Boolean(
    gitLabAccess && gitLabAccess !== "not_connected",
  );
  const canRefresh = refreshInstallationIds.length > 0 || refreshGitLab;
  const emptyState =
    repositories.length === 0 ? (
      <RepositoryListEmptyState
        installation={
          latestInstallationPerAccount(activeInstallations)[0] ?? null
        }
        canRequestScan={refreshInstallationIds.length > 0}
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
        available: supportsSettings(repository),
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
        {repositories.length === 0 && !gitLabAccess && !canRefresh ? null : (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-200/10 px-4 py-3 lg:px-6">
            <p className="text-sm font-semibold text-cyan-100">
              Repository providers
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {gitLabAccess ? (
                <LinkButton
                  href="/account/repositories?source=gitlab"
                  variant="ghost"
                  size="sm"
                >
                  {gitLabAccess === "not_connected"
                    ? "Connect GitLab"
                    : "Manage GitLab connection"}
                </LinkButton>
              ) : null}
              {canRefresh ? (
                <RefreshRepositories
                  key={workspace.id}
                  workspaceId={workspace.id}
                  actorId={repositoryScan?.actorId ?? null}
                  githubInstallationIds={refreshInstallationIds}
                  gitLab={refreshGitLab}
                />
              ) : null}
              {repositories.length === 0 ? null : (
                <>
                  <RepositorySkillsDialog workspaceId={workspace.id} />
                  <BulkProviderSetupAction
                    {...providerDialog}
                    limit={PROVIDER_SETUP_MAX_REPOSITORIES}
                    editableRepositoryIds={repositories
                      .filter(
                        (repository) =>
                          mutationsEnabled &&
                          supportsSettings(repository) &&
                          canEditSettings(repository.id),
                      )
                      .map((repository) => repository.id)}
                  />
                </>
              )}
            </div>
          </div>
        )}
        {repositories.length === 0 ? null : (
          <>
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
                  const canEditRepositorySettings =
                    canEditSettings(repository.id) &&
                    supportsSettings(repository);
                  const hasManagedReviews = hasManagedSetup(repository);
                  const providerContext = repositoryProviderContext({
                    workspace,
                    repository,
                    summary,
                    allowOrganizationSecrets:
                      directConfigRepositoryIds === null,
                    canManageCredentials:
                      getScmProviderPort(repository.provider).capabilities
                        .enterpriseInstallation &&
                      mutationsEnabled &&
                      repository.selected &&
                      !repository.archived,
                  });
                  const providerTarget = {
                    kind: "repository",
                    repository: providerContext,
                  } as const;
                  const repositoryUrl = repositorySourceUrl(repository);
                  const hostedRepository = hostedPool.repositories.find(
                    (candidate) => candidate.id === repository.id,
                  );
                  const setupDisclosureId = `repo-setup-${repository.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
                  const isSelectedRepository =
                    repository.id === selectedRepositoryId;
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
                      {scmProviderCapability(
                        repository.provider,
                        "workflowProvisioning",
                      ) && repository.setupStatus === "setup_pr_open" ? (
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
                            title={`${getScmProviderPort(repository.provider).label} repository`}
                            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-cyan-200/15 bg-cyan-300/[0.07]"
                          >
                            <SourceProviderLogo
                              provider={repository.provider}
                              className="h-3.5 w-3.5"
                            />
                          </span>
                          <RepositoryNameLink
                            fullName={repository.fullName}
                            repositoryUrl={repositoryUrl}
                            className="min-w-0 break-words text-sm font-semibold leading-snug text-cyan-50 sm:text-[0.95rem]"
                          />
                          {scmProviderCapability(
                            repository.provider,
                            "workflowProvisioning",
                          ) ? (
                            <RepositoryStarsBadge
                              stargazersCount={repository.stargazersCount}
                            />
                          ) : null}
                          <span
                            data-row-provider-line
                            className="flex w-full min-w-0"
                          >
                            {hasManagedReviews ? (
                              <ProviderLine
                                {...providerDialog}
                                mutationsEnabled={
                                  mutationsEnabled && canEditRepositorySettings
                                }
                                compact
                                compactReturnFocusId={setupDisclosureId}
                                summary={summary}
                                target={providerTarget}
                              />
                            ) : null}
                          </span>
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
                          {scmProviderCapability(
                            repository.provider,
                            "managedReviewSetup",
                          ) ? (
                            <label
                              htmlFor={setupDisclosureId}
                              title={`Review settings for ${repository.fullName}`}
                              className="setup-toggle inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border border-cyan-300/25 bg-cyan-300/[0.035] px-3 py-1 text-xs text-cyan-50 transition-colors hover:border-cyan-300/50 hover:bg-cyan-300/[0.075]"
                            >
                              {gitLabRepositoryStatus(repository)}
                              <span className="sr-only">{` · Review settings for ${repository.fullName}`}</span>
                              <SetupDisclosureChevron />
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
                        {scmProviderCapability(
                          repository.provider,
                          "managedReviewSetup",
                        ) ? (
                          <div className="space-y-4 border-t border-cyan-200/10 pt-4">
                            <GitLabRepositoryDetails
                              repository={repository}
                              workspaceId={workspace.id}
                              mutationsEnabled={mutationsEnabled}
                            />
                            {hasManagedReviews ? (
                              <ProviderLine
                                {...providerDialog}
                                summary={summary}
                                target={providerTarget}
                                mutationsEnabled={
                                  mutationsEnabled && canEditRepositorySettings
                                }
                              />
                            ) : null}
                            {hasManagedReviews ? (
                              <ReviewPauseControl
                                key={`${workspace.id}:${repository.id}`}
                                workspaceId={workspace.id}
                                repositoryId={repository.id}
                                revision={repository.reviewPauseRevision}
                                paused={repository.reviewsPaused === true}
                                workspacePaused={workspacePaused}
                                canEdit={
                                  mutationsEnabled &&
                                  canEditRepositorySettings &&
                                  repository.selected &&
                                  !repository.archived
                                }
                              />
                            ) : null}
                          </div>
                        ) : (
                          <div className="rounded-2xl border border-cyan-200/10 bg-slate-950/45 px-4 pb-1 pt-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] sm:px-5">
                            {verificationNeeded &&
                            runtimeCompatibility !== "update_required" &&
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
                            {scmProviderCapability(
                              repository.provider,
                              "workflowProvisioning",
                            ) ? (
                              <ReviewPauseControl
                                key={`${workspace.id}:${repository.id}`}
                                workspaceId={workspace.id}
                                repositoryId={repository.id}
                                revision={repository.reviewPauseRevision}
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
                      {scmProviderCapability(
                        repository.provider,
                        "managedReviewSetup",
                      ) ? (
                        hasManagedReviews ? (
                          <RepositoryReviewControls
                            workspaceId={workspace.id}
                            repository={repository}
                            workspacePolicy={workspaceDocument}
                            repositoryPolicy={repositoryPolicy}
                            contextConnections={contextConnections}
                            mutationsEnabled={mutationsEnabled}
                            canEdit={canEditRepositorySettings}
                          />
                        ) : null
                      ) : (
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
                            <RepositoryReviewControls
                              workspaceId={workspace.id}
                              repository={repository}
                              workspacePolicy={workspaceDocument}
                              repositoryPolicy={repositoryPolicy}
                              contextConnections={contextConnections}
                              mutationsEnabled={mutationsEnabled}
                              canEdit={canEditRepositorySettings}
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
                      )}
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
