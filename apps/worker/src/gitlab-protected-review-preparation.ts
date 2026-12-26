import type {
  GitLabInstallationGateway,
  GitLabProtectedReviewPipelinePort,
  GitLabProtectedReviewRevisionGateway,
} from "@reviewrouter/features-gitlab-integration";
import type { ReviewRequestedIntent } from "@reviewrouter/features-review-executions";
import {
  ReviewRequestedDispatchSubmissionStatus,
  ReviewRequestedStaleRevisionError,
} from "@reviewrouter/features-review-executions";
import type { GitLabProtectedReviewConfigStore } from "./gitlab-protected-review-config-store";

/** Prepare under the existing dispatch claim. The caller owns the OAuth lease
 * throughout preparation and submission and must durably begin submission
 * before calling submit. An uncertain submission must never be replayed. */
export async function prepareGitLabProtectedReview(
  input: {
    readonly intent: ReviewRequestedIntent;
    readonly projectId: string;
    readonly fullName: string;
    readonly runtimeImage: string;
    readonly managedBranch?:
      | Readonly<{ name: string; commitSha: string; runnerTag?: string }>
      | undefined;
    readonly signal?: AbortSignal | undefined;
  },
  dependencies: {
    readonly installation: Pick<
      GitLabInstallationGateway,
      "prepareProtectedReviewSetup"
    >;
    readonly revisions: Pick<GitLabProtectedReviewRevisionGateway, "read">;
    readonly receipts: Pick<
      GitLabProtectedReviewConfigStore,
      "capture" | "recordPipeline"
    >;
    readonly pipelines: GitLabProtectedReviewPipelinePort;
    readonly assertCurrent: () => Promise<void>;
  },
) {
  const { intent } = input;
  const claim = intent.claim;
  if (!claim || intent.submissionStartedAt !== null)
    throw new Error("gitlab_review_dispatch_claim_required");
  const project = {
    projectId: input.projectId,
    fullName: input.fullName,
    runtimeImage: input.runtimeImage,
    ...(input.managedBranch ? { managedBranch: input.managedBranch } : {}),
  };
  const mr = {
    projectId: input.projectId,
    mergeRequestIid: String(intent.pullRequestNumber),
  };
  const assertLive = async (signal?: AbortSignal) => {
    input.signal?.throwIfAborted();
    signal?.throwIfAborted();
    await dependencies.assertCurrent();
    input.signal?.throwIfAborted();
    signal?.throwIfAborted();
  };
  const inspect = async (signal?: AbortSignal) => {
    await assertLive(signal);
    let revision: Awaited<ReturnType<typeof dependencies.revisions.read>>;
    try {
      revision = await dependencies.revisions.read(mr);
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "gitlab_review_revision_stale"
      )
        throw new ReviewRequestedStaleRevisionError();
      throw error;
    }
    await assertLive(signal);
    if (
      revision.headSha !== intent.revision.headSha ||
      revision.targetSha !== intent.revision.baseSha ||
      revision.mergeBaseSha !== intent.revision.mergeBaseSha
    )
      throw new ReviewRequestedStaleRevisionError();
    const setup =
      await dependencies.installation.prepareProtectedReviewSetup(project);
    await assertLive(signal);
    if (setup.changed) throw new Error("gitlab_review_setup_not_merged");
    return { revision, setup };
  };
  const initial = await inspect();
  await dependencies.receipts.capture({
    requestId: intent.requestId,
    expectedVersion: intent.version,
    claimId: claim.claimId,
    ownerIdHash: claim.ownerIdHash,
    fencingToken: claim.fencingToken,
    projectId: input.projectId,
    ...initial.revision,
    protectedBranch: initial.setup.protectedBranch,
    configSha: initial.setup.configSha,
    configRefUri: initial.setup.configRefUri,
    runtimeImage: input.runtimeImage,
  });
  await assertLive();
  let submitted = false;
  return Object.freeze({
    async submit(signal?: AbortSignal) {
      if (submitted)
        throw new Error("gitlab_review_dispatch_already_attempted");
      submitted = true;
      const current = await inspect(signal);
      if (
        current.revision.targetBranch !== initial.revision.targetBranch ||
        current.setup.protectedBranch !== initial.setup.protectedBranch ||
        current.setup.configSha !== initial.setup.configSha ||
        current.setup.configRefUri !== initial.setup.configRefUri
      )
        throw new Error("gitlab_review_dispatch_changed");
      await assertLive(signal);
      const result = await dependencies.pipelines.start({
        ...mr,
        ...initial.revision,
        protectedBranch: initial.setup.protectedBranch,
        requestId: intent.requestId,
      });
      // Even a successful POST with a different SHA is an uncertain external
      // effect. Do not expose it as a safe retry or accept it as this receipt.
      if (
        result.projectId !== input.projectId ||
        result.ref !== initial.setup.protectedBranch ||
        result.sha !== initial.setup.configSha
      )
        throw new Error("gitlab_review_pipeline_outcome_unknown");
      await dependencies.receipts.recordPipeline({
        requestId: intent.requestId,
        claimId: claim.claimId,
        ownerIdHash: claim.ownerIdHash,
        fencingToken: claim.fencingToken,
        pipelineId: result.pipelineId,
      });
      // The job can be created asynchronously. The pipeline receipt makes a
      // missing or failed lookup recoverable without another POST.
      const jobId = await dependencies.pipelines.findReviewJob({
        projectId: input.projectId,
        pipelineId: result.pipelineId,
      });
      if (!jobId) throw new Error("gitlab_review_dispatch_pending");
      return {
        status: ReviewRequestedDispatchSubmissionStatus.Accepted as const,
        sourceRunId: result.pipelineId,
        sourceRunAttempt: jobId,
      };
    },
  });
}
