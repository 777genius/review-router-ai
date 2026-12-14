import {
  createReviewPublicationPlan,
  reviewFindingInlineSkipReason,
  type ReviewFinding,
  type ReviewFindingLocation,
  type ReviewPublicationPlan,
  type ReviewPublicationTarget,
} from "../../domain/review-publication";
import {
  renderReviewFindingMarkdown,
  renderReviewSummaryMarkdown,
  reviewFindingMarker,
  reviewSummaryMarker,
} from "../../domain/review-publication-markdown";
import type { ReviewPublicationSkippedInlineFinding } from "../../application/ports/review-publisher-port";
import type { ReviewPublisherPort } from "../../application/ports/review-publisher-port";
import { escapeGitLabQuickActions } from "../../domain/gitlab-note-body";
import { createHash } from "node:crypto";
export { escapeGitLabQuickActions } from "../../domain/gitlab-note-body";

type FetchLike = typeof fetch;

export type GitLabReviewPublisherOptions = {
  readonly token: string;
  readonly apiBaseUrl?: string | undefined;
  readonly fetchImpl?: FetchLike | undefined;
  readonly maxDiscussionPages?: number | undefined;
};

type GitLabMergeRequest = {
  readonly iid: number;
  readonly project_id: number;
  readonly source_project_id: number;
  readonly target_project_id: number;
  readonly state: string;
  readonly sha: string;
  readonly diff_refs?: {
    readonly base_sha?: string | null;
    readonly start_sha?: string | null;
    readonly head_sha?: string | null;
  } | null;
};

type GitLabMergeRequestVersion = {
  readonly head_commit_sha: string;
  readonly base_commit_sha: string;
  readonly start_commit_sha: string;
  readonly state?: string | undefined;
};

export type GitLabDiff = {
  readonly old_path: string;
  readonly new_path: string;
  readonly diff?: string | undefined;
  readonly collapsed?: boolean | undefined;
  readonly too_large?: boolean | undefined;
};

type GitLabDiscussion = {
  readonly id: string;
  readonly notes?: readonly GitLabDiscussionNote[] | undefined;
};

type GitLabDiscussionNote = {
  readonly id: number;
  readonly author?: { readonly id?: number | undefined } | null | undefined;
  readonly body?: string | null | undefined;
  readonly position?:
    | {
        readonly head_sha?: string | null | undefined;
        readonly old_path?: string | null | undefined;
        readonly new_path?: string | null | undefined;
        readonly old_line?: number | null | undefined;
        readonly new_line?: number | null | undefined;
      }
    | null
    | undefined;
};

type GitLabDiscussionCreateResponse = {
  readonly id: string;
  readonly notes?: readonly GitLabDiscussionNote[] | undefined;
};

type GitLabDiffPosition = {
  readonly oldPath: string;
  readonly newPath: string;
  readonly oldLine?: number | undefined;
  readonly newLine?: number | undefined;
};

type ExistingReviewNote = {
  readonly discussionId: string;
  readonly noteId: number;
};

const defaultGitLabApiBaseUrl = "https://gitlab.com/api/v4";
const defaultMaxDiscussionPages = 10;
const maxDiffPages = 100;

export class GitLabReviewPublisher implements ReviewPublisherPort {
  private readonly token: string;
  private readonly apiBaseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly maxDiscussionPages: number;

  constructor(options: GitLabReviewPublisherOptions) {
    const token = options.token.trim();
    if (!token) {
      throw new Error("gitlab_review_publisher_token_required");
    }
    this.token = token;
    this.apiBaseUrl = (options.apiBaseUrl ?? defaultGitLabApiBaseUrl).replace(
      /\/+$/,
      "",
    );
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.maxDiscussionPages =
      options.maxDiscussionPages ?? defaultMaxDiscussionPages;
  }

