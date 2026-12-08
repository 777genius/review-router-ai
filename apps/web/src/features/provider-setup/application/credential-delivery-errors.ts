import type { ProviderSecretScope } from "@reviewrouter/features-provider-setup";

export type VerificationFallbackError =
  | "repository_not_visible_to_github_app"
  | "provider_secret_not_found"
  | "provider_secret_not_available_to_repository"
  | "provider_secret_check_permission_required";

export function rotatingCommandCanRetry(error: string): boolean {
  return ![
    "codex_rotating_setup_issuance_quiesced",
    "codex_rotating_identity_quarantined",
    "codex_rotating_mutation_ownership_ambiguous",
    "codex_rotating_provider_identity_mismatch",
    "codex_rotating_setup_recovery_already_used",
    "codex_rotating_setup_recovery_not_required",
    "codex_rotating_setup_recovery_request_conflict",
    "codex_rotating_remote_outcome_unknown",
    "repository_not_found",
    "repository_not_selected",
    "repository_archived",
    "installation_not_active",
    "repository_mutation_forbidden",
    "workspace_mutation_forbidden",
    "dashboard_mutation_requires_sign_in",
    "dashboard_auth_misconfigured",
    "dashboard_mutations_disabled",
    "codex_rotating_not_enabled",
    "codex_rotating_installer_missing",
    "codex_rotating_installer_descriptor_incomplete",
    "invalid_codex_rotating_installer_sha256",
    "invalid_review_router_web_url",
    "server_misconfigured",
  ].includes(error);
}

export function isVerificationFallbackError(
  value: unknown,
): value is VerificationFallbackError {
  return (
    value === "repository_not_visible_to_github_app" ||
    value === "provider_secret_not_found" ||
    value === "provider_secret_not_available_to_repository" ||
    value === "provider_secret_check_permission_required"
  );
}

export function verificationErrorAllowsManual(
  error: VerificationFallbackError | null,
): boolean {
  return (
    error === "provider_secret_check_permission_required" ||
    error === "repository_not_visible_to_github_app"
  );
}

export function verificationErrorText(input: {
  readonly error: VerificationFallbackError;
  readonly scope: ProviderSecretScope;
  readonly secretNames: string;
  readonly repositoryFullName: string;
  readonly organizationLogin: string | null;
}): string {
  switch (input.error) {
    case "provider_secret_not_found":
      return input.scope === "repository"
        ? `${input.secretNames} is not in the Actions secrets of ${input.repositoryFullName} yet. Run the command, then check again.`
        : `${input.secretNames} is not an Actions secret of ${input.organizationLogin ?? "the organization"} yet. Ask an organization owner to add it, or use a repository secret.`;
    case "provider_secret_not_available_to_repository":
      return `${input.secretNames} exists in the organization, but ${input.repositoryFullName} is not allowed to use it. Add the repository under the secret's repository access on GitHub, or use a repository secret.`;
    case "repository_not_visible_to_github_app":
      return "ReviewRouter cannot read this repository through its GitHub App. Confirm manually only if GitHub shows the secret.";
    case "provider_secret_check_permission_required":
      return "ReviewRouter cannot read the secret list on GitHub. Confirm manually only if GitHub shows the secret and the repository can use it.";
  }
}

export function managedVerificationErrorText(
  error: VerificationFallbackError,
  secretName: string,
  repositoryFullName: string,
): string {
  switch (error) {
    case "provider_secret_not_found":
      return `${secretName} was not found in the GitHub Actions secrets of ${repositoryFullName}. Reinstall the saved key, or check again if you restored it on GitHub.`;
    case "provider_secret_not_available_to_repository":
      return `${secretName} exists in the organization, but ${repositoryFullName} is not allowed to use it. Add this repository under the secret's repository access on GitHub, then check again.`;
    case "repository_not_visible_to_github_app":
      return "The ReviewRouter GitHub App cannot access this repository. Add it to the app's selected repositories, then try again.";
    case "provider_secret_check_permission_required":
      return "ReviewRouter cannot read this repository's GitHub secrets. Check the GitHub App's Secrets permission, then try again.";
  }
}

export function confirmErrorText(error: string): string {
  switch (error) {
    case "dashboard_action_stale":
      return "The dashboard changed while this page was open. Refresh the page, then try again.";
    case "github_operation_forbidden":
      return "GitHub refused the check. Check the ReviewRouter GitHub App permissions, then retry.";
    case "github_operation_not_found":
      return "GitHub could not find the repository or its secrets. Sync repositories, then retry.";
    case "github_service_unavailable":
      return "GitHub is not available right now. Retry later.";
    case "rate_limited":
      return "Too many requests for this repository. Wait a little, then retry.";
    case "repository_mutation_forbidden":
      return "You need write, maintain or admin access to this repository on GitHub.";
    case "workspace_mutation_forbidden":
      return "You cannot change this workspace.";
    case "entitlement_denied":
      return "The workspace plan does not include this.";
    case "codex_rotating_not_enabled":
      return rotatingErrorText(error);
    case "codex_rotating_setup_not_ready":
      return "The Codex connection is not ready. Return to repository setup to finish or merge its setup PR, then check again.";
    case "codex_rotating_workflow_namespace_not_ready":
      return "The workflow does not match this Codex connection yet. Return to repository setup to create or merge its setup PR, then check again.";
    case "codex_setup_confirmation_outcome_unknown":
      return "The check did not return a result. The server may already have completed it. Check again; a new setup command is not needed for this check.";
    default:
      return "The setup could not be saved. Retry once; if it repeats, contact support.";
  }
}

