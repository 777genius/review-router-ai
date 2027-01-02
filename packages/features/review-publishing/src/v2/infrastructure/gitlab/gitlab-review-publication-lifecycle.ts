import { createHash } from "node:crypto";
import {
  fetchGitLabReadThroughThrottle,
  type GitLabThrottleSleep,
} from "@reviewrouter/shared/scm";
import {
  LiveReviewPublicationLifecycleStatus,
  type LiveReviewPublicationLifecycleDecision,
  type LiveReviewPublicationLifecyclePort,
  type LiveReviewPublicationLifecycleTargetIdentity,
} from "../../application/ports/review-publication-ports";
import type { ReviewPublicationScope } from "../../domain/review-publication-attempt";
import { extractUniqueReviewFindingFingerprint } from "../../domain/review-finding-marker";
import { verifiedFixThreadReply } from "../../domain/canonical-review-publication-renderer";
import { gitLabVerifiedFixThreadReply } from "../../domain/gitlab-review-publication-renderer";
import { reviewLifecycleThreadStateHash } from "../review-lifecycle-thread-state-witness";
import { type GitLabInstance } from "@reviewrouter/shared/scm";

type GitLabLifecycleTarget = Readonly<{
  /** The instance the token belongs to; defaults to the adapter's. */
  instance?: GitLabInstance;
  projectId: string;
  botUserId: string;
  token: string;
  /** A server worker may read with the owner's fenced OAuth grant. */
  credentialUserId?: string;
  credentialMode?: "bearer";
  assertCurrent?: () => Promise<void>;
}>;
type GitLabNote = Readonly<{
  id: string;
  authorId: string | null;
  authorLogin: string | null;
  body: string;
  createdAt: string;
  updatedAt: string;
  system: boolean;
  resolvable: boolean;
  resolved: boolean;
  position: Readonly<{
    oldPath: string;
    newPath: string;
    oldLine: number | null;
    newLine: number | null;
    headSha: string | null;
  }> | null;
}>;
type GitLabThread = Readonly<{ id: string; notes: readonly GitLabNote[] }>;

/** Fresh, bot-owned GitLab discussion witnesses for the existing publication gate. */
export class GitLabReviewPublicationLifecycleAdapter implements LiveReviewPublicationLifecyclePort {
  constructor(
    private readonly input: {
      readonly resolveTarget: (
        scope: ReviewPublicationScope,
      ) => Promise<GitLabLifecycleTarget | null>;
      /**
       * Live head of the open MR under the same scope. Callers compare it with
       * the reviewed head, and check target and merge base with the revision.
       */
      readonly resolveCurrentHead: (
        scope: ReviewPublicationScope,
      ) => Promise<string | null>;
      readonly instance: GitLabInstance;
      readonly sleep?: GitLabThrottleSleep;
    },
  ) {}

  async resolve(
    scope: ReviewPublicationScope,
  ): Promise<LiveReviewPublicationLifecycleDecision> {
    const result = await this.resolveForReview(scope);
    if (result.status !== LiveReviewPublicationLifecycleStatus.Available)
      return result;
    const { observations, ...decision } = result;
    void observations;
    return decision;
  }