  async publishReview(plan: ReviewPublicationPlan) {
    if (plan.target.provider !== "gitlab") {
      throw new Error("gitlab_review_publisher_target_invalid");
    }

    const mergeRequest = await this.fetchMergeRequest(plan.target);
    assertMergeRequestMatchesTarget({ mergeRequest, target: plan.target });
    const latestVersion = await this.fetchLatestMergeRequestVersion(
      plan.target,
    );
    assertLatestVersionMatchesTarget({ latestVersion, target: plan.target });
    const effectivePlan = createReviewPublicationPlan({
      target: {
        ...plan.target,
        baseSha: latestVersion.base_commit_sha,
        startSha: latestVersion.start_commit_sha,
        headSha: latestVersion.head_commit_sha,
      },
      marker: plan.marker,
      mode: plan.mode,
      maxInlineComments: plan.maxInlineComments,
      findings: plan.findings,
      ...(plan.outputLanguage ? { outputLanguage: plan.outputLanguage } : {}),
    });
    const [discussions, diffs] = await Promise.all([
      this.listMergeRequestDiscussions(plan.target),
      this.listMergeRequestDiffs(plan.target),
    ]);
    // A marker is public text and can be copied by any MR participant. Only
    // reuse notes authored by the identity behind this publisher credential.
    const existingDiscussions = discussions.length
      ? await this.retainPublisherNotes(discussions)
      : discussions;

    const externalIds: string[] = [];
    const skippedInlineFindings: ReviewPublicationSkippedInlineFinding[] = [];
    const summaryId = await this.upsertDiscussionNote({
      target: effectivePlan.target,
      existing: findExistingNote({
        discussions: existingDiscussions,
        marker: reviewSummaryMarker(effectivePlan.marker),
      }),
      body: renderReviewSummaryMarkdown({
        plan: effectivePlan,
        sourceBaseUrl: this.apiBaseUrl.replace(/\/api\/v4$/, ""),
      }),
    });
    externalIds.push(`gitlab:summary:${summaryId}`);

    let inlineCommentCount = 0;
    const claimedExistingInlineNotes = new Set<string>();
    for (const finding of effectivePlan.findings) {
      const skipReason = reviewFindingInlineSkipReason({
        finding,
        plan: effectivePlan,
        inlineIndex: inlineCommentCount,
      });
      if (skipReason) {
        skippedInlineFindings.push({
          fingerprint: finding.fingerprint,
          reason: skipReason,
        });
        continue;
      }

      const position = mapFindingToGitLabPosition({
        finding,
        diffs,
      });
      if (!position) {
        skippedInlineFindings.push({
          fingerprint: finding.fingerprint,
          reason: "provider_position_unavailable" as const,
        });
        continue;
      }

      const inlineId = await this.upsertDiscussionNote({
        target: effectivePlan.target,
        existing: findExistingInlineNote({
          discussions: existingDiscussions,
          marker: effectivePlan.marker,
          finding,
          fingerprint: finding.fingerprint,
          headSha: effectivePlan.target.headSha,
          position,
          claimed: claimedExistingInlineNotes,
        }),
        body: renderReviewFindingMarkdown({ plan: effectivePlan, finding }),
        position,
      });
      claimedExistingInlineNotes.add(inlineId);
      inlineCommentCount += 1;
      externalIds.push(`gitlab:inline:${finding.fingerprint}:${inlineId}`);
    }

    return {
      target: effectivePlan.target,
      inlineCommentCount,
      summaryCommentCount: 1,
      skippedInlineFindings,
      externalIds,
    };
  }

  private async fetchMergeRequest(
    target: ReviewPublicationTarget,
  ): Promise<GitLabMergeRequest> {
    return this.requestJson<GitLabMergeRequest>({
      method: "GET",
      path: `/projects/${encodeURIComponent(target.repositoryExternalId)}/merge_requests/${encodeURIComponent(target.changeRequestExternalId)}`,
      label: "gitlab_merge_request_fetch",
    });
  }

  private async fetchLatestMergeRequestVersion(
    target: ReviewPublicationTarget,
  ): Promise<GitLabMergeRequestVersion> {
    const versions = await this.requestJson<GitLabMergeRequestVersion[]>({
      method: "GET",
      path: `/projects/${encodeURIComponent(target.repositoryExternalId)}/merge_requests/${encodeURIComponent(target.changeRequestExternalId)}/versions`,
      label: "gitlab_merge_request_versions_fetch",
    });
    if (!Array.isArray(versions) || !versions[0]) {
      throw new Error("gitlab_merge_request_version_missing");
    }
    return versions[0];
  }

