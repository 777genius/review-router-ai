import {
  CAPACITY_LIMIT_SCAN,
  commentIssueMembership,
  commentPageScanDecision,
  confirmedReconciliation,
  hasUnclassifiedMarker,
  isCapacityLimitedScan,
  ownsMarker,
  parseCommentOrNull,
  readableCommentId,
  requireConfirmedMutationReply,
  verifiedKnownComment,
  type ReviewProgressComment,
} from "./review-progress-github-comment-policy";
import { commentPageLinks } from "./review-progress-github-link-policy";
import {
  expectedIssueCommentCollectionPaths,
  formatReviewProgressComment,
  pullRequestIdentityViolation,
  repositoryIdFromValidatedPullRequest,
  repositoryParameters,
  validateReviewProgressInput,
  type UpsertReviewProgressCommentInput,
} from "./review-progress-github-input-policy";
import {
  classifyGitHubFailure,
  reconciliationFailure,
  unconfirmedMutation,
  ReviewProgressGitHubError,
  type ReviewProgressGitHubFailureKind,
} from "./review-progress-github-retry-policy";

export type { ReviewProgressComment } from "./review-progress-github-comment-policy";
export type { UpsertReviewProgressCommentInput } from "./review-progress-github-input-policy";
export { ReviewProgressGitHubError };
export type { ReviewProgressGitHubFailureKind };
export {
  createReviewProgressMarker,
  formatReviewProgressComment,
} from "./review-progress-github-input-policy";

export type ReviewProgressGitHubRequester = (
  route: string,
  parameters?: Readonly<Record<string, unknown>>,
) => Promise<{
  readonly data: unknown;
  readonly headers?: Readonly<Record<string, string | number | undefined>>;
}>;

export type UpsertReviewProgressCommentResult = {
  readonly commentId: number;
  readonly operation:
    | "created"
    | "updated"
    | "reconciled"
    | "duplicate_deleted"
    | "unchanged";
  readonly duplicateCommentIds: readonly number[];
};

/**
 * Settles a finished review's progress comment. The comment is removed so only
 * the review results stay on the pull request. When GitHub refuses the DELETE,
 * the comment keeps the short final text written just before it.
 */
export type RetireReviewProgressCommentResult =
  | {
      readonly outcome: "removed";
      /** Null when no progress comment of ours was on the pull request. */
      readonly deletedCommentId: number | null;
      /** Whether this pass changed GitHub (final text and/or DELETE). */
      readonly mutated: boolean;
    }
  | {
      /** The DELETE was refused; the final text stays in place. */
      readonly outcome: "kept_final";
      readonly kept: UpsertReviewProgressCommentResult;
    }
  | {
      /** Marked duplicates remain; removal continues on the next pass. */
      readonly outcome: "cleanup_pending";
      readonly kept: UpsertReviewProgressCommentResult;
    };

export class ReviewProgressGitHubGateway {
  private readonly maxCommentPages: number;
  private readonly now: () => Date;
  private readonly random: () => number;

  constructor(
    private readonly request: ReviewProgressGitHubRequester,
    options: {
      readonly maxCommentPages?: number;
      readonly now?: () => Date;
      readonly random?: () => number;
    } = {},
  ) {
    this.maxCommentPages = options.maxCommentPages ?? 5;
    if (!Number.isInteger(this.maxCommentPages) || this.maxCommentPages < 1) {
      throw new Error("review_progress_comment_page_limit_invalid");
    }
    this.now = options.now ?? (() => new Date());
    this.random = options.random ?? Math.random;
  }

  async upsert(
    input: UpsertReviewProgressCommentInput,
  ): Promise<UpsertReviewProgressCommentResult> {
    const result = await this.upsertExisting(input, true);
    // createIfMissing guarantees a comment.
    return result!;
  }

