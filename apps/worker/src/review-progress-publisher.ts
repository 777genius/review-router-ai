import { createHash } from "node:crypto";
import {
  formatGithubProgressComment,
  formatGithubReviewOutcomeNotice,
  githubProgressCommentMarker,
  githubReviewOutcomeNoticeMarker,
  type ProgressSnapshot,
} from "@reviewrouter/features-review-progress";
import type { Clock } from "@reviewrouter/shared";
import {
  ReviewProgressGitHubError,
  ReviewProgressGitHubGateway,
  type ReviewProgressGitHubRequester,
  type UpsertReviewProgressCommentInput,
  type UpsertReviewProgressCommentResult,
} from "./review-progress-github-gateway";
import { isCapacityLimitedScan } from "./review-progress-github-comment-policy";
import { publicationRetryPlan } from "./review-progress-publication-retry-policy";
import { classifyGitHubFailure } from "./review-progress-github-retry-policy";
import { parseSnapshot } from "./review-progress-snapshot-policy";
import {
  PrismaReviewProgressPublicationStore,
  type ClaimedReviewProgress,
} from "./review-progress-store";

export type ReviewProgressInstallationRequesterFactory = (
  installationId: bigint,
  options?: Readonly<{ signal?: AbortSignal }>,
) => Promise<
  Readonly<{
    request: ReviewProgressGitHubRequester;
    botLogin: string;
  }>
>;

export type ReviewProgressPublicationStore = Pick<
  PrismaReviewProgressPublicationStore,
  | "claimNext"
  | "reserveInstallationMutation"
  | "complete"
  | "requeueAfterClaimLoss"
  | "retry"
  | "suppress"
  | "releaseOwnStaleNoWriteClaim"
>;

type ProgressGitHub = Readonly<{
  gateway: ReviewProgressGitHubGateway;
  target: Omit<
    UpsertReviewProgressCommentInput,
    "body" | "knownCommentId" | "marker"
  >;
}>;

export type ReviewProgressPublisherResult = Readonly<{
  claimed: number;
  published: number;
  deferred: number;
  suppressed: number;
  failed: number;
}>;

export class ReviewProgressPublisher {
  constructor(
    private readonly store: ReviewProgressPublicationStore,
    private readonly requestForInstallation: ReviewProgressInstallationRequesterFactory,
    private readonly clock: Clock,
    private readonly ownerIdHash: string,
    private readonly options: Readonly<{
      limit: number;
      claimDurationMs: number;
      minimumMutationIntervalMs: number;
      retryDelayMs: number;
      maxCommentPages: number;
      maxFailures: number;
      /** Whole maintenance pass, including all pages and publication candidates. */
      passBudgetMs?: number;
    }>,
  ) {
    assertPositive(options.limit, "review_progress_publish_limit_invalid");
    assertPositive(options.claimDurationMs, "review_progress_claim_ms_invalid");
    assertPositive(
      options.minimumMutationIntervalMs,
      "review_progress_mutation_interval_ms_invalid",
    );
    assertPositive(options.retryDelayMs, "review_progress_retry_ms_invalid");
    assertPositive(
      options.maxCommentPages,
      "review_progress_comment_pages_invalid",
    );
    assertPositive(options.maxFailures, "review_progress_max_failures_invalid");
    assertPositive(
      options.passBudgetMs ?? 30_000,
      "review_progress_pass_budget_invalid",
    );
  }

  async runMaintenance(
    input: Readonly<{ signal?: AbortSignal }> = {},
  ): Promise<ReviewProgressPublisherResult> {
    const result = {
      claimed: 0,
      published: 0,
      deferred: 0,
      suppressed: 0,
      failed: 0,
    };
    const deadline = performance.now() + (this.options.passBudgetMs ?? 30_000);
    for (let index = 0; index < this.options.limit; index += 1) {
      if (input.signal?.aborted || performance.now() >= deadline) break;
      const publication = await this.store.claimNext({
        ownerIdHash: this.ownerIdHash,
        now: this.clock.now(),
        claimDurationMs: this.options.claimDurationMs,
      });
      if (!publication) break;
      if ("deferred" in publication) {
        result.deferred += 1;
        continue;
      }
      result.claimed += 1;
      const remaining = Math.min(
        deadline - performance.now(),
        publication.claim.claimUntil.getTime() - this.clock.now().getTime(),
      );
      const controller = new AbortController();
      // Shutdown stops the next claim. An acquired claim keeps its own finite
      // lease/pass budget and settles any already issued GitHub effect.
      const expire = () =>
        controller.abort(new Error("review_progress_pass_deadline"));
      if (remaining <= 0) expire();
      const timer = setTimeout(expire, Math.max(0, remaining));
      try {
        await this.publishOne(publication, result, controller.signal);
      } finally {
        clearTimeout(timer);
      }
    }
    return result;
  }