  private async listMergeRequestDiffs(
    target: ReviewPublicationTarget,
  ): Promise<readonly GitLabDiff[]> {
    const diffs: GitLabDiff[] = [];
    let nextPage = "1";
    for (let page = 0; page < maxDiffPages; page += 1) {
      if (nextPage !== String(page + 1)) {
        throw new Error("gitlab_merge_request_diffs_pagination_invalid");
      }
      const response = await this.request({
        method: "GET",
        path: `/projects/${encodeURIComponent(target.repositoryExternalId)}/merge_requests/${encodeURIComponent(target.changeRequestExternalId)}/diffs?per_page=100${nextPage === "1" ? "" : `&page=${nextPage}`}`,
        label: "gitlab_merge_request_diffs_fetch",
      });
      const body: unknown = await response.json();
      if (!Array.isArray(body)) {
        throw new Error("gitlab_merge_request_diffs_invalid");
      }
      diffs.push(...(body as GitLabDiff[]));
      const header = response.headers.get("x-next-page")?.trim() ?? "";
      // GitLab.com may omit pagination headers. A full page is ambiguous,
      // so request the next page instead of silently dropping later files.
      nextPage = header || (body.length === 100 ? String(page + 2) : "");
      if (!nextPage) return diffs;
    }
    throw new Error("gitlab_merge_request_diffs_limit_exceeded");
  }

  private async listMergeRequestDiscussions(
    target: ReviewPublicationTarget,
  ): Promise<readonly GitLabDiscussion[]> {
    const discussions: GitLabDiscussion[] = [];
    let nextPage = "1";
    const seenPages = new Set<string>();
    for (let page = 0; page < this.maxDiscussionPages; page += 1) {
      if (!/^[1-9][0-9]*$/u.test(nextPage) || seenPages.has(nextPage)) {
        throw new Error("gitlab_merge_request_discussions_pagination_invalid");
      }
      seenPages.add(nextPage);
      const response = await this.request({
        method: "GET",
        path: `/projects/${encodeURIComponent(target.repositoryExternalId)}/merge_requests/${encodeURIComponent(target.changeRequestExternalId)}/discussions?per_page=100&page=${nextPage}`,
        label: "gitlab_merge_request_discussions_fetch",
      });
      const body = (await response.json()) as unknown;
      if (!Array.isArray(body)) {
        throw new Error("gitlab_merge_request_discussions_invalid");
      }
      discussions.push(...(body as GitLabDiscussion[]));
      const header = response.headers.get("x-next-page")?.trim() ?? "";
      // GitLab.com can omit pagination headers, including for discussions.
      // A full page cannot prove that a matching note is not on the next page.
      nextPage = header || (body.length === 100 ? String(page + 2) : "");
      if (!nextPage) {
        return discussions;
      }
    }
    // An incomplete list cannot establish whether our existing note is on a
    // later page. Refuse to write instead of creating a duplicate.
    throw new Error("gitlab_merge_request_discussions_limit_exceeded");
  }

  private async retainPublisherNotes(
    discussions: readonly GitLabDiscussion[],
  ): Promise<readonly GitLabDiscussion[]> {
    const user = await this.requestJson<{ readonly id?: unknown }>({
      method: "GET",
      path: "/user",
      label: "gitlab_review_publisher_identity_fetch",
    });
    if (!Number.isSafeInteger(user?.id) || Number(user.id) <= 0)
      throw new Error("gitlab_review_publisher_identity_invalid");
    return discussions.map((discussion) => ({
      ...discussion,
      notes: discussion.notes?.filter((note) => note.author?.id === user.id),
    }));
  }