  /**
   * Writes the final body into our existing comment, then deletes it. Never
   * creates a comment: a repeated pass after a landed DELETE finds nothing and
   * settles, so redelivery or repair cannot bring the comment back. Only a
   * comment authored by this App's bot and carrying the marker is touched.
   */
  async retire(
    input: UpsertReviewProgressCommentInput,
  ): Promise<RetireReviewProgressCommentResult> {
    const kept = await this.upsertExisting(input, false);
    if (!kept) {
      return { outcome: "removed", deletedCommentId: null, mutated: false };
    }
    if (kept.duplicateCommentIds.length > 0) {
      return { outcome: "cleanup_pending", kept };
    }
    try {
      return await this.deleteFinalComment(input, kept);
    } catch (error) {
      if (kept.operation === "unchanged") throw error;
      // The final body was written in this pass; a later failure must not
      // hide that write from claim-loss repair.
      const classified = this.classify(error, "github_unavailable");
      throw new ReviewProgressGitHubError(
        classified.kind,
        classified.message,
        { ...classified.metadata, mutationMayHaveLanded: true },
        { cause: classified },
      );
    }
  }

  /**
   * Deletes every comment of this bot carrying the marker, for example an
   * earlier review's outcome notice. Needs a complete scan; a by-ID re-read
   * before each DELETE skips a comment that changed since the scan.
   */
  async removeMarked(
    input: Omit<UpsertReviewProgressCommentInput, "body" | "knownCommentId">,
  ): Promise<Readonly<{ removed: number; refused: boolean }>> {
    const target = { ...input, body: "" };
    validateReviewProgressInput(target);
    const repositoryId = await this.assertCurrentPullRequest(target);
    const existing = await this.findMarkedComments(target, repositoryId);
    let removed = 0;
    for (const comment of existing) {
      const [current] = await this.includeVerifiedKnownComment(
        { ...target, knownCommentId: comment.id },
        [],
      );
      if (!current) continue;
      if (current.body !== comment.body) {
        throw failure(
          "pagination_inconclusive",
          "github_marked_comment_changed_before_delete",
          true,
        );
      }
      await this.assertRepositoryId(target, repositoryId);
      try {
        await this.request(
          "DELETE /repos/{owner}/{repo}/issues/comments/{comment_id}",
          repositoryParameters(target, { comment_id: comment.id }),
        );
      } catch (error) {
        const classified = this.classify(error, "ambiguous_mutation");
        const status = classified.metadata.status;
        if (status === 404 || status === 410) continue;
        if (classified.kind === "revoked_app") {
          return { removed, refused: true };
        }
        throw unconfirmedMutation(classified);
      }
      removed += 1;
    }
    return { removed, refused: false };
  }

  private async deleteFinalComment(
    input: UpsertReviewProgressCommentInput,
    kept: UpsertReviewProgressCommentResult,
  ): Promise<RetireReviewProgressCommentResult> {
    const commentId = kept.commentId;
    const desiredBody = formatReviewProgressComment(input.body, input.marker);
    const mutatedBefore = kept.operation !== "unchanged";
    // Re-read by ID: delete only our own comment still showing the final text.
    const [current] = await this.includeVerifiedKnownComment(
      { ...input, knownCommentId: commentId },
      [],
    );
    if (!current) {
      return {
        outcome: "removed",
        deletedCommentId: null,
        mutated: mutatedBefore,
      };
    }
    if (current.body !== desiredBody) {
      throw failure(
        "pagination_inconclusive",
        "github_final_comment_changed_before_delete",
        true,
      );
    }
    await this.assertCurrentPullRequest(input);
    try {
      await this.request(
        "DELETE /repos/{owner}/{repo}/issues/comments/{comment_id}",
        repositoryParameters(input, { comment_id: commentId }),
      );
    } catch (error) {
      const classified = this.classify(error, "ambiguous_mutation");
      const status = classified.metadata.status;
      if (status === 404 || status === 410) {
        // Already gone, for example removed by an earlier landed DELETE.
        return {
          outcome: "removed",
          deletedCommentId: commentId,
          mutated: true,
        };
      }
      if (classified.kind === "revoked_app") {
        // An unthrottled 403: the App may not delete here. The final text
        // written above stays, so no stuck progress bar is left behind.
        return { outcome: "kept_final", kept };
      }
      // Throttling and 5xx retry; other definite 4xx retry and count as on
      // PATCH. Either way the final text is already in place.
      throw unconfirmedMutation(classified);
    }
    return { outcome: "removed", deletedCommentId: commentId, mutated: true };
  }