  /** Same fenced snapshot, with the parent text and position needed by the reviewer. */
  async resolveForReview(scope: ReviewPublicationScope) {
    try {
      const target = await this.input.resolveTarget(scope);
      if (!target)
        return {
          status: LiveReviewPublicationLifecycleStatus.Unavailable as const,
        };
      if (
        !positiveId(target.projectId) ||
        !positiveId(target.botUserId) ||
        (target.credentialUserId !== undefined &&
          !positiveId(target.credentialUserId)) ||
        (target.credentialMode === "bearer" &&
          (!target.credentialUserId || !target.assertCurrent)) ||
        (target.credentialMode !== "bearer" &&
          target.credentialUserId !== undefined) ||
        !target.token ||
        target.token !== target.token.trim() ||
        /[\r\n]/u.test(target.token) ||
        !Number.isSafeInteger(scope.pullRequestNumber) ||
        scope.pullRequestNumber < 1
      )
        throw new Error();
      // Threads are trusted by the note author, not by the reader. The fenced
      // owner lease already fixes who reads; a raw token still has to be proven.
      if (target.credentialMode !== "bearer") await this.assertBot(target);
      const inventory = await this.readThreads(target, scope.pullRequestNumber);
      // One page is a single snapshot. Several pages can shift between requests.
      if (
        inventory.pages > 1 &&
        JSON.stringify(inventory.threads) !==
          JSON.stringify(
            (await this.readThreads(target, scope.pullRequestNumber)).threads,
          )
      )
        throw new Error();
      const current = await this.input.resolveTarget(scope);
      if (
        !current ||
        current.projectId !== target.projectId ||
        current.botUserId !== target.botUserId ||
        current.credentialMode !== target.credentialMode ||
        current.credentialUserId !== target.credentialUserId ||
        current.token !== target.token
      )
        throw new Error();
      // Read after the threads: a head that moved meanwhile no longer matches
      // the reviewed one.
      const head = await this.input.resolveCurrentHead(scope);
      if (!head || !/^[a-f0-9]{40}$/u.test(head)) throw new Error();
      const targets: LiveReviewPublicationLifecycleTargetIdentity[] = [];
      const observations: Array<{
        targetId: string;
        body: string;
        parentUpdatedAt: string;
        threadCommentCount: number;
        hasHumanReply: boolean;
        resolvable: boolean;
        position: GitLabNote["position"];
      }> = [];
      for (const thread of inventory.threads) {
        for (const note of thread.notes) {
          // GitLab command-ledger support is not qualified yet. A trusted marker
          // must not be silently interpreted as an empty ledger.
          if (
            note.authorId === target.botUserId &&
            /<!--\s*reviewrouter-ledger:v1\b/u.test(note.body)
          )
            throw new Error();
        }
        const parent = thread.notes[0]!;
        if (parent.system || parent.authorId !== target.botUserId) continue;
        const fingerprint = extractUniqueReviewFindingFingerprint(parent.body);
        if (!fingerprint) continue;
        const parentCreatedAt = timestamp(parent.createdAt);
        const parentUpdatedAt = timestamp(parent.updatedAt);
        let lastRelevantChangeAt = parentUpdatedAt;
        for (const note of thread.notes.slice(1)) {
          const changed = timestamp(note.updatedAt);
          if (changed > lastRelevantChangeAt) lastRelevantChangeAt = changed;
        }
        const threadId = thread.id;
        const parentCommentId = parent.id;
        const targetId = `rrt_${sha256(`${threadId}\n${parentCommentId}\n${fingerprint}`).slice(0, 16)}`;
        const comments = thread.notes.map((note) => ({
          id: note.id,
          authorLogin: note.authorLogin,
          body: note.body,
          createdAt: note.createdAt,
          updatedAt: note.updatedAt,
        }));
        const verifiedReplyPrefixHashes: string[] = [];
        // A previously confirmed bot acknowledgement is an expected effect.
        // Only exact trailing replies from this project's bot can be ignored;
        // a human or altered reply still changes the lifecycle witness.
        for (
          let end = thread.notes.length - 1;
          end > 0 && verifiedReplyPrefixHashes.length < 32;
          end -= 1
        ) {
          const reply = thread.notes[end]!;
          if (
            reply.system ||
            reply.authorId !== target.botUserId ||
            (reply.body !== gitLabVerifiedFixThreadReply(targetId).body &&
              reply.body !== verifiedFixThreadReply(targetId).body)
          )
            break;
          verifiedReplyPrefixHashes.push(
            reviewLifecycleThreadStateHash({
              threadId,
              comments: comments.slice(0, end),
            }),
          );
        }
        targets.push({
          targetId,
          threadId,
          markerFingerprint: fingerprint,
          threadStateHash: reviewLifecycleThreadStateHash({
            threadId,
            comments,
          }),
          ...(verifiedReplyPrefixHashes.length
            ? { verifiedReplyPrefixHashes }
            : {}),
          isResolved: parent.resolvable && parent.resolved,
          parentOwnedByIntegration: true,
          hasRelevantInteractionAfterParent:
            !parent.resolvable ||
            thread.notes.length > 1 ||
            parentUpdatedAt.getTime() !== parentCreatedAt.getTime(),
          parentCreatedAt,
          parentCommentId,
          parentBodyHash: sha256(parent.body),
          lastRelevantChangeAt,
        });
        observations.push({
          targetId,
          body: parent.body,
          parentUpdatedAt: parent.updatedAt,
          threadCommentCount: thread.notes.length,
          hasHumanReply: thread.notes
            .slice(1)
            .some((note) => !note.system && note.authorId !== target.botUserId),
          resolvable: parent.resolvable,
          position: parent.position,
        });
      }
      targets.sort(
        (a, b) =>
          a.targetId.localeCompare(b.targetId) ||
          a.threadId.localeCompare(b.threadId),
      );
      if (
        new Set(targets.map((entry) => `${entry.targetId}\n${entry.threadId}`))
          .size !== targets.length
      )
        throw new Error();
      return {
        status: LiveReviewPublicationLifecycleStatus.Available as const,
        reviewedHeadSha: head,
        commandLedgerWatermark: 0n,
        targets: Object.freeze(targets),
        observations: Object.freeze(
          observations.sort((a, b) => a.targetId.localeCompare(b.targetId)),
        ),
      };
    } catch {
      return {
        status: LiveReviewPublicationLifecycleStatus.Unavailable as const,
      };
    }
  }

  private async assertBot(target: GitLabLifecycleTarget) {
    const response = await this.request(target, "/user");
    const user = object((await boundedJson(response, 4_000_000)).value);
    if (String(user.id) !== (target.credentialUserId ?? target.botUserId))
      throw new Error();
  }

