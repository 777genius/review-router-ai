import type { DashboardActionFormAction } from "../../../dashboard-mutations/ui";

/**
 * Server Actions of the repository setup workflow. The module composition
 * passes them in, so the repository forms do not reach up into the features
 * that own the mutations.
 */
export type RepositorySetupActions = Readonly<{
  createSetupPullRequest: DashboardActionFormAction;
  confirmSetupPullRequestMerged: DashboardActionFormAction;
}>;

/** Server Actions of the repository review settings editor. */
export type RepositoryPolicyActions = Readonly<{
  saveRepositoryReviewConfig: DashboardActionFormAction;
  clearRepositoryReviewConfig: DashboardActionFormAction;
}>;
