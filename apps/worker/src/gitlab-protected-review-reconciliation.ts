import { ReviewRequestedDispatchLookupStatus } from "@reviewrouter/features-review-executions";
import type { GitLabProtectedReviewPipelinePort } from "@reviewrouter/features-gitlab-integration";
import type { GitLabProtectedReviewConfigStore } from "./gitlab-protected-review-config-store";

/** Never infer absence from a missing receipt: the provider POST may have
 * succeeded before its response or durable receipt was lost. */
export async function reconcileGitLabProtectedReview(
  input: {
    readonly requestId: string;
    readonly projectId: string;
    readonly signal?: AbortSignal | undefined;
  },
  dependencies: {
    readonly receipts: Pick<GitLabProtectedReviewConfigStore, "readPipeline">;
    readonly pipelines: Pick<
      GitLabProtectedReviewPipelinePort,
      "findReviewJob"
    >;
    readonly assertCurrent: () => Promise<void>;
  },
) {
  input.signal?.throwIfAborted();
  const pipelineId = await dependencies.receipts.readPipeline({
    requestId: input.requestId,
  });
  if (!pipelineId)
    return {
      status: ReviewRequestedDispatchLookupStatus.Inconclusive,
    } as const;
  await dependencies.assertCurrent();
  input.signal?.throwIfAborted();
  const jobId = await dependencies.pipelines.findReviewJob({
    projectId: input.projectId,
    pipelineId,
  });
  input.signal?.throwIfAborted();
  if (!jobId)
    return {
      status: ReviewRequestedDispatchLookupStatus.Inconclusive,
    } as const;
  // A changed lease or superseded intent cannot authorize the observed run.
  await dependencies.assertCurrent();
  input.signal?.throwIfAborted();
  const currentPipelineId = await dependencies.receipts.readPipeline({
    requestId: input.requestId,
  });
  input.signal?.throwIfAborted();
  if (currentPipelineId !== pipelineId)
    return {
      status: ReviewRequestedDispatchLookupStatus.Inconclusive,
    } as const;
  return {
    status: ReviewRequestedDispatchLookupStatus.Found,
    sourceRunId: pipelineId,
    sourceRunAttempt: jobId,
  } as const;
}
