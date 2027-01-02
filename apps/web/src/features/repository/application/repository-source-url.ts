import { scmRepositoryUrl } from "@reviewrouter/shared/scm";
import { safeGitHubDashboardLink } from "./safe-dashboard-link";

type DashboardRepositorySource = {
  readonly provider: "github" | "gitlab";
  readonly fullName: string;
  readonly sourceBaseUrl?: string | null;
};

export function repositorySourceUrl(
  repository: DashboardRepositorySource,
): string | null {
  const url = scmRepositoryUrl(repository.provider, repository);
  if (!url) return null;
  return url.startsWith("https://github.com/")
    ? safeGitHubDashboardLink(url)
    : url;
}
