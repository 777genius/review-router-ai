import type { RepositorySetupFilter } from "./repository-setup-state";

export function buildRepositorySearchHelperText({
  hasActiveQuery,
  activeFilter,
  matchingCount,
  renderedCountLabel,
  renderedRepositoryCount,
  rowLimit,
  totalRepositoryCount,
}: {
  readonly hasActiveQuery: boolean;
  readonly activeFilter: RepositorySetupFilter;
  readonly matchingCount: number;
  readonly renderedCountLabel: number;
  readonly renderedRepositoryCount: number;
  readonly rowLimit: number;
  readonly totalRepositoryCount: number;
}): string {
  if (hasActiveQuery || activeFilter !== "all") {
    const label = repositoryFilterResultLabel(activeFilter);
    if (matchingCount > rowLimit) {
      return `${matchingCount} ${label}. Showing ${renderedCountLabel} rows.`;
    }
    return `${matchingCount} ${label}.`;
  }
  if (renderedRepositoryCount < totalRepositoryCount) {
    return `Showing ${renderedRepositoryCount} of ${totalRepositoryCount}. Search or filter to find a repository.`;
  }
  return "";
}

function repositoryFilterResultLabel(filter: RepositorySetupFilter): string {
  switch (filter) {
    case "private":
      return "private repositories";
    case "public":
      return "public repositories";
    case "attention":
      return "repositories need attention";
    case "setting_up":
      return "repositories setting up";
    case "unverified":
      return "repositories awaiting review verification";
    case "ready":
      return "ready repositories";
    case "not_set_up":
      return "repositories not set up";
    case "all":
      return "matching repositories";
  }
}

export function selectVisibleRepositoryIds(
  matchingIds: readonly string[],
  rowLimit: number,
  selectedRepositoryId: string | null,
): string[] {
  if (rowLimit <= 0) return [];
  const firstPage = matchingIds.slice(0, rowLimit);
  if (
    selectedRepositoryId &&
    matchingIds.includes(selectedRepositoryId) &&
    !firstPage.includes(selectedRepositoryId)
  ) {
    return [selectedRepositoryId, ...firstPage.slice(0, rowLimit - 1)];
  }
  return firstPage;
}