  private async upsertDiscussionNote(input: {
    readonly target: ReviewPublicationTarget;
    readonly existing: ExistingReviewNote | null;
    readonly body: string;
    readonly position?: GitLabDiffPosition | undefined;
  }): Promise<string> {
    const safeBody = escapeGitLabQuickActions(input.body);
    if (input.existing) {
      await this.requestJson({
        method: "PUT",
        path: `/projects/${encodeURIComponent(input.target.repositoryExternalId)}/merge_requests/${encodeURIComponent(input.target.changeRequestExternalId)}/discussions/${encodeURIComponent(input.existing.discussionId)}/notes/${input.existing.noteId}`,
        label: "gitlab_merge_request_discussion_update",
        body: new URLSearchParams({ body: safeBody }),
      });
      return `${input.existing.discussionId}:${input.existing.noteId}`;
    }

    const body = new URLSearchParams({ body: safeBody });
    if (input.position) {
      body.set("position[position_type]", "text");
      body.set("position[base_sha]", requireSha(input.target.baseSha));
      body.set("position[start_sha]", requireSha(input.target.startSha));
      body.set("position[head_sha]", requireSha(input.target.headSha));
      body.set("position[old_path]", input.position.oldPath);
      body.set("position[new_path]", input.position.newPath);
      if (input.position.oldLine !== undefined) {
        body.set("position[old_line]", String(input.position.oldLine));
      }
      if (input.position.newLine !== undefined) {
        body.set("position[new_line]", String(input.position.newLine));
      }
    }

    const created = await this.requestJson<GitLabDiscussionCreateResponse>({
      method: "POST",
      path: `/projects/${encodeURIComponent(input.target.repositoryExternalId)}/merge_requests/${encodeURIComponent(input.target.changeRequestExternalId)}/discussions`,
      label: "gitlab_merge_request_discussion_create",
      body,
    });
    const noteId = created.notes?.[0]?.id;
    if (typeof created.id !== "string" || typeof noteId !== "number") {
      throw new Error("gitlab_merge_request_discussion_create_invalid");
    }
    return `${created.id}:${noteId}`;
  }

  private async requestJson<T>(input: {
    readonly method: string;
    readonly path: string;
    readonly label: string;
    readonly body?: URLSearchParams | undefined;
  }): Promise<T> {
    const response = await this.request(input);
    return (await response.json()) as T;
  }

  private async request(input: {
    readonly method: string;
    readonly path: string;
    readonly label: string;
    readonly body?: URLSearchParams | undefined;
  }): Promise<Response> {
    const response = await this.fetchImpl(`${this.apiBaseUrl}${input.path}`, {
      method: input.method,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: {
        accept: "application/json",
        "content-type": "application/x-www-form-urlencoded",
        "private-token": this.token,
      },
      ...(input.body ? { body: input.body } : {}),
    });
    if (!response.ok) {
      throw new Error(`${input.label}_failed:${response.status}`);
    }
    return response;
  }
}

function assertMergeRequestMatchesTarget(input: {
  readonly mergeRequest: GitLabMergeRequest;
  readonly target: ReviewPublicationTarget;
}): void {
  const projectId = Number(input.target.repositoryExternalId);
  if (!Number.isSafeInteger(projectId) || projectId <= 0) {
    throw new Error("gitlab_project_id_invalid");
  }
  if (input.mergeRequest.iid !== Number(input.target.changeRequestExternalId)) {
    throw new Error("gitlab_merge_request_iid_mismatch");
  }
  if (input.mergeRequest.target_project_id !== projectId) {
    throw new Error("gitlab_merge_request_target_project_mismatch");
  }
  if (
    input.mergeRequest.source_project_id !==
    input.mergeRequest.target_project_id
  ) {
    throw new Error("gitlab_merge_request_fork_unsupported");
  }
  if (input.mergeRequest.state !== "opened") {
    throw new Error("gitlab_merge_request_not_opened");
  }
  if (input.mergeRequest.sha.toLowerCase() !== input.target.headSha) {
    throw new Error("gitlab_merge_request_head_sha_mismatch");
  }
}

function assertLatestVersionMatchesTarget(input: {
  readonly latestVersion: GitLabMergeRequestVersion;
  readonly target: ReviewPublicationTarget;
}): void {
  const latestHeadSha = input.latestVersion.head_commit_sha.toLowerCase();
  const latestBaseSha = input.latestVersion.base_commit_sha.toLowerCase();
  const latestStartSha = input.latestVersion.start_commit_sha.toLowerCase();
  if (latestHeadSha !== input.target.headSha) {
    throw new Error("gitlab_merge_request_version_head_sha_mismatch");
  }
  if (input.target.baseSha && latestBaseSha !== input.target.baseSha) {
    throw new Error("gitlab_merge_request_version_base_sha_mismatch");
  }
  if (input.target.startSha && latestStartSha !== input.target.startSha) {
    throw new Error("gitlab_merge_request_version_start_sha_mismatch");
  }
}