  private async publishOne(
    publication: ClaimedReviewProgress,
    result: {
      published: number;
      deferred: number;
      suppressed: number;
      failed: number;
    },
    signal: AbortSignal,
  ): Promise<void> {
    const now = this.clock.now();
    let snapshot: ProgressSnapshot;
    let body: string;
    try {
      snapshot = parseSnapshot(publication.snapshot);
      body = formatGithubProgressComment(snapshot);
    } catch {
      await this.suppressPublication(
        publication,
        "review_progress_snapshot_invalid",
        now,
        result,
      );
      return;
    }
    const bodyHash = sha256(body);
    if (await this.deferForBusyInstallation(publication, now, result)) return;
    let published: UpsertReviewProgressCommentResult | null = null;
    let noticeMutated = false;
    try {
      const github = await this.openGateway(publication, signal);
      const progress = {
        ...github.target,
        ...(publication.commentId === null
          ? {}
          : { knownCommentId: Number(publication.commentId) }),
        marker: githubProgressCommentMarker,
        body,
      };
      if (snapshot.phase !== "terminal") {
        published = await github.gateway.upsert(progress);
      } else {
        const notice = await this.settleOutcomeNotice(github, snapshot);
        noticeMutated = notice.mutated;
        if (notice.keepProgress) {
          // No notice could be posted; the progress comment's final text
          // stays as the pull request's only account of the outcome.
          published = await github.gateway.upsert(progress);
        } else {
          const retired = await github.gateway.retire(progress);
          if (retired.outcome === "removed") {
            await this.settleRemovedComment(
              publication,
              retired.mutated || noticeMutated,
              result,
            );
            return;
          }
          published = retired.kept;
        }
      }
      await this.settlePublishedMutation(
        publication,
        published,
        bodyHash,
        result,
        noticeMutated,
      );
    } catch (error) {
      await this.handlePublishFailure(
        publication,
        noticeMutated ? mutationMayHaveLanded(error) : error,
        result,
        published,
        signal.aborted,
      );
    }
  }

  /** Keep installation-scoped GitHub effects separate from store settlement. */
  private async openGateway(
    publication: ClaimedReviewProgress,
    signal: AbortSignal,
  ): Promise<ProgressGitHub> {
    let installation: Awaited<
      ReturnType<ReviewProgressInstallationRequesterFactory>
    >;
    try {
      signal.throwIfAborted();
      installation = await this.requestForInstallation(
        publication.repository.githubInstallationId,
        { signal },
      );
      signal.throwIfAborted();
    } catch (error) {
      // The requester factory can fail before the GitHub gateway is created.
      // Retain Octokit's HTTP retry boundary instead of using the generic delay.
      // Other token failures keep main's counted generic retry, not suppression.
      const classified = classifyGitHubFailure(
        error,
        "github_request_failed",
        () => this.clock.now(),
        Math.random,
      );
      if (classified.metadata.retryable) throw classified;
      throw error;
    }
    const gateway = new ReviewProgressGitHubGateway(
      async (route, parameters) => {
        signal.throwIfAborted();
        const response = await installation.request(route, parameters);
        signal.throwIfAborted();
        return response;
      },
      {
        maxCommentPages: this.options.maxCommentPages,
        now: () => this.clock.now(),
      },
    );
    return {
      gateway,
      target: {
        owner: publication.repository.owner,
        repo: publication.repository.name,
        pullNumber: publication.scope.pullRequestNumber,
        expectedHeadSha: publication.headSha,
        expectedBotLogin: installation.botLogin,
      },
    };
  }

