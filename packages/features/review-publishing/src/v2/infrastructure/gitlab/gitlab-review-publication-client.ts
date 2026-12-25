import { createHash } from "node:crypto";
import {
  fetchGitLabReadThroughThrottle,
  type GitLabThrottleSleep,
} from "@reviewrouter/shared/scm";
import {
  mapGitLabReviewCommentPosition,
  type GitLabDiff,
} from "./gitlab-diff-position";
import { canonicalReviewPublicationJson } from "../../domain/canonical-review-publication-json";
import { extractUniqueReviewFindingFingerprint } from "../../domain/review-finding-marker";
import {
  ReviewPublicationExternalEffectKind,
  ReviewPublicationKind,
  ReviewPublicationReceiptStatus,
  type ReviewPublicationOperation,
  type ReviewPublicationPermitIdentity,
} from "../../domain/review-publication-attempt";
import {
  ReviewV2PublicationPayloadKind,
  type ReviewV2PublicationPayload,
  type ReviewV2PublicationPayloadPort,
} from "../../application/ports/review-publication-payload-port";
import {
  GITLAB_DIFF_VERSION_CHANGED,
  ReviewV2ScmInventoryReadError,
  ReviewV2ScmMutationError,
  ReviewV2ScmMutationFailureOutcome,
} from "../../application/ports/review-publication-execution-ports";
import type { ReviewV2ProviderPublicationClientPort } from "../../application/ports/review-publication-provider-ports";
import { type GitLabInstance } from "@reviewrouter/shared/scm";

type DiscussionPayload = ReviewV2PublicationPayload & {
  readonly kind:
    | ReviewV2PublicationPayloadKind.Summary
    | ReviewV2PublicationPayloadKind.SubmittedReview;
};
type LifecyclePayload = ReviewV2PublicationPayload & {
  readonly kind:
    | ReviewV2PublicationPayloadKind.ThreadLifecycle
    | ReviewV2PublicationPayloadKind.ThreadReply;
};
type SupportedPayload = DiscussionPayload | LifecyclePayload;

/** Server-side client. The token belongs to the provisioned project bot, never the model. */
export class GitLabReviewV2PublicationClient implements ReviewV2ProviderPublicationClientPort {
  private writesStarted = 0;
  private readonly prewriteDeadline: number | null;
  /** Aborts once the caller was told that nothing was written. */
  private readonly abandonedBeforeWrite = new AbortController();

  constructor(
    private readonly input: {
      readonly projectId: string;
      readonly botUserId: string;
      readonly token: string;
      readonly permit: ReviewPublicationPermitIdentity;
      readonly payloads: ReviewV2PublicationPayloadPort;
      readonly assertCurrent: () => Promise<void>;
      /** Full live check. Runs once, directly before each write. */
      readonly assertRevision: () => Promise<void>;
      /**
       * Total time from creation to the first write, waits included. The caller
       * must still hold its claim when it records that nothing was written.
       */
      readonly prewriteBudgetMs?: number;
      /** A reconciliation client reads GitLab and never sends a write. */
      readonly readOnly?: boolean;
      readonly instance: GitLabInstance;
      readonly sleep?: GitLabThrottleSleep;
    },
  ) {
    this.prewriteDeadline =
      input.prewriteBudgetMs === undefined
        ? null
        : Date.now() + input.prewriteBudgetMs;
    if (
      !positiveId(input.projectId) ||
      !positiveId(input.botUserId) ||
      !input.token ||
      input.token !== input.token.trim() ||
      /[\r\n]/u.test(input.token) ||
      !Number.isSafeInteger(input.permit.pullRequestNumber) ||
      input.permit.pullRequestNumber < 1
    )
      throw new Error("gitlab_publication_client_invalid");
  }

  async findAllByMarker(input: {
    readonly operation: ReviewPublicationOperation;
    readonly cursor: string | null;
  }) {
    try {
      return await this.withinPrewriteBudget(() => this.findByMarker(input));
    } catch (error) {
      const code = prewriteFailureCode(error);
      throw new ReviewV2ScmInventoryReadError(
        code,
        transientPrewriteFailures.has(code),
      );
    }
  }

