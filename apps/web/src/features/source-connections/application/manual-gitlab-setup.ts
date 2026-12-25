import { isManualGitLabSetupSupported } from "@reviewrouter/features-gitlab-integration";

export function isManualGitLabSetupAvailable(sourceUrl?: string): boolean {
  return isManualGitLabSetupSupported({
    apiBaseUrl: process.env.REVIEW_ROUTER_GITLAB_API_BASE_URL,
    sourceUrl,
  });
}

export function assertManualGitLabSetupAvailable(sourceUrl?: string): void {
  if (!isManualGitLabSetupAvailable(sourceUrl))
    throw new Error("gitlab_manual_setup_unavailable");
}