  /**
   * A finished review's progress comment is removed, so the pull request must
   * still show its outcome. Complete and incomplete reviews have their summary
   * and a replaced one hands over to the newer review; a failed or cancelled
   * one gets an outcome notice first. Any older notice of an earlier review is
   * removed, so the pull request never shows a stale failure.
   */
  private async settleOutcomeNotice(
    github: ProgressGitHub,
    snapshot: ProgressSnapshot,
  ): Promise<Readonly<{ keepProgress: boolean; mutated: boolean }>> {
    const noticeBody = formatGithubReviewOutcomeNotice(snapshot);
    const notice = {
      ...github.target,
      marker: githubReviewOutcomeNoticeMarker,
    };
    try {
      if (noticeBody === null) {
        const removed = await github.gateway.removeMarked(notice);
        return { keepProgress: false, mutated: removed.removed > 0 };
      }
      const posted = await github.gateway.upsert({
        ...notice,
        body: noticeBody,
      });
      return { keepProgress: false, mutated: posted.operation !== "unchanged" };
    } catch (error) {
      // A pull request with too many comments to scan, or an App that may not
      // write here: keep the progress comment's final text instead.
      if (
        isCapacityLimitedScan(error) ||
        (error instanceof ReviewProgressGitHubError &&
          error.kind === "revoked_app")
      ) {
        return { keepProgress: noticeBody !== null, mutated: false };
      }
      throw error;
    }
  }

  /** The comment is gone; record that no comment of ours remains on the PR. */
  private async settleRemovedComment(
    publication: ClaimedReviewProgress,
    mutated: boolean,
    result: { published: number; deferred: number },
  ): Promise<void> {
    const completed = await this.store.complete({
      publication,
      commentId: null,
      bodyHash: null,
      now: this.clock.now(),
      // A stale DELETE may have removed a successor's comment; repair it.
      repairOnFenceLoss: mutated,
    });
    if (!completed) {
      result.deferred += 1;
      return;
    }
    result.published += 1;
  }

  /** Preserve installation-budget deferral independently of GitHub writes. */
  private async deferForBusyInstallation(
    publication: ClaimedReviewProgress,
    now: Date,
    result: { deferred: number },
  ): Promise<boolean> {
    const reservation = await this.store.reserveInstallationMutation({
      publication,
      now,
      minimumIntervalMs: Math.max(
        1_000,
        this.options.minimumMutationIntervalMs,
      ),
    });
    if (reservation.allowed) return false;
    const retryOutcome = await this.store.retry({
      publication,
      safeCode: "review_progress_installation_budget_wait",
      retryAt: reservation.retryAt,
      now,
      maxFailures: this.options.maxFailures,
      countFailure: false,
    });
    if (retryOutcome === "stale") {
      // No GitHub write was attempted; release only this worker's old claim.
      await this.store.releaseOwnStaleNoWriteClaim(publication, now);
    }
    result.deferred += 1;
    return true;
  }

  private async settlePublishedMutation(
    publication: ClaimedReviewProgress,
    published: UpsertReviewProgressCommentResult,
    bodyHash: string,
    result: { published: number; deferred: number },
    /** The outcome notice changed GitHub in this pass. */
    otherMutation = false,
  ): Promise<void> {
    if (published.duplicateCommentIds.length > 0) {
      const retryOutcome = await this.store.retry({
        publication,
        safeCode: "review_progress_duplicate_cleanup_pending",
        retryAt: new Date(
          this.clock.now().getTime() +
            Math.max(1_000, this.options.minimumMutationIntervalMs),
        ),
        now: this.clock.now(),
        maxFailures: this.options.maxFailures,
        // The canonical body is on GitHub; only duplicate cleanup remains.
        resetFailureCount: true,
      });
      if (
        retryOutcome === "stale" &&
        (otherMutation ||
          published.operation === "updated" ||
          published.operation === "reconciled" ||
          published.operation === "duplicate_deleted")
      ) {
        // A stale PATCH may have overwritten the current body, and a stale
        // DELETE may have removed another worker's canonical comment.
        await this.store.requeueAfterClaimLoss({
          scope: publication.scope,
          now: this.clock.now(),
        });
      }
      result.deferred += 1;
      return;
    }
    const completed = await this.store.complete({
      publication,
      commentId: BigInt(published.commentId),
      bodyHash,
      now: this.clock.now(),
      repairOnFenceLoss: otherMutation || published.operation !== "unchanged",
    });
    if (!completed) {
      result.deferred += 1;
      return;
    }
    result.published += 1;
  }