  private async findByMarker(input: {
    readonly operation: ReviewPublicationOperation;
    readonly cursor: string | null;
  }) {
    const payload = await this.payload(input.operation);
    await this.assertBot();
    if (
      payload.kind === ReviewV2PublicationPayloadKind.ThreadLifecycle ||
      payload.kind === ReviewV2PublicationPayloadKind.ThreadReply
    ) {
      if (input.cursor !== null)
        throw new Error("gitlab_discussions_cursor_invalid");
      const thread = await this.provenThread(payload);
      if (payload.kind === ReviewV2PublicationPayloadKind.ThreadLifecycle) {
        return {
          objects:
            thread.parent.resolved === payload.resolve
              ? [this.lifecycleObject(payload, thread.parent)]
              : [],
          nextCursor: null,
        };
      }
      return {
        objects: thread.notes.slice(1).flatMap((note) => {
          const author = note.author === null ? null : record(note.author);
          if (
            !author ||
            String(author.id) !== this.input.botUserId ||
            typeof note.body !== "string" ||
            !note.body.includes(payload.marker)
          )
            return [];
          if (note.body !== payload.body)
            throw new Error("gitlab_verified_reply_body_conflict");
          return [this.object(payload.threadId, note, payload)];
        }),
        nextCursor: null,
      };
    }
    const page = parsePage(input.cursor);
    const response = await this.read(
      `${this.base()}/discussions?per_page=100&page=${page}`,
    );
    const rows = await json(response);
    if (!Array.isArray(rows) || rows.length > 100)
      throw new Error("gitlab_discussions_invalid");
    const objects = rows.flatMap((value) => {
      const thread = record(value),
        notes = thread.notes;
      if (
        typeof thread.id !== "string" ||
        !/^[a-f0-9]{40}$/u.test(thread.id) ||
        !Array.isArray(notes) ||
        notes.length < 1
      )
        throw new Error("gitlab_discussion_invalid");
      const note = record(notes[0]),
        author = note.author === null ? null : record(note.author);
      if (
        !positiveId(String(note.id)) ||
        typeof note.body !== "string" ||
        note.body.length > 1_000_000
      )
        throw new Error("gitlab_discussion_note_invalid");
      if (
        !author ||
        String(author.id) !== this.input.botUserId ||
        !note.body.includes(payload.marker)
      )
        return [];
      return [this.object(thread.id, note, payload)];
    });
    const next = response.headers.get("x-next-page")?.trim() ?? "";
    if (next && next !== String(page + 1))
      throw new Error("gitlab_discussions_pagination_invalid");
    if ((next || rows.length === 100) && page >= 100)
      throw new Error("gitlab_discussions_limit_exceeded");
    return {
      objects,
      nextCursor: next || (rows.length === 100 ? String(page + 1) : null),
    };
  }

  async applyOperation(
    input: Parameters<
      ReviewV2ProviderPublicationClientPort["applyOperation"]
    >[0],
  ) {
    const writesBefore = this.writesStarted;
    try {
      return await this.withinPrewriteBudget(() => this.apply(input));
    } catch (error) {
      // Until a write request is sent, a failure cannot have changed GitLab.
      // Reporting it as unknown would lose the cause and block the operation.
      if (
        error instanceof ReviewV2ScmMutationError ||
        this.writesStarted !== writesBefore
      )
        throw error;
      // Lifecycle changes are idempotent and were already retried, so keep it so.
      const code = prewriteFailureCode(error);
      throw noEffect(
        code,
        input.operation.publicationKind ===
          ReviewPublicationKind.ThreadLifecycle ||
          transientPrewriteFailures.has(code),
      );
    }
  }