export function managedKeyErrorText(code: string): string {
  switch (code) {
    case "workspace_admin_forbidden":
      return "Only workspace owners and admins install keys.";
    case "stored_api_key_unavailable":
      return "There is no saved key yet. Add the provider again with its key.";
    case "anthropic_api_key_invalid":
      return "Enter an Anthropic Console API key, not a Claude subscription token.";
    case "repository_not_available_to_github_app":
      return "The ReviewRouter GitHub App cannot reach this repository.";
    case "insufficient_permissions":
      return "The GitHub App cannot write repository secrets. Approve the Secrets permission, then retry.";
    case "rate_limited":
      return "GitHub rate limit reached. Retry later.";
    case "provider_key_reconciliation_required":
    case "persistence_failed":
      return "GitHub accepted the key, but ReviewRouter must reconcile its status. Retry in a minute.";
    case "provider_key_storage_not_configured":
      return "Key storage is not configured on this server.";
    default:
      return code.startsWith("entitlement_denied")
        ? "The workspace plan does not include managed keys."
        : "The key could not be installed. Retry once; if it repeats, contact support.";
  }
}

export function rotatingErrorText(error: string): string {
  switch (error) {
    case "codex_rotating_not_enabled":
      return "Codex with automatic refresh is not enabled on this ReviewRouter server.";
    case "codex_rotating_setup_issuance_quiesced":
      return "New Codex setup commands are paused for maintenance. Wait until they reopen; do not retry now.";
    case "repository_not_found":
    case "repository_not_selected":
      return "This repository is not selected for the GitHub App. Sync repositories, then reopen this dialog.";
    case "repository_archived":
      return "Archived repositories cannot be set up.";
    case "installation_not_active":
      return "The GitHub App installation is not active. Reinstall or reconnect it.";
    case "repository_mutation_forbidden":
    case "workspace_mutation_forbidden":
      return "You need write, maintain or admin access to this repository on GitHub.";
    case "rate_limited":
      return "Too many setup commands for this repository. Wait a little, then retry.";
    case "codex_rotating_setup_in_progress":
      return "Another setup command for this repository is still open. Finish it or wait until it expires.";
    case "codex_rotating_setup_recovery_required":
      return "An earlier setup command was used, so the GitHub secret may already have changed. Setup stays blocked until someone with access recovers it.";
    case "codex_rotating_identity_quarantined":
      return "This setup is quarantined. An operator must repair it; recovery does not rewrite it.";
    case "codex_rotating_provider_identity_mismatch":
      return "This connection no longer matches the repository. Contact an operator before trying to reconnect.";
    case "codex_rotating_setup_recovery_already_used":
      return "This recovery request has already been used. Check the setup before starting another recovery.";
    case "codex_rotating_setup_recovery_not_required":
      return "Recovery is not needed for this connection. Check the setup instead.";
    case "codex_rotating_remote_outcome_unknown":
      return "GitHub may have accepted an earlier credential update. Keep earlier installers stopped and check setup. Contact an operator if it remains blocked.";
    case "codex_rotating_mutation_fence_conflict":
      return "A review run is still updating this credential. Wait for it to finish, then retry.";
    case "codex_rotating_mutation_still_active":
      return "An earlier installer or review run may still be writing. Stop it and wait for the safety deadline before retrying.";
    case "codex_rotating_mutation_ownership_ambiguous":
      return "ReviewRouter cannot tell which installer owns the current change. Keep setup blocked and contact an operator.";
    case "codex_rotating_setup_recovery_request_conflict":
      return "Another recovery is already in progress for this repository. Finish that recovery or check the setup before starting again.";
    case "codex_rotating_setup_lock_failed":
      return "Another request is setting up this repository. Wait a few seconds, then retry.";
    case "codex_rotating_installer_missing":
    case "codex_rotating_installer_descriptor_incomplete":
    case "invalid_codex_rotating_installer_sha256":
    case "invalid_review_router_web_url":
    case "dashboard_auth_misconfigured":
    case "server_misconfigured":
      return "The Codex installer is not configured on this server. This is a deployment problem, not something to fix on GitHub.";
    case "dashboard_mutation_requires_sign_in":
      return "Sign in again, then reopen this repository's setup.";
    case "dashboard_mutations_disabled":
      return "Setup changes are disabled on this server. You can return when they are enabled again.";
    default:
      return "ReviewRouter could not create the setup command. Retry once; if it repeats, send this error code to support.";
  }
}
