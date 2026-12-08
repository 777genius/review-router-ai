import { createSetupPullRequestClientAction } from "../features/codex-oauth-rotating/adapters/actions/setup-pull-request-actions";
import { confirmSetupPullRequestMergedClientAction } from "../features/codex-oauth-rotating/adapters/actions/setup-pull-request-merge-actions";
import {
  clearRepositoryReviewConfigClientAction,
  saveRepositoryReviewConfigClientAction,
} from "../features/provider-setup/adapters/actions/review-config-actions";
import type {
  RepositoryPolicyActions,
  RepositorySetupActions,
} from "../features/repository/ui";

/** Setup workflow Server Actions that the repository setup forms submit. */
export const repositorySetupActions: RepositorySetupActions = {
  createSetupPullRequest: createSetupPullRequestClientAction,
  confirmSetupPullRequestMerged: confirmSetupPullRequestMergedClientAction,
};

/** Review settings Server Actions that the repository policy editor submits. */
export const repositoryPolicyActions: RepositoryPolicyActions = {
  saveRepositoryReviewConfig: saveRepositoryReviewConfigClientAction,
  clearRepositoryReviewConfig: clearRepositoryReviewConfigClientAction,
};