function mapFindingToGitLabPosition(input: {
  readonly finding: ReviewFinding;
  readonly diffs: readonly GitLabDiff[];
}): GitLabDiffPosition | null {
  const location = input.finding.location;
  if (!location) {
    return null;
  }
  for (const diff of input.diffs) {
    if (diff.collapsed || diff.too_large || !diff.diff) {
      continue;
    }
    if (
      diff.old_path !== location.filePath &&
      diff.new_path !== location.filePath
    ) {
      continue;
    }
    const lineKind = findLocationInUnifiedDiff({
      diff: diff.diff,
      location,
    });
    if (!lineKind) {
      continue;
    }
    return {
      oldPath: diff.old_path,
      newPath: diff.new_path,
      ...(lineKind.oldLine !== undefined ? { oldLine: lineKind.oldLine } : {}),
      ...(lineKind.newLine !== undefined ? { newLine: lineKind.newLine } : {}),
    };
  }
  return null;
}

function findLocationInUnifiedDiff(input: {
  readonly diff: string;
  readonly location: ReviewFindingLocation;
}): {
  readonly oldLine?: number | undefined;
  readonly newLine?: number | undefined;
  readonly codeOldLine: number;
  readonly codeNewLine: number;
  readonly hunkIndex: number;
  readonly type: "old" | "new" | "context";
} | null {
  let insideHunk = false;
  let oldLine = 0;
  let newLine = 0;
  let hunkIndex = -1;
  for (const line of input.diff.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      insideHunk = true;
      hunkIndex += 1;
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (!insideHunk || line.startsWith("\\ No newline")) {
      continue;
    }
    // File headers precede hunks. Within a hunk, `+++value` is an
    // added source line beginning with `++`, not a file header.
    if (line.startsWith("+")) {
      if (
        input.location.newLine === newLine &&
        input.location.oldLine === undefined
      ) {
        return {
          newLine,
          codeOldLine: oldLine,
          codeNewLine: newLine,
          hunkIndex,
          type: "new",
        };
      }
      newLine += 1;
      continue;
    }
    if (line.startsWith("-")) {
      if (
        input.location.oldLine === oldLine &&
        input.location.newLine === undefined
      ) {
        return {
          oldLine,
          codeOldLine: oldLine,
          codeNewLine: newLine,
          hunkIndex,
          type: "old",
        };
      }
      oldLine += 1;
      continue;
    }
    if (!line.startsWith(" ")) {
      // Do not invent a position from a trailing empty line or malformed diff.
      return null;
    }
    if (
      contextLineMatchesLocation({ location: input.location, oldLine, newLine })
    ) {
      return {
        oldLine,
        newLine,
        codeOldLine: oldLine,
        codeNewLine: newLine,
        hunkIndex,
        type: "context",
      };
    }
    oldLine += 1;
    newLine += 1;
  }
  return null;
}

/** Resolve a V2 new-side range only against lines present in one GitLab diff hunk. */
export function mapGitLabReviewCommentPosition(input: {
  readonly path: string;
  readonly line: number;
  readonly startLine: number | null;
  readonly diffs: readonly GitLabDiff[];
}):
  | (GitLabDiffPosition & {
      readonly lineRange?: {
        readonly start: GitLabLineRangeEndpoint;
        readonly end: GitLabLineRangeEndpoint;
      };
    })
  | null {
  if (
    !input.path ||
    !Number.isSafeInteger(input.line) ||
    input.line < 1 ||
    (input.startLine !== null &&
      (!Number.isSafeInteger(input.startLine) ||
        input.startLine < 1 ||
        input.startLine > input.line))
  )
    return null;
  const matches = input.diffs.filter(
    (diff) =>
      !diff.collapsed &&
      !diff.too_large &&
      !!diff.diff &&
      diff.new_path === input.path,
  );
  if (matches.length !== 1) return null;
  const diff = matches[0]!;
  const end = findLocationInUnifiedDiff({
    diff: diff.diff!,
    location: { filePath: input.path, newLine: input.line },
  });
  if (!end) return null;
  const result: GitLabDiffPosition = {
    oldPath: diff.old_path,
    newPath: diff.new_path,
    ...(end.oldLine === undefined ? {} : { oldLine: end.oldLine }),
    ...(end.newLine === undefined ? {} : { newLine: end.newLine }),
  };
  if (input.startLine === null || input.startLine === input.line) return result;
  // The filename used by GitLab's line-code calculation for renames is not
  // interchangeable with the new path. Refuse an unqualified range.
  if (diff.old_path !== diff.new_path) return null;
  const start = findLocationInUnifiedDiff({
    diff: diff.diff!,
    location: { filePath: input.path, newLine: input.startLine },
  });
  if (!start || start.hunkIndex !== end.hunkIndex) return null;
  const pathHash = createHash("sha1").update(input.path, "utf8").digest("hex");
  const endpoint = (
    position: NonNullable<typeof start>,
  ): GitLabLineRangeEndpoint => ({
    line_code: `${pathHash}_${position.codeOldLine}_${position.codeNewLine}`,
    ...(position.type === "context" ? {} : { type: position.type }),
    ...(position.oldLine === undefined ? {} : { old_line: position.oldLine }),
    ...(position.newLine === undefined ? {} : { new_line: position.newLine }),
  });
  return {
    ...result,
    lineRange: { start: endpoint(start), end: endpoint(end) },
  };
}

