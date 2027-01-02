import { scmProviderCapability } from "@reviewrouter/shared/scm";
import type { MergeRiskChangeFacts } from "@reviewrouter/shared";
import type {
  ReviewPublicationSkippedInlineFinding,
  ReviewPublisherPort,
} from "../../application/ports/review-publisher-port";
import {
  renderReviewSummaryMarkdown,
  reviewSummaryMarker,
} from "../../domain/review-publication-markdown";
import {
  reviewFindingInlineSkipReason,
  type ReviewPublicationPlan,
} from "../../domain/review-publication";

import type { ReviewSummaryState } from "../../domain/review-publication-summary";

type FetchLike = typeof fetch;

export type GitHubSummaryReviewPublisherOptions = {
  readonly token: string;
  readonly bannerBaseUrl?: string | undefined;
  readonly reviewState?: ReviewSummaryState | undefined;
  readonly apiBaseUrl?: string | undefined;
  readonly fetchImpl?: FetchLike | undefined;
  readonly tokenRefresh?: GitHubCommentTokenRefresh | undefined;
  /** Diff facts the caller already has; when set, no file list is read. */
  readonly changeFacts?: MergeRiskChangeFacts | undefined;
  /** Receives a stable code when optional score facts are unavailable. */
  readonly onWarning?: ((code: string) => void) | undefined;
};

type GitHubPullRequestRevision = {
  readonly headSha: string;
  readonly baseSha: string;
};

type GitHubPullRequestFile = {
  readonly filename?: unknown;
  readonly previous_filename?: unknown;
  readonly additions?: unknown;
  readonly deletions?: unknown;
};

// Beyond 1000 files the change is large anyway; mark it partial instead of
// spending up to 30 requests on GitHub's 3000-file listing limit.
const maxPullRequestFilePages = 10;

type GitHubIssueComment = {
  readonly id: number;
  readonly body?: string | null | undefined;
};

export type GitHubCommentTokenRefresh = {
  refreshToken(): Promise<string>;
};

const defaultGitHubApiBaseUrl = "https://api.github.com";

export class GitHubSummaryReviewPublisher implements ReviewPublisherPort {
  private token: string;
  private readonly bannerBaseUrl: string | undefined;
  private readonly reviewState: ReviewSummaryState | undefined;
  private readonly apiBaseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly tokenRefresh: GitHubCommentTokenRefresh | null;
  private tokenRefreshAttempted = false;
  private readonly changeFacts: MergeRiskChangeFacts | undefined;
  private readonly onWarning: ((code: string) => void) | undefined;
  /** Cache live facts by the pair of revisions captured around pagination. */
  private readonly changeFactsByRevision = new Map<
    string,
    MergeRiskChangeFacts
  >();

  constructor(options: GitHubSummaryReviewPublisherOptions) {
    const token = options.token.trim();
    if (!token) {
      throw new Error("github_review_publisher_token_required");
    }
    this.token = token;
    this.bannerBaseUrl = options.bannerBaseUrl;
    this.reviewState = options.reviewState;
    this.apiBaseUrl = (options.apiBaseUrl ?? defaultGitHubApiBaseUrl).replace(
      /\/+$/,
      "",
    );
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.tokenRefresh = options.tokenRefresh ?? null;
    this.changeFacts = options.changeFacts;
    this.onWarning = options.onWarning;
  }