  private async apply(
    input: Parameters<
      ReviewV2ProviderPublicationClientPort["applyOperation"]
    >[0],
  ) {
    const payload = await this.payload(input.operation);
    await this.assertBot();
    if (payload.kind === ReviewV2PublicationPayloadKind.ThreadLifecycle) {
      const thread = await this.provenThread(payload);
      if (thread.parent.resolved === payload.resolve)
        return this.lifecycleObject(payload, thread.parent);
      await this.input.assertRevision();
      const result = await this.write(
        "PUT",
        `${this.base()}/discussions/${payload.threadId}`,
        { resolved: payload.resolve },
      );
      try {
        const updated = this.validateThread(result, payload);
        if (updated.parent.resolved !== payload.resolve) throw new Error();
        return this.lifecycleObject(payload, updated.parent);
      } catch {
        throw unknownEffect("gitlab_lifecycle_write_unconfirmed");
      }
    }
    if (payload.kind === ReviewV2PublicationPayloadKind.ThreadReply) {
      await this.provenThread(payload);
      const existing = await this.findAllByMarker({
        operation: input.operation,
        cursor: null,
      });
      if (existing.objects.length > 1)
        throw noEffect("gitlab_verified_reply_multiple_notes");
      if (existing.objects[0]) return existing.objects[0];
      await this.input.assertRevision();
      const note = record(
        await this.write(
          "POST",
          `${this.base()}/discussions/${payload.threadId}/notes`,
          { body: payload.body },
        ),
      );
      return this.confirmObject(payload.threadId, note, payload);
    }
    if (payload.kind === ReviewV2PublicationPayloadKind.Summary) {
      const found = [];
      let cursor: string | null = null;
      do {
        const page = await this.findAllByMarker({
          operation: input.operation,
          cursor,
        });
        found.push(...page.objects);
        cursor = page.nextCursor;
      } while (cursor);
      if (found.length > 1) throw noEffect("gitlab_summary_multiple_notes");
      const prior = found[0];
      if (prior?.bodyHash === payload.bodyHash) return prior;
      await this.input.assertRevision();
      const path = prior
        ? `${this.base()}/discussions/${externalId(prior.externalObjectId).thread}/notes/${externalId(prior.externalObjectId).note}`
        : `${this.base()}/discussions`;
      const result = await this.write(prior ? "PUT" : "POST", path, {
        body: payload.body,
      });
      const thread = prior
        ? externalId(prior.externalObjectId).thread
        : discussionId(result);
      const note = prior ? record(result) : firstNote(result);
      return this.confirmObject(thread, note, payload);
    }
    const comment = payload.comments[0];
    if (
      payload.comments.length !== 1 ||
      !comment ||
      comment.body !== payload.body
    )
      throw noEffect("gitlab_inline_payload_invalid");
    const versions = await json(
      await this.read(`${this.base()}/versions?per_page=1`),
    );
    if (!Array.isArray(versions) || !versions[0])
      throw noEffect("gitlab_diff_version_unavailable");
    const version = record(versions[0]);
    if (
      version.head_commit_sha !== input.operation.targetCommitId ||
      !commit(version.base_commit_sha) ||
      !commit(version.start_commit_sha)
    )
      throw noEffect(GITLAB_DIFF_VERSION_CHANGED);
    const diffs: GitLabDiff[] = [];
    for (let page = 1; page <= 100; page++) {
      const response = await this.read(
        `${this.base()}/diffs?per_page=100&page=${page}`,
      );
      const rows = await json(response);
      if (!Array.isArray(rows) || rows.length > 100)
        throw noEffect("gitlab_diffs_invalid");
      for (const value of rows) {
        const row = record(value);
        if (
          typeof row.old_path !== "string" ||
          typeof row.new_path !== "string" ||
          (row.diff !== undefined && typeof row.diff !== "string") ||
          (row.collapsed !== undefined && typeof row.collapsed !== "boolean") ||
          (row.too_large !== undefined && typeof row.too_large !== "boolean")
        )
          throw noEffect("gitlab_diff_invalid");
        diffs.push(row as GitLabDiff);
      }
      const next = response.headers.get("x-next-page")?.trim() ?? "";
      if (next && next !== String(page + 1))
        throw noEffect("gitlab_diffs_pagination_invalid");
      if (!next && rows.length < 100) break;
      if (page === 100) throw noEffect("gitlab_diffs_limit_exceeded");
    }
    const position = mapGitLabReviewCommentPosition({
      path: comment.path,
      line: comment.line,
      startLine: comment.startLine,
      diffs,
    });
    if (!position) throw noEffect("gitlab_inline_position_unavailable");
    await this.input.assertRevision();
    const result = await this.write("POST", `${this.base()}/discussions`, {
      body: payload.body,
      position: {
        position_type: "text",
        base_sha: version.base_commit_sha,
        start_sha: version.start_commit_sha,
        head_sha: input.operation.targetCommitId,
        old_path: position.oldPath,
        new_path: position.newPath,
        ...(position.oldLine === undefined
          ? {}
          : { old_line: position.oldLine }),
        ...(position.newLine === undefined
          ? {}
          : { new_line: position.newLine }),
        ...(position.lineRange ? { line_range: position.lineRange } : {}),
      },
    });
    return this.confirmObject(discussionId(result), firstNote(result), payload);
  }

