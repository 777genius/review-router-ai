export function orgRulesetStatusTone(
  status: string | undefined,
): "success" | "warning" | "danger" | "neutral" {
  switch (status) {
    case "configured":
      return "success";
    case "requested":
    case "processing":
      return "warning";
    case "failed":
      return "danger";
    default:
      return "neutral";
  }
}

export function orgRulesetErrorText(error: string): string {
  switch (error) {
    case "codex_runtime_migration_target_unavailable":
      return "A compatible credential-preserving runtime update is not published for this connection yet. The existing pin remains installed.";
    case "codex_runtime_migration_source_mismatch":
    case "codex_runtime_migration_source_changed":
    case "codex_runtime_migration_repository_changed":
    case "codex_runtime_migration_bootstrap_source_mismatch":
    case "codex_runtime_migration_ingress_changed":
      return "The repository, workflow, or current credentials changed during the runtime update. Review the existing migration run and setup state before continuing.";
    case "codex_runtime_migration_runs_not_drained":
      return "Admitted reviews are still running. Wait for them to finish, then continue the runtime update.";
    case "codex_runtime_migration_inventory_incomplete":
    case "codex_runtime_migration_inventory_changed":
    case "codex_runtime_migration_ingress_state_unknown":
    case "codex_runtime_migration_ingress_not_disabled":
    case "codex_runtime_migration_disable_unconfirmed":
    case "codex_runtime_migration_enable_unconfirmed":
    case "codex_runtime_migration_dispatch_ambiguous":
    case "codex_runtime_migration_recovery_required":
    case "codex_runtime_migration_recovery_conflict":
    case "codex_runtime_migration_activation_invalid":
      return "The runtime update needs recovery because its exact GitHub or setup state could not be confirmed. Inspect the existing migration run before continuing. The old workflow is not re-enabled automatically.";
    case "codex_runtime_migration_bootstrap_cleanup_required":
      return "Merge the final runtime setup PR, which removes the temporary migration workflow, then verify setup to resume reviews.";
    case "codex_runtime_migration_workflow_missing_or_ambiguous":
    case "codex_runtime_migration_bootstrap_not_ready":
      return "Merge the first workflow update PR into the default branch and wait for GitHub to index its migration workflow, then create the next update PR.";
    case "org_admin_permission_required":
      return "Organization Administration: write is required for org-wide rulesets.";
    case "org_rulesets_not_supported":
      return "GitHub organization rulesets are unavailable on this organization plan. Private organization repositories require GitHub Team or Enterprise; use per-repository setup PR fallback until the organization plan is upgraded.";
    case "org_ruleset_permission_update_pending":
      return "GitHub rejected the ruleset probe. The App permission update may still need approval.";
    case "org_ruleset_all_repositories_requires_all_access":
      return "All-repositories ruleset requires the GitHub App installation to be configured for all repositories.";
    case "github_org_ruleset_validation_failed":
      return "GitHub rejected the ruleset payload. If you chose Evaluate, switch to Active unless the organization is on GitHub Enterprise.";
    default:
      return error.replaceAll("_", " ");
  }
}
