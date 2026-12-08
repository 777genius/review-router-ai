import {
  writeRepositorySetupFilter,
  type RepositorySetupFilter,
} from "../../application/repository-setup-state";

export function buildRepositorySelectionUrl(
  workspaceKey: string,
  fullName: string,
): string {
  const params = new URLSearchParams(window.location.search);
  params.set("workspace", workspaceKey);
  params.set("section", "repositories");
  params.set("repository", fullName);
  return `${window.location.pathname}?${params.toString()}`;
}

export function isCurrentRepositoryScope(
  workspaceKey: string,
  initialWorkspaceParam: string | null,
): boolean {
  if (window.location.pathname !== "/dashboard") return false;
  const params = new URLSearchParams(window.location.search);
  const section = params.get("section");
  if (section && section !== "repositories") return false;
  const workspace = params.get("workspace");
  if (!workspace) return !initialWorkspaceParam;
  return workspace === workspaceKey || workspace === initialWorkspaceParam;
}

export function buildSearchUrl({
  workspaceKey,
  query,
  filter,
}: {
  readonly workspaceKey: string;
  readonly query: string;
  readonly filter: RepositorySetupFilter;
}): string {
  const params = new URLSearchParams(window.location.search);
  params.set("workspace", workspaceKey);
  params.set("section", "repositories");
  if (query) {
    params.set("q", query);
  } else {
    params.delete("q");
  }
  writeRepositorySetupFilter(params, filter);

  return `${window.location.pathname}?${params.toString()}`;
}

export function searchUrlMatchesCurrentPage(nextUrl: string): boolean {
  const current = new URL(window.location.href);
  const next = new URL(nextUrl, window.location.origin);
  if (current.pathname !== next.pathname) return false;

  return [
    "workspace",
    "section",
    "repository",
    "q",
    "visibility",
    "setup",
  ].every(
    (key) =>
      (current.searchParams.get(key) ?? "") ===
      (next.searchParams.get(key) ?? ""),
  );
}