  private async readThreads(
    target: GitLabLifecycleTarget,
    iid: number,
  ): Promise<{ threads: readonly GitLabThread[]; pages: number }> {
    const threads: GitLabThread[] = [];
    const ids = new Set<string>();
    let noteCount = 0;
    let remainingBytes = 4_000_000;
    for (let page = 1; page <= 10; page++) {
      const response = await this.request(
        target,
        `/projects/${target.projectId}/merge_requests/${iid}/discussions?per_page=100&page=${page}`,
      );
      const pageBody = await boundedJson(response, remainingBytes);
      remainingBytes -= pageBody.bytes;
      const values = pageBody.value;
      if (!Array.isArray(values) || values.length > 100) throw new Error();
      for (const value of values) {
        const discussion = object(value);
        if (
          typeof discussion.id !== "string" ||
          !/^[a-f0-9]{40}$/u.test(discussion.id) ||
          ids.has(discussion.id) ||
          !Array.isArray(discussion.notes) ||
          discussion.notes.length < 1 ||
          discussion.notes.length > 1000
        )
          throw new Error();
        ids.add(discussion.id);
        const notes = discussion.notes.map(parseNote);
        noteCount += notes.length;
        if (
          noteCount > 10_000 ||
          new Set(notes.map((note) => note.id)).size !== notes.length
        )
          throw new Error();
        threads.push({ id: discussion.id, notes });
      }
      const next = response.headers.get("x-next-page")?.trim() ?? "";
      if (next && next !== String(page + 1)) throw new Error();
      if (!next && values.length < 100)
        return {
          threads: threads.sort((a, b) => a.id.localeCompare(b.id)),
          pages: page,
        };
    }
    throw new Error();
  }

  private async request(
    target: GitLabLifecycleTarget,
    path: string,
  ): Promise<Response> {
    await target.assertCurrent?.();
    const instance = target.instance ?? this.input.instance;
    const response = await fetchGitLabReadThroughThrottle(
      () =>
        instance.fetch(`${instance.apiUrl}${path}`, {
          method: "GET",
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
          headers: {
            accept: "application/json",
            ...(target.credentialMode === "bearer"
              ? { authorization: `Bearer ${target.token}` }
              : { "PRIVATE-TOKEN": target.token }),
          },
        }),
      this.input.sleep,
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error();
    }
    await target.assertCurrent?.();
    return response;
  }
}

function parseNote(value: unknown): GitLabNote {
  const note = object(value);
  const author = note.author === null ? null : object(note.author);
  if (
    !positiveId(String(note.id)) ||
    typeof note.body !== "string" ||
    note.body.length > 1_000_000 ||
    typeof note.system !== "boolean" ||
    typeof note.created_at !== "string" ||
    typeof note.updated_at !== "string" ||
    (author !== null &&
      (!positiveId(String(author.id)) ||
        typeof author.username !== "string" ||
        !author.username ||
        author.username.length > 255)) ||
    (note.resolvable !== undefined && typeof note.resolvable !== "boolean") ||
    (note.resolved !== undefined && typeof note.resolved !== "boolean") ||
    (note.resolvable === true && typeof note.resolved !== "boolean")
  )
    throw new Error();
  const createdAt = timestamp(note.created_at).toISOString(),
    updatedAt = timestamp(note.updated_at).toISOString();
  if (Date.parse(updatedAt) < Date.parse(createdAt)) throw new Error();
  return {
    id: String(note.id),
    authorId: author ? String(author.id) : null,
    authorLogin: author ? String(author.username) : null,
    body: note.body,
    createdAt,
    updatedAt,
    system: note.system,
    resolvable: note.resolvable === true,
    resolved: note.resolved === true,
    position: parsePosition(note.position),
  };
}
function parsePosition(value: unknown): GitLabNote["position"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const position = value as Record<string, unknown>;
  const validPath = (path: unknown): path is string =>
    typeof path === "string" &&
    path.length > 0 &&
    path.length <= 4096 &&
    !/[\p{Cc}]/u.test(path);
  const line = (number: unknown) =>
    typeof number === "number" && Number.isSafeInteger(number) && number > 0
      ? number
      : null;
  if (!validPath(position.old_path) || !validPath(position.new_path))
    return null;
  const oldLine = line(position.old_line),
    newLine = line(position.new_line);
  if (oldLine === null && newLine === null) return null;
  const headSha =
    typeof position.head_sha === "string" &&
    /^[a-f0-9]{40}$/u.test(position.head_sha)
      ? position.head_sha
      : null;
  return {
    oldPath: position.old_path,
    newPath: position.new_path,
    oldLine,
    newLine,
    headSha,
  };
}
function positiveId(value: string): boolean {
  return (
    /^[1-9][0-9]{0,15}$/u.test(value) && Number.isSafeInteger(Number(value))
  );
}
function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
function timestamp(value: string): Date {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error();
  return date;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error();
  return value as Record<string, unknown>;
}
async function boundedJson(
  response: Response,
  limit: number,
): Promise<{ value: unknown; bytes: number }> {
  if (!response.body) throw new Error();
  const reader = response.body.getReader(),
    decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "",
    size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit) throw new Error();
      text += decoder.decode(part.value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }
  return { value: JSON.parse(text) as unknown, bytes: size };
}
