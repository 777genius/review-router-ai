export function dashboardNoticeText(
  notice: string,
  repository: string,
): string {
  switch (notice) {
    case "runtime_migration_bootstrap_pr_ready":
      return "First update PR ready. Merge the temporary migration workflow, then create the next update PR. Your existing credentials stay in GitHub Secrets. A second PR updates the review workflow after existing reviews finish.";
    case "runtime_migration_draining":
      return "The old review workflow is paused while admitted reviews finish. Create the next update PR after they finish. The migration has not copied credentials yet.";
    case "runtime_migration_running":
      return "The credential migration run is confirmed in GitHub. After it finishes, create the final workflow update PR. Reviews resume after that PR is merged and verified.";
    case "runtime_migration_recovery_required":
      return "The migration outcome is not confirmed. The old workflow stays paused. Check the existing GitHub migration run and recover the setup before continuing; the dispatch or secret write will not be repeated automatically.";
    case "app_installed":
      return "GitHub App is connected. Its repositories appear below as soon as the scan finishes. Choose a provider first, then create a setup PR for a repository.";
    case "sync_requested":
      return "ReviewRouter is scanning GitHub again. The repository list updates automatically when the scan finishes.";
    case "sync_already_requested":
      return "A repository scan was requested in the last minute. The repository list updates automatically when it finishes.";
    case "repository_access_refreshed":
      return "GitHub repository access was refreshed for your account.";
    case "setup_pr_ready":
      return repository
        ? `Setup PR is ready for ${repository}.`
        : "Setup PR is ready.";
    case "setup_pr_merged":
      return repository
        ? `Setup PR merge was confirmed for ${repository}.`
        : "Setup PR merge was confirmed.";
    case "provider_setup_confirmed":
      return repository
        ? `Provider setup progress was updated for ${repository}.`
        : "Provider setup progress was updated.";
    case "workflow_already_current":
      return repository
        ? `ReviewRouter workflow is already current for ${repository}.`
        : "ReviewRouter workflow is already current.";
    case "org_ruleset_queued":
      return "Organization-wide required workflow setup was queued. The worker will create or update the central workflow and GitHub ruleset after the permission probe passes.";
    case "review_config_saved":
      return "Review configuration was saved. Future action runs can fetch it through OIDC.";
    case "repository_review_config_saved":
      return repository
        ? `Repository review configuration was saved for ${repository}.`
        : "Repository review configuration was saved.";
    case "repository_review_config_cleared":
      return repository
        ? `${repository} now inherits the workspace review configuration.`
        : "Repository override was cleared.";
    case "memory_saved":
      return "Memory was saved after policy and safety checks.";
    case "memory_suggestion_confirmed":
      return "Suggested memory was confirmed and queued for retrieval indexing.";
    case "memory_suggestion_rejected":
      return "Suggested memory was rejected and will not be used in runtime context.";
    case "memory_disabled":
      return "Memory was disabled and queued for removal from retrieval.";
    case "memory_deleted":
      return "Memory was deleted and queued for removal from retrieval.";
    case "memory_duplicate":
      return "A matching active memory already exists, so nothing was changed.";
    case "memory_already_confirmed":
    case "memory_already_rejected":
    case "memory_already_disabled":
    case "memory_already_deleted":
      return "Memory state was already up to date.";
    case "memory_noop":
      return "No memory change was needed.";
    case "outbox_retry_queued":
      return "Failed background event was queued for retry. Refresh in a few seconds after background processing catches up.";
    case "outbox_retry_not_found":
      return "Failed background event was not found for this workspace.";
    case "outbox_retry_not_dead_letter":
      return "Background event is no longer in dead-letter state and was not manually retried.";
    case "hosted_pool_account_added":
      return "ReviewRouter detected the login. This account is ready for reviews. The session is encrypted on the server and never sent to the browser.";
    case "hosted_pool_account_paused":
      return "Reviews will skip this ChatGPT until you use it again.";
    case "hosted_pool_account_resumed":
      return "This ChatGPT is back in line for reviews.";
    case "hosted_pool_account_updated":
      return "ReviewRouter saved the change. Sessions stay encrypted on the server and are never sent to the browser.";
    case "hosted_pool_account_removed":
      return "This ChatGPT is no longer in the pool. You cannot add this same ChatGPT later.";
    default:
      return "Dashboard action completed.";
  }
}

export function dashboardNoticeTitle(notice: string): string {
  if (notice.startsWith("runtime_migration_")) return "Workflow update";
  switch (notice) {
    case "app_installed":
      return "GitHub App installed";
    case "sync_requested":
    case "sync_already_requested":
      return "Refresh queued";
    case "repository_access_refreshed":
      return "Access refreshed";
    case "setup_pr_ready":
      return "Setup PR ready";
    case "setup_pr_merged":
      return "Setup PR merged";
    case "provider_setup_confirmed":
      return "Provider setup confirmed";
    case "workflow_already_current":
      return "Workflow installed";
    case "org_ruleset_queued":
      return "Org-wide setup queued";
    case "review_config_saved":
    case "repository_review_config_saved":
    case "repository_review_config_cleared":
      return "Model settings saved";
    case "memory_saved":
      return "Memory saved";
    case "memory_suggestion_confirmed":
      return "Suggestion approved";
    case "memory_suggestion_rejected":
      return "Suggestion rejected";
    case "memory_disabled":
      return "Memory disabled";
    case "memory_deleted":
      return "Memory deleted";
    case "memory_duplicate":
      return "Duplicate skipped";
    case "memory_already_confirmed":
    case "memory_already_rejected":
    case "memory_already_disabled":
    case "memory_already_deleted":
    case "memory_noop":
      return "Memory unchanged";
    case "outbox_retry_queued":
    case "outbox_retry_not_found":
    case "outbox_retry_not_dead_letter":
      return "Retry updated";
    case "hosted_pool_account_added":
      return "ChatGPT connected";
    case "hosted_pool_account_paused":
      return "Account paused";
    case "hosted_pool_account_resumed":
      return "Account ready again";
    case "hosted_pool_account_updated":
      return "Account updated";
    case "hosted_pool_account_removed":
      return "Account removed";
    default:
      return "Action complete";
  }
}

export function dashboardNoticeTone(
  notice: string,
): "success" | "warning" | "danger" | "accent" {
  if (notice.startsWith("runtime_migration_")) return "warning";
  switch (notice) {
    case "setup_pr_ready":
    case "setup_pr_merged":
    case "provider_setup_confirmed":
    case "app_installed":
    case "workflow_already_current":
    case "review_config_saved":
    case "repository_review_config_saved":
    case "repository_review_config_cleared":
    case "memory_saved":
    case "memory_suggestion_confirmed":
    case "memory_suggestion_rejected":
    case "memory_disabled":
    case "memory_deleted":
    case "repository_access_refreshed":
    case "hosted_pool_account_added":
    case "hosted_pool_account_paused":
    case "hosted_pool_account_resumed":
    case "hosted_pool_account_updated":
    case "hosted_pool_account_removed":
      return "success";
    case "sync_already_requested":
    case "memory_duplicate":
    case "memory_already_confirmed":
    case "memory_already_rejected":
    case "memory_already_disabled":
    case "memory_already_deleted":
    case "memory_noop":
      return "accent";
    case "outbox_retry_not_found":
    case "outbox_retry_not_dead_letter":
      return "warning";
    default:
      return "accent";
  }
}