  /** Count suppression only when its optimistic claim fence actually commits. */
  private async suppressPublication(
    publication: ClaimedReviewProgress,
    safeCode: string,
    now: Date,
    result: { suppressed: number; deferred: number },
  ): Promise<void> {
    const suppressed = await this.store.suppress({
      publication,
      safeCode,
      now,
    });
    if (suppressed) {
      result.suppressed += 1;
    } else {
      result.deferred += 1;
    }
  }

  private async handlePublishFailure(
    publication: ClaimedReviewProgress,
    error: unknown,
    result: { suppressed: number; failed: number; deferred: number },
    published: UpsertReviewProgressCommentResult | null,
    passExpired: boolean,
  ): Promise<void> {
    const mutationMayHaveLanded =
      (published !== null &&
        (published.operation === "updated" ||
          published.operation === "reconciled" ||
          published.operation === "created" ||
          published.operation === "duplicate_deleted")) ||
      (error instanceof ReviewProgressGitHubError &&
        error.metadata.mutationMayHaveLanded === true);
    if (
      error instanceof ReviewProgressGitHubError &&
      !error.metadata.retryable
    ) {
      if (mutationMayHaveLanded) {
        // A possibly landed DELETE must be repaired, not marked as settled.
        await this.store.requeueAfterClaimLoss({
          scope: publication.scope,
          now: this.clock.now(),
        });
        result.deferred += 1;
        return;
      }
      await this.suppressPublication(
        publication,
        `review_progress_${error.kind}`,
        this.clock.now(),
        result,
      );
      return;
    }
    const retry = publicationRetryPlan(
      error,
      () => this.clock.now(),
      this.options.retryDelayMs,
    );
    let retryOutcome: Awaited<
      ReturnType<ReviewProgressPublicationStore["retry"]>
    >;
    try {
      retryOutcome = await this.store.retry({
        publication,
        ...retry,
        // Neither uncertain writes nor our own bounded pass exhaustion may
        // permanently suppress a healthy publication waiting behind other work.
        ...(mutationMayHaveLanded || passExpired
          ? { countFailure: false as const }
          : {}),
        now: this.clock.now(),
        maxFailures: this.options.maxFailures,
      });
    } catch (retryError) {
      if (mutationMayHaveLanded) {
        // Retry bookkeeping can fail after GitHub has already changed the body.
        try {
          await this.store.requeueAfterClaimLoss({
            scope: publication.scope,
            now: this.clock.now(),
            retryAt: retry.retryAt,
          });
        } catch (repairError) {
          throw new AggregateError(
            [retryError, repairError],
            "review_progress_retry_and_repair_failed",
            { cause: repairError },
          );
        }
      }
      throw retryError;
    }
    if (retryOutcome === "stale") {
      if (mutationMayHaveLanded) {
        // A successful mutation or ambiguous PATCH may outlive its claim.
        // Keep GitHub's retry deadline, which the stale retry did not save.
        await this.store.requeueAfterClaimLoss({
          scope: publication.scope,
          now: this.clock.now(),
          retryAt: retry.retryAt,
        });
      }
      result.deferred += 1;
    } else if (retryOutcome === "suppressed") {
      result.suppressed += 1;
    } else if (
      retry.countFailure === false ||
      mutationMayHaveLanded ||
      passExpired
    ) {
      result.deferred += 1;
    } else {
      result.failed += 1;
    }
  }
}

/** Mark a failure that follows an earlier GitHub write in the same pass. */
function mutationMayHaveLanded(error: unknown): unknown {
  if (!(error instanceof ReviewProgressGitHubError)) return error;
  return new ReviewProgressGitHubError(
    error.kind,
    error.message,
    { ...error.metadata, mutationMayHaveLanded: true },
    { cause: error },
  );
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function assertPositive(value: number, code: string): void {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(code);
}
