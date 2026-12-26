import {
  ReviewRequestedDispatchRunStatus,
  reviewRequestedDispatchCleanupEvent,
  type ReviewRequestedDispatchGatewayPort,
  type ReviewRequestedIntent,
} from "@reviewrouter/features-review-executions";
import type {
  GitLabInstallationGateway,
  GitLabProtectedReviewJobGateway,
  GitLabProtectedReviewPipelinePort,
  GitLabProtectedReviewRevisionGateway,
  GitLabRuntimeImages,
} from "@reviewrouter/features-gitlab-integration";
import type { GitLabProtectedReviewConfigStore } from "./gitlab-protected-review-config-store";
import { prepareGitLabProtectedReview } from "./gitlab-protected-review-preparation";
import { resolveGitLabManagedRuntimeImage } from "./gitlab-managed-branch-scope";
import { reconcileGitLabProtectedReview } from "./gitlab-protected-review-reconciliation";

/** An authority resolver must bind the exact intent, selected workspace and
 * project to the current server-only GitLab grant. It must not return that
 * grant to a job or model. */
export interface GitLabReviewDispatchAuthority {
  open(
    intent: ReviewRequestedIntent,
    signal?: AbortSignal,
  ): Promise<{
    readonly projectId: string;
    readonly fullName: string;
    /** The immutable target from the dispatch receipt, required on recovery. */
    readonly expectedTargetBranch?: string | undefined;
    readonly managedBranch?:
      | Readonly<{ name: string; commitSha: string; runnerTag?: string }>
      | undefined;
    readonly managedBranchRuntimeImage?: string | null | undefined;
    readonly installation: Pick<
      GitLabInstallationGateway,
      "prepareProtectedReviewSetup"
    >;
    readonly revisions: Pick<
      GitLabProtectedReviewRevisionGateway,
      "read" | "readDraft"
    >;
    readonly pipelines: GitLabProtectedReviewPipelinePort;
    readonly jobs: Pick<GitLabProtectedReviewJobGateway, "inspect" | "cancel">;
    readonly assertCurrent: () => Promise<void>;
  }>;
}

/** Adapter for the existing fenced dispatcher and its recovery worker. */
export class GitLabReviewRequestedDispatchGateway implements ReviewRequestedDispatchGatewayPort {
  readonly preparationWaitMs = 30_000;
  constructor(
    private readonly authority: GitLabReviewDispatchAuthority,
    private readonly receipts: Pick<
      GitLabProtectedReviewConfigStore,
      "capture" | "recordPipeline" | "readPipeline"
    >,
    private readonly runtimeImages: GitLabRuntimeImages,
  ) {}