  /** Stops waiting for reads once the budget is used up. Never cuts off a write. */
  private async withinPrewriteBudget<T>(run: () => Promise<T>): Promise<T> {
    if (this.prewriteDeadline === null || this.writesStarted > 0) return run();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => {
          if (this.writesStarted > 0) return;
          this.abandonedBeforeWrite.abort();
          reject(new Error("gitlab_publication_prewrite_timeout"));
        },
        Math.max(0, this.prewriteDeadline! - Date.now()),
      );
    });
    try {
      return await Promise.race([run(), expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  async markStaleOrDelete() {
    return ReviewPublicationReceiptStatus.StaleVisible;
  }

  private async payload(
    operation: ReviewPublicationOperation,
  ): Promise<SupportedPayload> {
    const payload = await this.input.payloads.resolve({
      permit: this.input.permit,
      operation,
    });
    if (
      !payload ||
      (payload.kind !== ReviewV2PublicationPayloadKind.Summary &&
        payload.kind !== ReviewV2PublicationPayloadKind.SubmittedReview &&
        payload.kind !== ReviewV2PublicationPayloadKind.ThreadLifecycle &&
        payload.kind !== ReviewV2PublicationPayloadKind.ThreadReply) ||
      payload.markerHash !== operation.markerHash ||
      payload.bodyHash !== operation.bodyHash ||
      operation.targetCommitId !== this.input.permit.reviewedHeadSha
    )
      throw new Error("gitlab_publication_payload_unavailable");
    return payload as SupportedPayload;
  }

  private async provenThread(payload: LifecyclePayload) {
    if (!/^[a-f0-9]{40}$/u.test(payload.threadId))
      throw new Error("gitlab_thread_invalid");
    return this.validateThread(
      await json(
        await this.read(`${this.base()}/discussions/${payload.threadId}`),
      ),
      payload,
    );
  }

  private validateThread(value: unknown, payload: LifecyclePayload) {
    const thread = record(value);
    if (
      thread.id !== payload.threadId ||
      !Array.isArray(thread.notes) ||
      thread.notes.length < 1 ||
      thread.notes.length >= 1000
    )
      throw new Error("gitlab_thread_invalid");
    const notes = thread.notes.map(record),
      parent = notes[0]!,
      author = record(parent.author);
    if (
      !positiveId(String(parent.id)) ||
      String(author.id) !== this.input.botUserId ||
      parent.system !== false ||
      parent.resolvable !== true ||
      typeof parent.resolved !== "boolean" ||
      typeof parent.body !== "string"
    )
      throw new Error("gitlab_thread_parent_invalid");
    const fingerprint = extractUniqueReviewFindingFingerprint(parent.body);
    if (!fingerprint) throw new Error("gitlab_thread_parent_invalid");
    if (
      payload.kind === ReviewV2PublicationPayloadKind.ThreadReply &&
      payload.targetId !==
        `rrt_${digest(`${payload.threadId}\n${parent.id}\n${fingerprint}`).slice(0, 16)}`
    )
      throw new Error("gitlab_thread_target_mismatch");
    return { parent, notes };
  }

  private lifecycleObject(
    payload: LifecyclePayload & {
      readonly kind: ReviewV2PublicationPayloadKind.ThreadLifecycle;
    },
    parent: Record<string, unknown>,
  ) {
    const externalObjectId = `gitlab-thread:${payload.threadId}`;
    const bodyHash = digest(
      canonicalReviewPublicationJson({
        resolve: payload.resolve,
        threadId: payload.threadId,
      }),
    );
    return {
      externalObjectId,
      effectKind: ReviewPublicationExternalEffectKind.MutationAcknowledged,
      markerHash: payload.markerHash,
      bodyHash,
      observedObjectHash: digest(
        canonicalReviewPublicationJson({
          externalObjectId,
          parentId: parent.id,
          body: parent.body,
          resolved: parent.resolved,
          updatedAt: parent.updated_at ?? null,
        }),
      ),
      observedAt: new Date(),
    };
  }

  private object(
    thread: string,
    note: Record<string, unknown>,
    payload:
      | DiscussionPayload
      | (LifecyclePayload & {
          readonly kind: ReviewV2PublicationPayloadKind.ThreadReply;
        }),
  ) {
    if (
      !/^[a-f0-9]{40}$/u.test(thread) ||
      !positiveId(String(note.id)) ||
      typeof note.body !== "string"
    )
      throw new Error("gitlab_discussion_note_invalid");
    const author = record(note.author);
    if (
      String(author.id) !== this.input.botUserId ||
      !note.body.includes(payload.marker)
    )
      throw new Error("gitlab_discussion_author_invalid");
    let bodyHash: string;
    if (
      payload.kind === ReviewV2PublicationPayloadKind.Summary ||
      payload.kind === ReviewV2PublicationPayloadKind.ThreadReply
    )
      bodyHash = digest(note.body);
    else {
      const position =
        note.position && typeof note.position === "object"
          ? record(note.position)
          : {};
      const range =
        position.line_range && typeof position.line_range === "object"
          ? record(position.line_range)
          : null;
      const start =
        range?.start && typeof range.start === "object"
          ? record(range.start)
          : null;
      const line = position.new_line ?? null;
      // GitLab adds a one-line range to single-line comments. The planned body
      // has no start line there, so the range must not change the hash.
      const startLine =
        start?.new_line === line ? null : (start?.new_line ?? null);
      bodyHash = digest(
        canonicalReviewPublicationJson({
          body: note.body,
          commitId: position.head_sha ?? null,
          line,
          path: position.new_path ?? null,
          startLine,
        }),
      );
    }
    const externalObjectId = `gitlab-discussion:${thread}:${note.id}`;
    return {
      externalObjectId,
      effectKind: ReviewPublicationExternalEffectKind.MutationAcknowledged,
      markerHash: payload.markerHash,
      bodyHash,
      observedObjectHash: digest(
        canonicalReviewPublicationJson({
          externalObjectId,
          markerHash: payload.markerHash,
          bodyHash,
        }),
      ),
      observedAt: new Date(),
    };
  }

  private confirmObject(
    thread: string,
    note: Record<string, unknown>,
    payload:
      | DiscussionPayload
      | (LifecyclePayload & {
          readonly kind: ReviewV2PublicationPayloadKind.ThreadReply;
        }),
  ) {
    try {
      const object = this.object(thread, note, payload);
      if (object.bodyHash !== payload.bodyHash) throw new Error();
      return object;
    } catch {
      throw unknownEffect("gitlab_publication_write_unconfirmed");
    }
  }

  private base() {
    return `/projects/${this.input.projectId}/merge_requests/${this.input.permit.pullRequestNumber}`;
  }
  private async assertBot() {
    const user = record(await json(await this.read("/user")));
    if (String(user.id) !== this.input.botUserId)
      throw new Error("gitlab_publisher_identity_changed");
  }
  private async read(path: string): Promise<Response> {
    const abandoned = this.abandonedBeforeWrite.signal;
    if (abandoned.aborted)
      throw new Error("gitlab_publication_prewrite_timeout");
    await this.input.assertCurrent();
    let response: Response;
    try {
      response = await fetchGitLabReadThroughThrottle(
        () =>
          this.input.instance.fetch(`${this.input.instance.apiUrl}${path}`, {
            method: "GET",
            redirect: "error",
            signal: AbortSignal.any([AbortSignal.timeout(10_000), abandoned]),
            headers: {
              accept: "application/json",
              "PRIVATE-TOKEN": this.input.token,
            },
          }),
        this.input.sleep,
        abandoned,
      );
    } catch {
      throw new Error("gitlab_publication_read_unavailable");
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(
        response.status === 429 || response.status >= 500
          ? "gitlab_publication_read_unavailable"
          : "gitlab_publication_read_rejected",
      );
    }
    await this.input.assertCurrent();
    return response;
  }
  private async write(
    method: "POST" | "PUT",
    path: string,
    body: unknown,
  ): Promise<unknown> {
    if (this.input.readOnly)
      throw noEffect("gitlab_publication_client_read_only");
    await this.input.assertCurrent();
    // The caller was already told that nothing was written.
    if (this.abandonedBeforeWrite.signal.aborted)
      throw noEffect("gitlab_publication_prewrite_timeout", true);
    this.writesStarted += 1;
    let response: Response;
    try {
      response = await this.input.instance.fetch(
        `${this.input.instance.apiUrl}${path}`,
        {
          method,
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            "PRIVATE-TOKEN": this.input.token,
          },
          body: JSON.stringify(body),
        },
      );
    } catch {
      throw unknownEffect("gitlab_publication_write_unavailable");
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      // A throttled request is refused before GitLab handles it.
      if (response.status === 429)
        throw noEffect("gitlab_publication_write_throttled", true);
      throw [400, 401, 403, 404, 422].includes(response.status)
        ? noEffect("gitlab_publication_write_rejected")
        : unknownEffect("gitlab_publication_write_unavailable");
    }
    try {
      const value = await json(response);
      await this.input.assertCurrent();
      return value;
    } catch {
      throw unknownEffect("gitlab_publication_write_unconfirmed");
    }
  }
}

function noEffect(code: string, retryable = false) {
  return new ReviewV2ScmMutationError(
    code,
    ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
    retryable,
  );
}
function unknownEffect(code: string) {
  return new ReviewV2ScmMutationError(
    code,
    ReviewV2ScmMutationFailureOutcome.EffectMayExist,
    true,
  );
}
const PREWRITE_FAILED = "gitlab_publication_prewrite_failed";
// GitLab gave no answer about the merge request, so the same write may be tried
// again later. Every other pre-write failure is a definite refusal.
const transientPrewriteFailures: ReadonlySet<string> = new Set([
  "gitlab_publication_read_unavailable",
  "gitlab_publication_freshness_unavailable",
  "gitlab_publication_prewrite_timeout",
  PREWRITE_FAILED,
]);
// Deliberate refusals carry a gitlab_* code. Anything else is an interrupted
// response or a database failure: its message may carry details, and it says
// nothing about the merge request.
function prewriteFailureCode(error: unknown) {
  return error instanceof Error &&
    /^gitlab_[a-z0-9_]{1,100}$/u.test(error.message)
    ? error.message
    : PREWRITE_FAILED;
}
function digest(value: string) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
function positiveId(value: string) {
  return (
    /^[1-9][0-9]{0,15}$/u.test(value) && Number.isSafeInteger(Number(value))
  );
}
function commit(value: unknown) {
  return typeof value === "string" && /^[a-f0-9]{40}$/u.test(value);
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("gitlab_publication_response_invalid");
  return value as Record<string, unknown>;
}
function discussionId(value: unknown): string {
  const id = record(value).id;
  if (typeof id !== "string" || !/^[a-f0-9]{40}$/u.test(id))
    throw unknownEffect("gitlab_publication_write_unconfirmed");
  return id;
}
function firstNote(value: unknown): Record<string, unknown> {
  const notes = record(value).notes;
  if (!Array.isArray(notes) || notes.length !== 1)
    throw unknownEffect("gitlab_publication_write_unconfirmed");
  return record(notes[0]);
}
function externalId(value: string) {
  const match = /^gitlab-discussion:([a-f0-9]{40}):([1-9][0-9]{0,15})$/u.exec(
    value,
  );
  if (!match || !positiveId(match[2]!))
    throw new Error("gitlab_discussion_id_invalid");
  return { thread: match[1]!, note: match[2]! };
}
function parsePage(cursor: string | null) {
  if (cursor === null) return 1;
  if (!/^[1-9][0-9]{0,2}$/u.test(cursor) || Number(cursor) > 100)
    throw new Error("gitlab_discussions_cursor_invalid");
  return Number(cursor);
}
async function json(response: Response): Promise<unknown> {
  if (!response.body) throw new Error("gitlab_publication_response_invalid");
  const reader = response.body.getReader(),
    decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "",
    size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 4_000_000)
        throw new Error("gitlab_publication_response_too_large");
      text += decoder.decode(part.value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }
  return JSON.parse(text) as unknown;
}
