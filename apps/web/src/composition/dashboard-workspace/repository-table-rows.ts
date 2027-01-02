import { scmProviderCapability } from "@reviewrouter/shared/scm";
import type { RepositorySearchIndexItem } from "../../features/repository/ui";
import {
  buildRepositorySearchText,
  repositorySourceUrl,
} from "../../features/repository/server";
import {
  compareRepositorySetupRows,
  repositoryMatchesSetupFilter,
  tokenizeRepositorySearch,
  safeGitHubDashboardLink,
} from "../../features/repository/public";
import type { RepositoryTableProps } from "./repository-table-props";
import { gitLabRepositoryStatus } from "./gitlab-repository-details";

export const MAX_RENDERED_REPOSITORY_ROWS = 24;

/** Orders, indexes and filters the repository rows rendered by the table. */
export function buildRepositoryTableRows({
  repositoryReadiness,
  health,
  provisioning,
  searchQuery,
  searchFilter,
  searchProvider,
  selectedRepositoryId,
}: Pick<
  RepositoryTableProps,
  | "repositoryReadiness"
  | "health"
  | "provisioning"
  | "searchQuery"
  | "searchFilter"
  | "searchProvider"
  | "selectedRepositoryId"
>) {
  const repositoryHealthById = new Map(
    health.map((item) => [item.repositoryId, item] as const),
  );
  const repositoryProvisioningById = new Map(
    provisioning.map((item) => [item.repositoryId, item] as const),
  );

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
      provider: row.repository.provider,
      visibility: row.repository.visibility,
      state: row.state,
      setupProgressStep: row.setupProgressStep,
      ...(scmProviderCapability(row.repository.provider, "managedReviewSetup")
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
              row.repository.provider === searchProvider) &&
            repositoryMatchesSetupFilter(
              { visibility: row.repository.visibility, state: row.state },
              searchFilter,
            ) &&
            initialSearchTokens.every((token) =>
              row.searchableText.includes(token),
            ),
        );
  const selectedRow = selectedRepositoryId
    ? (rows.find((row) => row.repository.id === selectedRepositoryId) ?? null)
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
  return { rows, searchIndex, selectedRow, displayRows };
}
