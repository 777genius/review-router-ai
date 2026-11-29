import { bestEffortDiagnostic } from "@reviewrouter/shared";
import type { processConflictReviewDetection } from "../../application/use-cases/process-conflict-review-detection";

type Dependencies = Parameters<typeof processConflictReviewDetection>[1];
export type ConflictReviewFailureStage =
  | "repository_read"
  | "rollout_read"
  | "pull_request_list"
  | "workflow_read"
  | "pull_request_read"
  | "attempt_create"
  | "dispatch_refresh"
  | "dispatch_send"
  | "dispatch_record"
  | "dispatch_failure_record";
export type ConflictReviewOperationFailure = Readonly<{
  stage: ConflictReviewFailureStage;
  error: unknown;
}>;

/** Observe adapter calls without changing application policy or error identity. */
export function observeConflictReviewDependencies(
  dependencies: Dependencies,
  observeFailure:
    | ((failure: ConflictReviewOperationFailure) => undefined)
    | undefined,
): Dependencies {
  if (observeFailure === undefined) return dependencies;
  const { github, repositories, rolloutPolicy } = dependencies;
  const observe = async <T>(
    stage: ConflictReviewFailureStage,
    operation: () => T | Promise<T>,
  ): Promise<T> => {
    try {
      return await operation();
    } catch (error: unknown) {
      bestEffortDiagnostic(() => observeFailure({ stage, error }));
      throw error;
    }
  };
  return {
    clock: dependencies.clock,
    ...(rolloutPolicy === undefined
      ? {}
      : {
          rolloutPolicy: {
            isConflictReviewFallbackAllowed: (input) =>
              observe("rollout_read", () =>
                rolloutPolicy.isConflictReviewFallbackAllowed(input),
              ),
          },
        }),
    github: {
      listOpenPullRequestNumbersForBase: (input) =>
        observe("pull_request_list", () =>
          github.listOpenPullRequestNumbersForBase(input),
        ),
      getReviewWorkflowCapability: (input) =>
        observe("workflow_read", () =>
          github.getReviewWorkflowCapability(input),
        ),
      getPullRequest: (input) =>
        observe("pull_request_read", () => github.getPullRequest(input)),
      dispatchConflictReview: (input) =>
        observe("dispatch_send", () => github.dispatchConflictReview(input)),
    },
    repositories: {
      findRepositoryByGitHubIdentity: (input) =>
        observe("repository_read", () =>
          repositories.findRepositoryByGitHubIdentity(input),
        ),
      tryCreateAttempt: (input) =>
        observe("attempt_create", () => repositories.tryCreateAttempt(input)),
      refreshAttemptDispatch: (input) =>
        observe("dispatch_refresh", () =>
          repositories.refreshAttemptDispatch(input),
        ),
      markAttemptDispatched: (input) =>
        observe("dispatch_record", () =>
          repositories.markAttemptDispatched(input),
        ),
      markAttemptFailed: (input) =>
        observe("dispatch_failure_record", () =>
          repositories.markAttemptFailed(input),
        ),
      markAttemptSkipped: (input) => repositories.markAttemptSkipped(input),
    },
  };
}