  private async upsertExisting(
    input: UpsertReviewProgressCommentInput,
    createIfMissing: boolean,
  ): Promise<UpsertReviewProgressCommentResult | null> {
    validateReviewProgressInput(input);
    const repositoryId = await this.assertCurrentPullRequest(input);
    // Only comments listed under this PR can be canonical.
    let existing: ReviewProgressComment[];
    try {
      existing = await this.findMarkedComments(input, repositoryId);
    } catch (error) {
      existing = await this.knownCommentAfterInconclusiveScan(input, error);
    }
    existing = await this.includeVerifiedKnownComment(input, existing);
    const canonical =
      existing.find(({ id }) => id === input.knownCommentId) ?? existing[0];
    const duplicates = existing.filter(({ id }) => id !== canonical?.id);
    const desiredBody = formatReviewProgressComment(input.body, input.marker);

    if (canonical) {
      return this.updateExistingComment(
        input,
        canonical,
        duplicates,
        desiredBody,
        repositoryId,
      );
    }
    if (!createIfMissing) return null;
    return this.createComment(input, desiredBody, repositoryId);
  }

  /**
   * Busy PRs can exceed the bounded scan. A verified known comment may still be
   * updated in place, but nothing is created or deleted without a complete scan.
   */
  private async knownCommentAfterInconclusiveScan(
    input: UpsertReviewProgressCommentInput,
    scanError: unknown,
  ): Promise<ReviewProgressComment[]> {
    if (
      input.knownCommentId === undefined ||
      !isCapacityLimitedScan(scanError)
    ) {
      throw scanError;
    }
    const known = await this.includeVerifiedKnownComment(input, []);
    if (known.length === 0) throw scanError;
    return known;
  }

  /** Conclusive offset scans can still miss a known comment during deletions. */
  private async includeVerifiedKnownComment(
    input: UpsertReviewProgressCommentInput,
    scanned: ReviewProgressComment[],
  ): Promise<ReviewProgressComment[]> {
    const knownId = input.knownCommentId;
    if (knownId === undefined || scanned.some(({ id }) => id === knownId)) {
      return scanned;
    }

    let response: Awaited<ReturnType<ReviewProgressGitHubRequester>>;
    try {
      response = await this.request(
        "GET /repos/{owner}/{repo}/issues/comments/{comment_id}",
        repositoryParameters(input, { comment_id: knownId }),
      );
    } catch (error) {
      const classified = this.classify(error, "github_unavailable");
      if (classified.metadata.status === 404) {
        // The completed PR scan remains authoritative after a known ID is deleted.
        return scanned;
      }
      throw classified;
    }

    const known = verifiedKnownComment(response.data, input, knownId);
    if (!known) return scanned;
    return [...scanned, known].sort((left, right) => left.id - right.id);
  }

  private async updateExistingComment(
    input: UpsertReviewProgressCommentInput,
    canonical: ReviewProgressComment,
    duplicates: readonly ReviewProgressComment[],
    desiredBody: string,
    scannedRepositoryId?: number,
  ): Promise<UpsertReviewProgressCommentResult> {
    if (canonical.body !== desiredBody) {
      return this.patchChangedComment(
        input,
        canonical,
        duplicates,
        desiredBody,
        scannedRepositoryId,
      );
    }

    return this.settleUnchangedComment(
      input,
      canonical.id,
      duplicates,
      desiredBody,
      scannedRepositoryId,
    );
  }

  /** Reconcile ambiguous PATCH failures without deleting duplicate comments. */
  private async patchChangedComment(
    input: UpsertReviewProgressCommentInput,
    canonical: ReviewProgressComment,
    duplicates: readonly ReviewProgressComment[],
    desiredBody: string,
    scannedRepositoryId?: number,
  ): Promise<UpsertReviewProgressCommentResult> {
    const canonicalId = canonical.id;
    const [current] = await this.includeVerifiedKnownComment(
      { ...input, knownCommentId: canonicalId },
      [],
    );
    if (current?.body !== canonical.body) {
      throw failure(
        "pagination_inconclusive",
        "github_canonical_comment_changed_before_patch",
        true,
      );
    }
    const currentRepositoryId = await this.assertRepositoryId(
      input,
      scannedRepositoryId,
    );
    try {
      const response = await this.request(
        "PATCH /repos/{owner}/{repo}/issues/comments/{comment_id}",
        repositoryParameters(input, {
          comment_id: canonicalId,
          body: desiredBody,
        }),
      );
      requireConfirmedMutationReply(
        response.data,
        input,
        desiredBody,
        canonicalId,
      );
    } catch (error) {
      const reconciled = await this.reconcileMutation(
        input,
        desiredBody,
        error,
        canonicalId,
        currentRepositoryId,
      );
      return {
        commentId: canonicalId,
        operation: "reconciled",
        duplicateCommentIds: reconciled
          .filter(({ id }) => id !== canonicalId)
          .map(({ id }) => id),
      };
    }
    return {
      commentId: canonicalId,
      operation: "updated",
      duplicateCommentIds: duplicates.map(({ id }) => id),
    };
  }

