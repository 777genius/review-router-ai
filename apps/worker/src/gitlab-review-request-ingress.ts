import {
  gitLabProjectAggregateId,
  type GitLabReviewRequestHint,
} from "@reviewrouter/features-gitlab-integration";
import {
  ReviewRequestedRegisterStatus,
  ReviewRequestedTriggerKind,
  type ReviewRequestedIntentService,
} from "@reviewrouter/features-review-executions";
import { canonicalJson } from "@reviewrouter/features-review-run-control";

type CurrentMergeRequest = Readonly<{
  state: "opened" | "closed";
  draft: boolean;
  authorIsBot: boolean;
  headSha: string;
  targetBranch: string;
  title: string | null;
}>;

/** Resolve the selected GitLab.com project and workspace authority. Scheduling
 * admission is separate so cancellation still works while reviews are paused. */
export interface GitLabReviewIngressAuthority {
  open(
    projectId: string,
    scmRepositoryIdentityId: string,
  ): Promise<{
    projectId: string;
    sourceBaseUrl: string;
    workspaceId: string;
    repositoryConnectionId: string;
    scmRepositoryIdentityId: string;
    fullName: string;
    assertCurrent(): Promise<void>;
    canRequest(): Promise<boolean>;
    readMergeRequest(iid: number): Promise<CurrentMergeRequest>;
    readRevision(iid: number): Promise<{
      targetBranch: string;
      headSha: string;
      targetSha: string;
      mergeBaseSha: string;
    }>;
  }>;
}

/** Process an already authenticated, durably delivered webhook. The event is a
 * hint: live MR facts and current project authority decide every mutation. */
export class GitLabReviewRequestIngress {
  constructor(
    private readonly dependencies: {
      authority: GitLabReviewIngressAuthority;
      intents: Pick<
        ReviewRequestedIntentService,
        "register" | "cancelPreAdmission"
      >;
      reviewDrafts(workspaceId: string): Promise<boolean>;
      digestUtf8(value: string): Promise<string>;
      now(): Date;
      readyQuietPeriodMs: number;
      draftQuietPeriodMs: number;
      retentionMs: number;
    },
  ) {
    if (
      ![
        dependencies.readyQuietPeriodMs,
        dependencies.draftQuietPeriodMs,
        dependencies.retentionMs,
      ].every((value) => Number.isSafeInteger(value) && value > 0) ||
      dependencies.retentionMs <=
        Math.max(
          dependencies.readyQuietPeriodMs,
          dependencies.draftQuietPeriodMs,
        )
    )
      throw new Error("gitlab_review_ingress_policy_invalid");
  }

  async execute(input: {
    hint: GitLabReviewRequestHint;
    deliveryIdentityHash: string;
    occurredAt: Date;
    /** Queue key of the delivery; it names the instance and project. */
    aggregateId: string;
    expectedScope: {
      workspaceId: string;
      repositoryConnectionId: string;
      scmRepositoryIdentityId: string;
    };
  }): Promise<void> {
    if (
      !/^[a-f0-9]{64}$/u.test(input.deliveryIdentityHash) ||
      !Number.isFinite(input.occurredAt.getTime())
    )
      throw new Error("gitlab_review_ingress_invalid");
    const d = this.dependencies;
    const context = await d.authority.open(
      input.hint.projectId,
      input.expectedScope.scmRepositoryIdentityId,
    );
    if (
      context.projectId !== input.hint.projectId ||
      input.aggregateId !==
        gitLabProjectAggregateId(context.sourceBaseUrl, context.projectId) ||
      context.workspaceId !== input.expectedScope.workspaceId ||
      context.repositoryConnectionId !==
        input.expectedScope.repositoryConnectionId ||
      context.scmRepositoryIdentityId !==
        input.expectedScope.scmRepositoryIdentityId
    )
      throw new Error("gitlab_review_ingress_scope_mismatch");
    const scope = {
      workspaceId: context.workspaceId,
      repositoryConnectionId: context.repositoryConnectionId,
      scmRepositoryIdentityId: context.scmRepositoryIdentityId,
      pullRequestNumber: input.hint.mergeRequestIid,
    };
    await context.assertCurrent();
    const current = await context.readMergeRequest(input.hint.mergeRequestIid);
    await context.assertCurrent();
    const draftsAllowed = await d.reviewDrafts(context.workspaceId);
    if (
      current.state === "closed" ||
      current.authorIsBot ||
      (current.draft && !draftsAllowed)
    ) {
      await context.assertCurrent();
      await d.intents.cancelPreAdmission({ ...scope, now: d.now() });
      return;
    }
    // A delayed close/draft webhook must not cancel a reopened or ready MR.
    if (
      input.hint.command === "cancel" ||
      current.headSha !== input.hint.expectedHeadSha
    )
      return;
    if (!(await context.canRequest())) return;
    const providerRevision = await context.readRevision(
      input.hint.mergeRequestIid,
    );
    const last = await context.readMergeRequest(input.hint.mergeRequestIid);
    await context.assertCurrent();
    if (
      last.state !== "opened" ||
      last.authorIsBot ||
      last.draft !== current.draft ||
      last.headSha !== current.headSha ||
      last.targetBranch !== current.targetBranch ||
      providerRevision.headSha !== current.headSha ||
      providerRevision.targetBranch !== current.targetBranch
    )
      throw new Error("gitlab_review_ingress_revision_moved");
    const baseSha = providerRevision.targetSha;
    const mergeBaseSha = providerRevision.mergeBaseSha;
    const headSha = providerRevision.headSha;
    if (
      ![baseSha, mergeBaseSha, headSha].every((sha) =>
        /^[a-f0-9]{40}$/u.test(sha),
      )
    )
      throw new Error("gitlab_review_ingress_revision_invalid");
    const revision = {
      baseSha,
      mergeBaseSha,
      headSha,
      reviewRevisionHash: await d.digestUtf8(
        canonicalJson({ ...scope, baseSha, mergeBaseSha, headSha }),
      ),
    };
    const triggerKind =
      input.hint.trigger === "synchronize"
        ? ReviewRequestedTriggerKind.PullRequestSynchronized
        : input.hint.trigger === "ready"
          ? ReviewRequestedTriggerKind.PullRequestReadyForReview
          : ReviewRequestedTriggerKind.LifecycleChanged;
    const canonicalRequestHash = await d.digestUtf8(
      canonicalJson({
        scope,
        revision,
        triggerKind,
        deliveryIdentityHash: input.deliveryIdentityHash,
      }),
    );
    await context.assertCurrent();
    if (!(await context.canRequest())) return;
    const result = await d.intents.register({
      candidate: {
        ...scope,
        requestId: `review-request-${input.deliveryIdentityHash}`,
        historyMetadata: {
          repositoryFullName: context.fullName,
          pullRequestTitle: last.title,
        },
        revision,
        triggerKind,
        deliveryIdentityHash: input.deliveryIdentityHash,
        canonicalRequestHash,
        notBefore: new Date(
          input.occurredAt.getTime() +
            (last.draft ? d.draftQuietPeriodMs : d.readyQuietPeriodMs),
        ),
        createdAt: input.occurredAt,
        retainUntil: new Date(input.occurredAt.getTime() + d.retentionMs),
      },
    });
    if (result.status === ReviewRequestedRegisterStatus.IdempotencyConflict)
      throw new Error("gitlab_review_ingress_idempotency_conflict");
  }
}