type GitLabLineRangeEndpoint = {
  readonly line_code: string;
  readonly type?: "old" | "new";
  readonly old_line?: number;
  readonly new_line?: number;
};

function contextLineMatchesLocation(input: {
  readonly location: ReviewFindingLocation;
  readonly oldLine: number;
  readonly newLine: number;
}): boolean {
  if (
    input.location.oldLine !== undefined &&
    input.location.newLine !== undefined
  ) {
    return (
      input.location.oldLine === input.oldLine &&
      input.location.newLine === input.newLine
    );
  }
  if (input.location.oldLine !== undefined) {
    return input.location.oldLine === input.oldLine;
  }
  return input.location.newLine === input.newLine;
}

function findExistingNote(input: {
  readonly discussions: readonly GitLabDiscussion[];
  readonly marker: string;
  readonly headSha?: string | undefined;
  readonly claimed?: ReadonlySet<string> | undefined;
}): ExistingReviewNote | null {
  for (const discussion of input.discussions) {
    for (const note of discussion.notes ?? []) {
      const noteKey = `${discussion.id}:${note.id}`;
      if (input.claimed?.has(noteKey)) {
        continue;
      }
      if (
        typeof note.body === "string" &&
        note.body.startsWith(input.marker) &&
        (!input.headSha ||
          note.position?.head_sha?.toLowerCase() === input.headSha)
      ) {
        return { discussionId: discussion.id, noteId: note.id };
      }
    }
  }
  return null;
}

function findExistingInlineNote(input: {
  readonly discussions: readonly GitLabDiscussion[];
  readonly marker: string;
  readonly finding: ReviewFinding;
  readonly fingerprint: string;
  readonly headSha: string;
  readonly position: GitLabDiffPosition;
  readonly claimed: ReadonlySet<string>;
}): ExistingReviewNote | null {
  return (
    findExistingNote({
      discussions: input.discussions,
      marker: reviewFindingMarker({
        marker: input.marker,
        fingerprint: input.fingerprint,
      }),
      headSha: input.headSha,
      claimed: input.claimed,
    }) ??
    findExistingNoteAtPosition({
      discussions: input.discussions,
      markerPrefix: `<!-- ${input.marker} finding=`,
      headSha: input.headSha,
      position: input.position,
      claimed: input.claimed,
    }) ??
    findExistingNearbyInlineNote({
      discussions: input.discussions,
      markerPrefix: `<!-- ${input.marker} finding=`,
      finding: input.finding,
      headSha: input.headSha,
      position: input.position,
      claimed: input.claimed,
    }) ??
    findExistingNearbyInlineNoteAtPosition({
      discussions: input.discussions,
      markerPrefix: `<!-- ${input.marker} finding=`,
      headSha: input.headSha,
      position: input.position,
      claimed: input.claimed,
    })
  );
}

function findExistingNoteAtPosition(input: {
  readonly discussions: readonly GitLabDiscussion[];
  readonly markerPrefix: string;
  readonly headSha: string;
  readonly position: GitLabDiffPosition;
  readonly claimed: ReadonlySet<string>;
}): ExistingReviewNote | null {
  for (const discussion of input.discussions) {
    for (const note of discussion.notes ?? []) {
      const noteKey = `${discussion.id}:${note.id}`;
      if (
        input.claimed.has(noteKey) ||
        typeof note.body !== "string" ||
        !note.body.startsWith(input.markerPrefix) ||
        !gitLabNotePositionMatches({
          note,
          headSha: input.headSha,
          position: input.position,
        })
      ) {
        continue;
      }
      return { discussionId: discussion.id, noteId: note.id };
    }
  }
  return null;
}