  private async settleUnchangedComment(
    input: UpsertReviewProgressCommentInput,
    canonicalId: number,
    duplicates: readonly ReviewProgressComment[],
    desiredBody: string,
    scannedRepositoryId?: number,
  ): Promise<UpsertReviewProgressCommentResult> {
    const duplicate = duplicates[0];
    await this.assertRepositoryId(input, scannedRepositoryId);
    // Read-only throttling must not consume the publication failure budget
    // while duplicate cleanup is deferred.
    const verifyForCleanup = async (commentId: number) => {
      try {
        return await this.includeVerifiedKnownComment(
          { ...input, knownCommentId: commentId },
          [],
        );
      } catch (error) {
        const classified = this.classify(error, "github_unavailable");
        if (classified.kind === "rate_limited") {
          throw new ReviewProgressGitHubError(
            "rate_limited",
            "github_duplicate_cleanup_rate_limited",
            classified.metadata,
            { cause: classified },
          );
        }
        throw classified;
      }
    };
    // The scanned canonical may have been deleted or repurposed before settling.
    const verified = await verifyForCleanup(canonicalId);
    if (verified[0]?.body !== desiredBody) {
      throw failure(
        "pagination_inconclusive",
        "github_canonical_comment_changed_before_delete",
        true,
      );
    }
    if (!duplicate) {
      // A new PR head or repository may have appeared during the by-ID read.
      await this.assertRepositoryId(input, scannedRepositoryId);
      return {
        commentId: canonicalId,
        operation: "unchanged",
        duplicateCommentIds: [],
      };
    }
    // Do not delete a once-marked comment repurposed since the offset scan.
    const duplicateNow = await verifyForCleanup(duplicate.id);
    if (duplicateNow[0]?.body !== duplicate.body) {
      throw failure(
        "pagination_inconclusive",
        "github_duplicate_comment_changed_before_delete",
        true,
      );
    }
    // The PR or repository can change during either known-comment read.
    await this.assertRepositoryId(input, scannedRepositoryId);
    try {
      await this.request(
        "DELETE /repos/{owner}/{repo}/issues/comments/{comment_id}",
        repositoryParameters(input, { comment_id: duplicate.id }),
      );
    } catch (error) {
      const classified = this.classify(error, "ambiguous_mutation");
      if (classified.kind === "revoked_app") throw classified;
      const mutationFailure = unconfirmedMutation(classified);
      if (mutationFailure.kind === "rate_limited") {
        // Cleanup must wait for the installation cooldown, not consume retries.
        throw new ReviewProgressGitHubError(
          mutationFailure.kind,
          "github_duplicate_cleanup_rate_limited",
          mutationFailure.metadata,
          { cause: mutationFailure },
        );
      }
      throw mutationFailure;
    }
    try {
      // DELETE can succeed as another worker removes or changes the canonical.
      const canonicalAfterDelete = await this.includeVerifiedKnownComment(
        { ...input, knownCommentId: canonicalId },
        [],
      );
      if (canonicalAfterDelete[0]?.body !== desiredBody) {
        throw failure(
          "pagination_inconclusive",
          "github_canonical_comment_changed_after_delete",
          true,
        );
      }
      await this.assertRepositoryId(input, scannedRepositoryId);
    } catch (error) {
      const classified = this.classify(error, "github_unavailable");
      // A rejected verification GET does not undo the confirmed DELETE.
      throw new ReviewProgressGitHubError(
        classified.kind,
        classified.message,
        { ...classified.metadata, mutationMayHaveLanded: true },
        { cause: classified },
      );
    }
    return {
      commentId: canonicalId,
      operation: "duplicate_deleted",
      duplicateCommentIds: duplicates.slice(1).map(({ id }) => id),
    };
  }

