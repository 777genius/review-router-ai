import {
  providerSetupDenialText,
  type ProviderSetupDecision,
  type ProviderSourceOption,
} from "./provider-setup-model";
import { dashboardErrorText } from "../../dashboard-mutations/public";
import type { ProviderSetupAssignmentResult } from "./provider-setup-action-results";

export function sourceDescription(option: ProviderSourceOption): string {
  switch (option.credentialKind) {
    case "gateway_binding":
      return "An account connected in Connections. The credential stays on the server; nothing is added to GitHub.";
    case "managed_api_key":
      return option.managedKey?.uploaded
        ? "ReviewRouter installs the saved key in each repository."
        : "An owner or admin pastes the key once; ReviewRouter installs it in each repository.";
    case "user_ci_secret":
      return option.authMode === "claude_code_oauth"
        ? "Use your Claude Code subscription. Add its token directly to GitHub Secrets during repository setup."
        : "You add the credential to the repository's GitHub secrets yourself.";
    case "repository_rotating":
      return "For this repository only. Connect from your computer; reviews refresh the session automatically. Finish the connection in repository setup.";
    case "hosted_pool":
      return "Uses this workspace's hosted Codex sessions.";
  }
}

export function deniedText(
  decision: ProviderSetupDecision | undefined,
): string {
  return decision && !decision.allowed
    ? providerSetupDenialText(decision.reason)
    : "";
}

export function actionErrorText(
  result: Readonly<{ error: string; reason?: string }>,
): string {
  return result.reason
    ? providerSetupDenialText(
        result.reason as Parameters<typeof providerSetupDenialText>[0],
      )
    : dashboardErrorText(result.error);
}

export function assignmentText(result: ProviderSetupAssignmentResult): string {
  if (result.status === "denied")
    return result.reason
      ? providerSetupDenialText(result.reason)
      : dashboardErrorText(
          result.error ?? "repository_config_mutation_forbidden",
        );
  if (result.status === "conflict")
    return "This repository changed while you were choosing. Open it and try again.";
  return dashboardErrorText(result.error ?? "dashboard_action_failed");
}

export function viewErrorText(error: unknown): string {
  const code = error instanceof Error ? error.message : "";
  switch (code) {
    case "sign_in_required":
      return "Sign in again to choose a provider.";
    case "provider_setup_forbidden":
      return "You cannot change providers in this workspace.";
    case "repository_not_found":
    case "workspace_not_found":
      return "This repository or workspace is no longer available. Refresh the page.";
    default:
      return "Providers could not be loaded.";
  }
}