  /** Honor workspace draft policy using the same scoped server-side grant. */
  async canDispatchNonDraft(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal | undefined;
  }): Promise<boolean> {
    const context = await this.open(input);
    let current: Awaited<ReturnType<typeof context.revisions.readDraft>>;
    try {
      current = await context.revisions.readDraft({
        projectId: context.projectId,
        mergeRequestIid: String(input.intent.pullRequestNumber),
      });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "gitlab_review_revision_stale"
      ) {
        await context.assertCurrent();
        input.signal?.throwIfAborted();
        return false;
      }
      throw error;
    }
    await context.assertCurrent();
    input.signal?.throwIfAborted();
    return !current.draft && current.headSha === input.intent.revision.headSha;
  }

  async prepare(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal | undefined;
  }) {
    const context = await this.open(input);
    return prepareGitLabProtectedReview(
      {
        ...input,
        projectId: context.projectId,
        fullName: context.fullName,
        runtimeImage: resolveGitLabManagedRuntimeImage(
          context.managedBranchRuntimeImage,
          this.runtimeImages,
        ),
        ...(context.managedBranch
          ? { managedBranch: context.managedBranch }
          : {}),
      },
      {
        installation: context.installation,
        revisions: context.revisions,
        pipelines: context.pipelines,
        receipts: this.receipts,
        assertCurrent: context.assertCurrent,
      },
    );
  }

  async findByRequestIdentity(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal | undefined;
  }) {
    const context = await this.open(input);
    return reconcileGitLabProtectedReview(
      {
        requestId: input.intent.requestId,
        projectId: context.projectId,
        signal: input.signal,
      },
      {
        receipts: this.receipts,
        pipelines: context.pipelines,
        assertCurrent: context.assertCurrent,
      },
    );
  }

  async isFailedTerminalAttempt(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }): Promise<boolean> {
    const context = await this.open(input);
    const job = await context.jobs.inspect(
      jobIdentity(input.intent, context.projectId, input.signal),
    );
    await context.assertCurrent();
    input.signal?.throwIfAborted();
    return job.terminal && job.status === "failed";
  }

  async inspectKnownRun(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal | undefined;
  }) {
    const context = await this.open(input);
    const job = await context.jobs.inspect(
      jobIdentity(input.intent, context.projectId, input.signal),
    );
    await context.assertCurrent();
    input.signal?.throwIfAborted();
    if (!job.terminal)
      return { status: ReviewRequestedDispatchRunStatus.Pending };
    if (reviewRequestedDispatchCleanupEvent(input.intent) !== null)
      return { status: ReviewRequestedDispatchRunStatus.TerminalStaleRevision };
    if (job.status !== "failed")
      return { status: ReviewRequestedDispatchRunStatus.TerminalNotRetryable };
    return {
      status: (await revisionCurrent(input, context))
        ? ReviewRequestedDispatchRunStatus.TerminalCurrentRevision
        : ReviewRequestedDispatchRunStatus.TerminalStaleRevision,
    };
  }

  async inspectRunnerWait(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal | undefined;
  }) {
    const context = await this.open(input);
    const job = await context.jobs.inspect(
      jobIdentity(input.intent, context.projectId, input.signal),
    );
    await context.assertCurrent();
    input.signal?.throwIfAborted();
    return {
      waitingForRunner: job.status === "pending" && job.neverStarted,
      neverStarted: job.neverStarted,
      revisionCurrent: await revisionCurrent(input, context),
    };
  }

  async cancelKnownRun(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal | undefined;
  }) {
    const context = await this.open(input);
    await context.jobs.cancel({
      ...jobIdentity(input.intent, context.projectId, input.signal),
      assertCurrent: context.assertCurrent,
    });
  }

  private async open(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal | undefined;
  }) {
    input.signal?.throwIfAborted();
    const context = await this.authority.open(input.intent, input.signal);
    input.signal?.throwIfAborted();
    await context.assertCurrent();
    input.signal?.throwIfAborted();
    return context;
  }
}

function jobIdentity(
  intent: ReviewRequestedIntent,
  projectId: string,
  signal?: AbortSignal,
) {
  if (!intent.sourceRunId || !intent.sourceRunAttempt)
    throw new Error("gitlab_review_job_identity_missing");
  return {
    projectId,
    pipelineId: intent.sourceRunId,
    jobId: intent.sourceRunAttempt,
    signal,
  };
}

async function revisionCurrent(
  input: { intent: ReviewRequestedIntent; signal?: AbortSignal | undefined },
  context: Awaited<ReturnType<GitLabReviewDispatchAuthority["open"]>>,
) {
  if (!context.expectedTargetBranch)
    throw new Error("gitlab_review_target_receipt_missing");
  let current: Awaited<ReturnType<typeof context.revisions.read>>;
  try {
    current = await context.revisions.read({
      projectId: context.projectId,
      mergeRequestIid: String(input.intent.pullRequestNumber),
    });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "gitlab_review_revision_stale"
    ) {
      await context.assertCurrent();
      input.signal?.throwIfAborted();
      return false;
    }
    throw error;
  }
  await context.assertCurrent();
  input.signal?.throwIfAborted();
  return (
    current.targetBranch === context.expectedTargetBranch &&
    current.headSha === input.intent.revision.headSha &&
    current.targetSha === input.intent.revision.baseSha &&
    current.mergeBaseSha === input.intent.revision.mergeBaseSha
  );
}