  async publishReview(plan: ReviewPublicationPlan) {
    if (
      !scmProviderCapability(plan.target.provider, "installationScopedReview")
    ) {
      throw new Error("github_review_publisher_target_invalid");
    }
    const [owner, repo] = splitRepositoryFullName(
      plan.target.repositoryFullName,
    );
    const issueNumber = Number(plan.target.changeRequestExternalId);
    const marker = reviewSummaryMarker(plan.marker);
    const existing = await this.findExistingComment({
      owner,
      repo,
      issueNumber,
      marker,
    });
    // Sequential on purpose: only one request may perform the token refresh.
    const change = await this.changeFactsFor(plan, {
      owner,
      repo,
      issueNumber,
    });
    const externalId = await this.upsertComment({
      owner,
      repo,
      issueNumber,
      existingCommentId: existing?.id,
      body: renderReviewSummaryMarkdown({
        plan,
        bannerBaseUrl: this.bannerBaseUrl,
        reviewState: this.reviewState,
        change,
      }),
    });

    const skippedInlineFindings: ReviewPublicationSkippedInlineFinding[] = [];
    let inlineIndex = 0;
    for (const finding of plan.findings) {
      const skipReason = reviewFindingInlineSkipReason({
        finding,
        plan,
        inlineIndex,
      });
      skippedInlineFindings.push({
        fingerprint: finding.fingerprint,
        reason: skipReason ?? "provider_position_unavailable",
      });
      if (!skipReason) {
        inlineIndex += 1;
      }
    }

    return {
      target: plan.target,
      inlineCommentCount: 0,
      summaryCommentCount: 1,
      skippedInlineFindings,
      externalIds: [`github:summary:${externalId}`],
    };
  }