function findExistingNearbyInlineNote(input: {
  readonly discussions: readonly GitLabDiscussion[];
  readonly markerPrefix: string;
  readonly finding: ReviewFinding;
  readonly headSha: string;
  readonly position: GitLabDiffPosition;
  readonly claimed: ReadonlySet<string>;
}): ExistingReviewNote | null {
  for (const discussion of input.discussions) {
    for (const note of discussion.notes ?? []) {
      const noteKey = `${discussion.id}:${note.id}`;
      if (
        input.claimed.has(noteKey) ||
        !gitLabReviewFindingNoteMatches({
          note,
          markerPrefix: input.markerPrefix,
          finding: input.finding,
        }) ||
        !gitLabNotePositionIsNear({
          note,
          headSha: input.headSha,
          position: input.position,
        })
      ) {
        continue;
      }
      return { discussionId: discussion.id, noteId: note.id };
    }
  }
  return null;
}

function findExistingNearbyInlineNoteAtPosition(input: {
  readonly discussions: readonly GitLabDiscussion[];
  readonly markerPrefix: string;
  readonly headSha: string;
  readonly position: GitLabDiffPosition;
  readonly claimed: ReadonlySet<string>;
}): ExistingReviewNote | null {
  for (const discussion of input.discussions) {
    for (const note of discussion.notes ?? []) {
      const noteKey = `${discussion.id}:${note.id}`;
      if (
        input.claimed.has(noteKey) ||
        typeof note.body !== "string" ||
        !note.body.startsWith(input.markerPrefix) ||
        !gitLabNotePositionIsNear({
          note,
          headSha: input.headSha,
          position: input.position,
        })
      ) {
        continue;
      }
      return { discussionId: discussion.id, noteId: note.id };
    }
  }
  return null;
}

function gitLabNotePositionMatches(input: {
  readonly note: GitLabDiscussionNote;
  readonly headSha: string;
  readonly position: GitLabDiffPosition;
}): boolean {
  const position = input.note.position;
  if (!position || position.head_sha?.toLowerCase() !== input.headSha) {
    return false;
  }
  return (
    position.old_path === input.position.oldPath &&
    position.new_path === input.position.newPath &&
    normalizeOptionalLine(position.old_line) ===
      normalizeOptionalLine(input.position.oldLine) &&
    normalizeOptionalLine(position.new_line) ===
      normalizeOptionalLine(input.position.newLine)
  );
}

function gitLabReviewFindingNoteMatches(input: {
  readonly note: GitLabDiscussionNote;
  readonly markerPrefix: string;
  readonly finding: ReviewFinding;
}): boolean {
  return (
    typeof input.note.body === "string" &&
    input.note.body.startsWith(input.markerPrefix) &&
    input.note.body.includes(
      `**[${input.finding.severity}] ${input.finding.title}**`,
    )
  );
}

function gitLabNotePositionIsNear(input: {
  readonly note: GitLabDiscussionNote;
  readonly headSha: string;
  readonly position: GitLabDiffPosition;
}): boolean {
  const position = input.note.position;
  if (!position || position.head_sha?.toLowerCase() !== input.headSha) {
    return false;
  }
  if (
    position.old_path !== input.position.oldPath ||
    position.new_path !== input.position.newPath
  ) {
    return false;
  }
  return (
    linesAreNear(position.old_line, input.position.oldLine) ||
    linesAreNear(position.new_line, input.position.newLine)
  );
}

function linesAreNear(
  existing: number | null | undefined,
  next: number | undefined,
): boolean {
  return (
    typeof existing === "number" &&
    typeof next === "number" &&
    Math.abs(existing - next) <= 1
  );
}

function normalizeOptionalLine(
  value: number | null | undefined,
): number | null {
  return typeof value === "number" ? value : null;
}

function requireSha(value: string | undefined): string {
  if (!value) {
    throw new Error("gitlab_diff_refs_required");
  }
  return value;
}