  private async createComment(
    input: UpsertReviewProgressCommentInput,
    desiredBody: string,
    scannedRepositoryId?: number,
  ): Promise<UpsertReviewProgressCommentResult> {
    const currentRepositoryId = await this.assertCurrentPullRequest(input);
    if (
      scannedRepositoryId !== undefined &&
      currentRepositoryId !== scannedRepositoryId
    ) {
      throw failure(
        "repository_mismatch",
        "github_pull_request_repository_identity_changed",
        false,
      );
    }
    try {
      const response = await this.request(
        "POST /repos/{owner}/{repo}/issues/{issue_number}/comments",
        repositoryParameters(input, {
          issue_number: input.pullNumber,
          body: desiredBody,
        }),
      );
      const created = requireConfirmedMutationReply(
        response.data,
        input,
        desiredBody,
      );
      return {
        commentId: created.id,
        operation: "created",
        duplicateCommentIds: [],
      };
    } catch (error) {
      const reconciled = await this.reconcileMutation(
        input,
        desiredBody,
        error,
        undefined,
        currentRepositoryId,
      );
      return {
        commentId: reconciled[0]!.id,
        operation: "reconciled",
        duplicateCommentIds: reconciled.slice(1).map(({ id }) => id),
      };
    }
  }

  private async assertRepositoryId(
    input: UpsertReviewProgressCommentInput,
    expectedRepositoryId?: number,
  ): Promise<number | undefined> {
    const currentRepositoryId = await this.assertCurrentPullRequest(input);
    if (
      expectedRepositoryId !== undefined &&
      currentRepositoryId !== expectedRepositoryId
    ) {
      throw failure(
        "repository_mismatch",
        "github_pull_request_repository_identity_changed",
        false,
      );
    }
    return currentRepositoryId;
  }

  private async assertCurrentPullRequest(
    input: UpsertReviewProgressCommentInput,
  ): Promise<number | undefined> {
    let response: Awaited<ReturnType<ReviewProgressGitHubRequester>>;
    try {
      response = await this.request(
        "GET /repos/{owner}/{repo}/pulls/{pull_number}",
        repositoryParameters(input, { pull_number: input.pullNumber }),
      );
    } catch (error) {
      throw this.classify(error, "github_unavailable");
    }
    const violation = pullRequestIdentityViolation(response.data, input);
    if (violation) throw failure(violation.kind, violation.message, false);
    return repositoryIdFromValidatedPullRequest(response.data);
  }

  private async findMarkedComments(
    input: UpsertReviewProgressCommentInput,
    verifiedRepositoryId?: number,
  ): Promise<ReviewProgressComment[]> {
    const matches: ReviewProgressComment[] = [];
    const observedPages: string[] = [];
    const observedIds = new Set<number>();
    let advertisedLastPage: number | undefined;
    for (let page = 1; page <= this.maxCommentPages; page += 1) {
      const { comments, hasNextPage, lastPage } = await this.fetchCommentPage(
        input,
        page,
        verifiedRepositoryId,
      );
      observedPages.push(JSON.stringify([comments, hasNextPage, lastPage]));
      for (const value of comments) {
        const id = readableCommentId(value);
        if (id !== null) {
          if (observedIds.has(id)) {
            throw failure(
              "pagination_inconclusive",
              "github_issue_comments_offset_changed",
              true,
            );
          }
          observedIds.add(id);
        }
        const comment = parseCommentOrNull(value);
        if (comment && ownsMarker(comment, input)) {
          matches.push(await this.verifyScannedComment(input, value, comment));
        }
        if (
          !comment &&
          hasUnclassifiedMarker(value, input.marker, input.expectedBotLogin)
        ) {
          throw failure(
            "pagination_inconclusive",
            "github_issue_comments_marked_row_unclassified",
            true,
          );
        }
      }
      if (lastPage !== undefined) {
        if (advertisedLastPage !== undefined && lastPage < advertisedLastPage) {
          throw failure(
            "pagination_inconclusive",
            "github_issue_comments_last_page_conflict",
            true,
          );
        }
        advertisedLastPage = lastPage;
      }
      const effectiveNextPage =
        hasNextPage === "invalid"
          ? "invalid"
          : advertisedLastPage !== undefined && page < advertisedLastPage
            ? true
            : hasNextPage;
      const decision = commentPageScanDecision(
        effectiveNextPage,
        comments.length,
        page,
        this.maxCommentPages,
      );
      if (decision === "complete") break;
      if (decision === "inconclusive") {
        // Only a trusted bounded-scan overflow permits known-ID recovery.
        // Invalid links and offset drift cannot certify duplicate cleanup.
        const capacityLimited =
          page === this.maxCommentPages &&
          effectiveNextPage !== "invalid" &&
          (comments.length === 100 || effectiveNextPage === true);
        if (capacityLimited) {
          // Recheck every observed page before permitting known-ID recovery.
          await this.recheckObservedCommentPages(
            input,
            observedPages,
            verifiedRepositoryId,
            true,
          );
        }
        throw failure(
          "pagination_inconclusive",
          capacityLimited
            ? CAPACITY_LIMIT_SCAN
            : "github_issue_comments_pagination_inconclusive",
          true,
        );
      }
    }
    // An earlier-page recheck cannot certify the terminal page stayed stable.
    // Recheck it after multipage scans and before creating a new comment.
    await this.recheckObservedCommentPages(
      input,
      observedPages,
      verifiedRepositoryId,
      matches.length === 0 || observedPages.length > 1,
    );
    return matches.sort((left, right) => left.id - right.id);
  }