  /**
   * Diff facts are optional. A failed lookup or revision change must never
   * block publication or attach mutable diff facts to the reviewed head.
   */
  private async changeFactsFor(
    plan: ReviewPublicationPlan,
    input: {
      readonly owner: string;
      readonly repo: string;
      readonly issueNumber: number;
    },
  ): Promise<MergeRiskChangeFacts | undefined> {
    if (this.changeFacts) return this.changeFacts;
    // A stable live base cannot stand in for the base actually reviewed.
    const reviewedBase = plan.target.baseSha;
    if (!reviewedBase) return undefined;
    if (plan.findings.some((finding) => finding.severity === "critical"))
      return undefined;
    const pullPath = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/pulls/${input.issueNumber}`;
    try {
      const before = await this.readPullRequestRevision(pullPath);
      if (
        !before ||
        before.headSha !== plan.target.headSha ||
        before.baseSha !== reviewedBase
      ) {
        return this.warn("github_pull_request_files_revision_mismatch");
      }
      const key = `${pullPath}@${before.baseSha}...${before.headSha}`;
      const cached = this.changeFactsByRevision.get(key);
      if (cached) return cached;
      const facts = await this.readChangeFacts(pullPath);
      if (!facts) return undefined;
      const after = await this.readPullRequestRevision(pullPath);
      if (after?.headSha !== before.headSha || after.baseSha !== before.baseSha)
        return this.warn("github_pull_request_files_revision_changed");
      this.changeFactsByRevision.set(key, facts);
      return facts;
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unknown_error";
      return this.warn(
        `github_pull_request_files_unavailable:${reason.replaceAll(/[^a-zA-Z0-9_:-]/g, "_").slice(0, 120)}`,
      );
    }
  }

  private async readPullRequestRevision(
    path: string,
  ): Promise<GitHubPullRequestRevision | undefined> {
    const pullRequest = await this.requestJson<{
      readonly head?: { readonly sha?: unknown };
      readonly base?: { readonly sha?: unknown };
    } | null>({
      method: "GET",
      path,
      label: "github_pull_request_revision_lookup",
    });
    const head = pullRequest?.head?.sha;
    const base = pullRequest?.base?.sha;
    if (
      typeof head !== "string" ||
      typeof base !== "string" ||
      !/^[a-f0-9]{40}$/i.test(head) ||
      !/^[a-f0-9]{40}$/i.test(base)
    )
      return undefined;
    return { headSha: head.toLowerCase(), baseSha: base.toLowerCase() };
  }

  private async readChangeFacts(
    pullPath: string,
  ): Promise<MergeRiskChangeFacts | undefined> {
    let changedLines = 0;
    let changedFiles = 0;
    const paths = new Set<string>();
    for (let page = 1; page <= maxPullRequestFilePages; page += 1) {
      const files = await this.requestJson<GitHubPullRequestFile[]>({
        method: "GET",
        path: `${pullPath}/files?per_page=100&page=${page}`,
        label: "github_pull_request_files_lookup",
      });
      if (!Array.isArray(files))
        return this.warn("github_pull_request_files_invalid");
      for (const file of files) {
        if (typeof file.filename !== "string")
          return this.warn("github_pull_request_files_invalid");
        paths.add(file.filename);
        if (typeof file.previous_filename === "string")
          paths.add(file.previous_filename);
        changedFiles += 1;
        changedLines += count(file.additions) + count(file.deletions);
      }
      if (files.length < 100)
        return { changedFiles, changedLines, paths: [...paths] };
    }
    return { changedFiles, changedLines, partial: true, paths: [...paths] };
  }

  private warn(code: string): undefined {
    this.onWarning?.(code);
    return undefined;
  }

  private async findExistingComment(input: {
    readonly owner: string;
    readonly repo: string;
    readonly issueNumber: number;
    readonly marker: string;
  }): Promise<GitHubIssueComment | null> {
    const comments = await this.requestJson<GitHubIssueComment[]>({
      method: "GET",
      path: `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/issues/${input.issueNumber}/comments?per_page=100`,
      label: "github_review_comment_lookup",
    });
    if (!Array.isArray(comments)) {
      throw new Error("github_review_comment_lookup_invalid");
    }
    return (
      comments.find(
        (comment) =>
          typeof comment.id === "number" &&
          typeof comment.body === "string" &&
          comment.body.startsWith(input.marker),
      ) ?? null
    );
  }

  private async upsertComment(input: {
    readonly owner: string;
    readonly repo: string;
    readonly issueNumber: number;
    readonly existingCommentId?: number | undefined;
    readonly body: string;
  }): Promise<number> {
    if (input.existingCommentId !== undefined) {
      const updated = await this.requestJson<GitHubIssueComment>({
        method: "PATCH",
        path: `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/issues/comments/${input.existingCommentId}`,
        label: "github_review_comment_update",
        body: JSON.stringify({ body: input.body }),
      });
      return updated.id;
    }
    const created = await this.requestJson<GitHubIssueComment>({
      method: "POST",
      path: `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/issues/${input.issueNumber}/comments`,
      label: "github_review_comment_create",
      body: JSON.stringify({ body: input.body }),
    });
    return created.id;
  }

  private async requestJson<T>(input: {
    readonly method: string;
    readonly path: string;
    readonly label: string;
    readonly body?: string | undefined;
  }): Promise<T> {
    const response = await this.fetchJson(input);
    if (
      response.status === 401 &&
      this.tokenRefresh &&
      !this.tokenRefreshAttempted
    ) {
      this.tokenRefreshAttempted = true;
      this.token = await this.refreshToken();
      const retryResponse = await this.fetchJson(input);
      if (!retryResponse.ok) {
        throw new Error(`${input.label}_failed:${retryResponse.status}`);
      }
      return (await retryResponse.json()) as T;
    }

    if (!response.ok) {
      throw new Error(`${input.label}_failed:${response.status}`);
    }
    return (await response.json()) as T;
  }

  private async fetchJson(input: {
    readonly method: string;
    readonly path: string;
    readonly body?: string | undefined;
  }): Promise<Response> {
    const response = await this.fetchImpl(`${this.apiBaseUrl}${input.path}`, {
      method: input.method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${this.token}`,
        ...(input.body ? { "content-type": "application/json" } : {}),
        "x-github-api-version": "2022-11-28",
      },
      ...(input.body ? { body: input.body } : {}),
    });
    return response;
  }

  private async refreshToken(): Promise<string> {
    const token = (await this.tokenRefresh?.refreshToken())?.trim() ?? "";
    if (!token) {
      throw new Error("github_review_publisher_token_refresh_invalid");
    }
    return token;
  }
}

function count(value: unknown): number {
  return Number.isSafeInteger(value) && (value as number) >= 0
    ? (value as number)
    : 0;
}

function splitRepositoryFullName(fullName: string): readonly [string, string] {
  const [owner, repo, ...rest] = fullName.split("/");
  if (!owner || !repo || rest.length > 0) {
    throw new Error("github_repository_full_name_invalid");
  }
  return [owner, repo];
}
