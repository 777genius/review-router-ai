import { dashboardErrorText as sharedDashboardErrorText } from "../../dashboard-mutations/public";

export type SetupIssue =
  | "setup_pr_closed"
  | "setup_pr_branch_deleted"
  | "setup_pr_wrong_base_branch"
  | "setup_pr_workflow_mismatch";

export function dashboardErrorText(error: string): string {
  switch (error) {
    case "dashboard_action_stale":
      return "The dashboard was updated while this page was open. Refresh the page, then click again.";
    case "setup_pr_not_merged":
      return "GitHub does not show the workflow on the setup PR target branch yet. If you just merged the setup PR, wait a few seconds; the dashboard will advance automatically when GitHub metadata catches up. If the setup PR was merged a while ago, an older ReviewRouter workflow left in the repository can also block this check: remove reviewrouter.yml, reviewrouter-codex.yml and reviewrouter-interaction.yml if they exist, then check again.";
    case "setup_legacy_workflows_present":
      return "Older ReviewRouter workflows are still in the repository (reviewrouter.yml, reviewrouter-codex.yml or reviewrouter-interaction.yml), so the new setup cannot be confirmed. Recreate the setup PR: it removes them (including the /rr comment commands), then merge it and check again.";
    case "setup_pr_closed":
      return "The saved setup PR was closed before it was merged. Recreate the setup PR, then merge the new one.";
    case "setup_pr_branch_deleted":
      return "The saved setup PR branch was deleted, so GitHub cannot merge that PR anymore. Recreate the setup PR to continue.";
    case "setup_pr_wrong_base_branch":
      return "The saved setup PR was merged outside the allowed setup branches. Recreate the setup PR, then merge it into the repository default branch.";
    case "setup_pr_workflow_mismatch":
      return "The merged setup PR does not contain the expected ReviewRouter workflow. Recreate the setup PR and merge it without edits, then check again.";
    case "dashboard_action_failed":
      return "The dashboard action failed. Retry once, then inspect server logs if it repeats.";
    case "github_operation_forbidden":
      return "GitHub refused the setup PR update. Check GitHub App Contents, Workflows, and Pull requests write permissions, then retry.";
    case "github_operation_not_found":
      return "GitHub could not find the repository or setup branch. Sync the installation, confirm repository access, then retry.";
    case "github_operation_conflict":
      return "GitHub reported a write conflict while updating the setup PR. Retry once after the current GitHub operation settles.";
    case "github_validation_failed":
      return "GitHub rejected the setup PR update. Check whether the setup PR can be reopened, or delete the setup branch and retry.";
    case "github_service_unavailable":
      return "GitHub is temporarily unavailable for this setup action. Retry after GitHub recovers.";
    case "github_operation_failed":
      return "The setup check could not be completed. The repository may have changed while it ran, so wait a moment and check again. If it repeats, look for dashboard_action_unclassified_error in the web server log.";
    default:
      return sharedDashboardErrorText(error);
  }
}

export function normalizeSetupIssue(
  value: string | null | undefined,
): SetupIssue | null {
  return value === "setup_pr_closed" ||
    value === "setup_pr_branch_deleted" ||
    value === "setup_pr_wrong_base_branch" ||
    value === "setup_pr_workflow_mismatch"
    ? value
    : null;
}

export function setupIssueHelperText(issue: SetupIssue): string {
  switch (issue) {
    case "setup_pr_closed":
      return "Previous setup PR was closed. Recreate it.";
    case "setup_pr_branch_deleted":
      return "Setup PR branch was deleted. Recreate it.";
    case "setup_pr_wrong_base_branch":
      return "Setup PR was merged outside the allowed setup branches. Recreate it.";
    case "setup_pr_workflow_mismatch":
      return "Merged setup PR does not contain the expected workflow. Recreate it and merge without edits.";
  }
}