  private async verifyScannedComment(
    input: UpsertReviewProgressCommentInput,
    value: unknown,
    comment: ReviewProgressComment,
  ): Promise<ReviewProgressComment> {
    const membership = commentIssueMembership(value, input);
    if (membership === true) return comment;
    if (membership === undefined) {
      const [verified] = await this.includeVerifiedKnownComment(
        { ...input, knownCommentId: comment.id },
        [],
      );
      if (verified) {
        if (verified.body === comment.body) return verified;
        throw failure(
          "pagination_inconclusive",
          "github_issue_comments_offset_changed",
          true,
        );
      }
    }
    // Do not interpret a foreign or unverified marked row as absence.
    throw failure(
      "pagination_inconclusive",
      "github_issue_comments_marked_row_issue_unverified",
      true,
    );
  }

  /** Recheck earlier offset pages before authorizing any mutation. */
  private async recheckObservedCommentPages(
    input: UpsertReviewProgressCommentInput,
    observedPages: readonly string[],
    verifiedRepositoryId?: number,
    includeTerminalPage = false,
  ): Promise<void> {
    // GitHub offset pages are not snapshots. Recheck preceding pages for
    // shifts, including the terminal page for complete multipage scans.
    const finalPage = includeTerminalPage
      ? observedPages.length
      : observedPages.length - 1;
    for (let page = 1; page <= finalPage; page += 1) {
      const current = await this.fetchCommentPage(
        input,
        page,
        verifiedRepositoryId,
      );
      if (
        JSON.stringify([
          current.comments,
          current.hasNextPage,
          current.lastPage,
        ]) !== observedPages[page - 1]
      ) {
        throw failure(
          "pagination_inconclusive",
          "github_issue_comments_offset_changed",
          true,
        );
      }
    }
  }

  private async fetchCommentPage(
    input: UpsertReviewProgressCommentInput,
    page: number,
    verifiedRepositoryId?: number,
  ): Promise<{
    comments: unknown[];
    hasNextPage: boolean | "invalid" | undefined;
    lastPage?: number;
  }> {
    let response: Awaited<ReturnType<ReviewProgressGitHubRequester>>;
    try {
      response = await this.request(
        "GET /repos/{owner}/{repo}/issues/{issue_number}/comments",
        repositoryParameters(input, {
          issue_number: input.pullNumber,
          per_page: 100,
          page,
        }),
      );
    } catch (error) {
      throw this.classify(error, "github_unavailable");
    }
    if (!Array.isArray(response.data)) {
      throw failure("invalid_response", "github_issue_comments_invalid", false);
    }
    if (response.data.length > 100) {
      throw failure(
        "pagination_inconclusive",
        "github_issue_comments_pagination_inconclusive",
        true,
      );
    }
    const expectedCollectionPaths = expectedIssueCommentCollectionPaths(
      input,
      verifiedRepositoryId,
    );
    return {
      comments: response.data,
      ...commentPageLinks(response.headers, page, expectedCollectionPaths),
    };
  }

