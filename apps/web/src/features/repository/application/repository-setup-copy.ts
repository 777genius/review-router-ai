export const repositoryWorkflowUpdateCopy = {
  status:
    "The installed review workflow needs an update. Create an update PR and merge it on GitHub, then verify setup here.",
  stepTitle: "Update review workflow",
  helper: "Create a pull request with the workflow update.",
  actionLabel: "Create update PR",
  pendingLabel: "Creating update PR...",
  openActionLabel: "Open update PR",
} as const;

export const repositoryWorkflowVerificationCopy = {
  status:
    "ReviewRouter has not verified this repository’s review workflow. Select Verify setup to check it before the next review.",
  helper: "Check the review workflow installed on GitHub.",
} as const;

export function repositorySetupProgressSummary(
  step: "setup_pr" | "merge_setup_pr" | "provider" | "ready",
  options: {
    readonly verificationNeeded?: boolean;
    readonly workflowUpdateRequired?: boolean;
    readonly providerSetupBeforeWorkflow?: boolean;
  } = {},
): string {
  switch (step) {
    case "setup_pr":
      return options.verificationNeeded
        ? "1 of 4 - verification needed"
        : options.workflowUpdateRequired
          ? "1 of 4 - workflow update needed"
          : options.providerSetupBeforeWorkflow
            ? "1 of 4 - connect Codex"
            : "1 of 4 - setup PR needed";
    case "merge_setup_pr":
      return options.verificationNeeded
        ? "2 of 4 - verify setup"
        : "2 of 4 - merge setup PR";
    case "provider":
      return options.providerSetupBeforeWorkflow
        ? "3 of 4 - check Codex setup"
        : "3 of 4 - enable review";
    case "ready":
      return "4 of 4 - complete";
  }
}

export function isSetupRecoveryIssue(
  value: string | null | undefined,
): boolean {
  return (
    value === "setup_pr_closed" ||
    value === "setup_pr_branch_deleted" ||
    value === "setup_pr_wrong_base_branch" ||
    value === "setup_pr_workflow_mismatch"
  );
}