  private async reconcileMutation(
    input: UpsertReviewProgressCommentInput,
    desiredBody: string,
    mutationError: unknown,
    expectedCommentId?: number,
    originalRepositoryId?: number,
  ): Promise<ReviewProgressComment[]> {
    const classified = this.classify(mutationError, "ambiguous_mutation");
    // A definitive unthrottled 403 did not mutate the comment. An unrelated
    // read failure must not promote this into an ambiguous landed write.
    if (classified.kind === "revoked_app") throw classified;
    let observed: ReviewProgressComment[];
    let scannedRepositoryId: number | undefined;
    try {
      // A write may land just as the PR head changes. Do not reconcile it
      // against a stale publication identity, even after an earlier fence.
      scannedRepositoryId = await this.assertRepositoryId(
        input,
        originalRepositoryId,
      );
      observed = await this.findMarkedComments(input, scannedRepositoryId);
      // The head or repository can change while reading the comment pages.
      scannedRepositoryId = await this.assertRepositoryId(
        input,
        scannedRepositoryId,
      );
    } catch (observationError) {
      if (
        expectedCommentId !== undefined &&
        isCapacityLimitedScan(observationError)
      ) {
        return this.reconcileKnownCommentPatch(
          input,
          desiredBody,
          mutationError,
          expectedCommentId,
          classified,
          scannedRepositoryId,
        );
      }
      throw reconciliationFailure(
        mutationError,
        observationError,
        this.now,
        this.random,
      );
    }
    const confirmed = confirmedReconciliation(
      observed,
      desiredBody,
      expectedCommentId,
    );
    if (!confirmed) throw unconfirmedMutation(classified);
    try {
      const canonicalId = expectedCommentId ?? confirmed[0]!.id;
      const current = await this.includeVerifiedKnownComment(
        { ...input, knownCommentId: canonicalId },
        [],
      );
      await this.assertRepositoryId(input, scannedRepositoryId);
      if (current[0]?.body === desiredBody) return confirmed;
    } catch (observationError) {
      throw reconciliationFailure(
        mutationError,
        observationError,
        this.now,
        this.random,
      );
    }
    throw unconfirmedMutation(classified);
  }

  /**
   * A busy PR cannot be rescanned completely, so confirm a failed PATCH through
   * its known comment and keep main's short ambiguous retry when unconfirmed.
   */
  private async reconcileKnownCommentPatch(
    input: UpsertReviewProgressCommentInput,
    desiredBody: string,
    mutationError: unknown,
    commentId: number,
    classified: ReviewProgressGitHubError,
    scannedRepositoryId?: number,
  ): Promise<ReviewProgressComment[]> {
    let known: ReviewProgressComment[];
    try {
      known = await this.includeVerifiedKnownComment(
        { ...input, knownCommentId: commentId },
        [],
      );
      // Confirm both the head and the numeric repository identity after lookup.
      const currentRepositoryId = await this.assertCurrentPullRequest(input);
      if (
        scannedRepositoryId !== undefined &&
        currentRepositoryId !== scannedRepositoryId
      ) {
        throw failure(
          "repository_mismatch",
          "github_pull_request_repository_identity_changed",
          false,
        );
      }
    } catch (lookupError) {
      throw reconciliationFailure(
        mutationError,
        lookupError,
        this.now,
        this.random,
      );
    }
    if (known.some(({ body }) => body === desiredBody)) return known;
    throw unconfirmedMutation(classified);
  }

  private classify(
    error: unknown,
    fallbackKind: ReviewProgressGitHubFailureKind = "github_request_failed",
  ): ReviewProgressGitHubError {
    return classifyGitHubFailure(error, fallbackKind, this.now, this.random);
  }
}

/**
 * A definite 4xx response proves GitHub rejected the write, so it is retried
 * and counted like on main. Anything else may have landed.
 */
function failure(
  kind: ReviewProgressGitHubFailureKind,
  message: string,
  retryable: boolean,
): ReviewProgressGitHubError {
  return new ReviewProgressGitHubError(kind, message, { retryable });
}
