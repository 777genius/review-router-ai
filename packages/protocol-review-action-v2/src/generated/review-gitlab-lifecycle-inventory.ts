// Generated from shared/src/review-gitlab-lifecycle-inventory.ts. Do not edit.
import {
  extractReviewLifecycleClaimV1,
  extractReviewLifecycleSeverityV1,
} from "./review-lifecycle-claim-v1";

/** The DTO is data, not authority. Callers authenticate and bound the source
 * before parsing and must recheck current SCM/authorization before effects. */
export type GitLabLifecycleThreadV1 = Readonly<{
  targetId: string;
  threadId: string;
  markerFingerprint: string;
  threadStateHash: string;
  parentCommentId: string;
  parentBodyHash: string;
  parentCreatedAt: string;
  parentUpdatedAt: string;
  body: string;
  threadCommentCount: number;
  hasHumanReply: boolean;
  resolvable: boolean;
  isResolved: boolean;
  position: Readonly<{
    oldPath: string;
    newPath: string;
    oldLine: number | null;
    newLine: number | null;
    headSha: string | null;
  }> | null;
}>;
export type GitLabLifecycleStateTargetV1 = Readonly<{
  targetId: string;
  threadId: string;
  trustedMarker: string;
  title: string;
  message: string;
  severity: "critical" | "major" | "minor" | "unknown";
  originalPath: string;
  currentPath?: string;
  originalLine?: number;
  currentLine?: number;
  parentCommentUpdatedAt: string;
  threadCommentCount: number;
  threadStateHash: string;
  disposition: "active" | "human_reply";
  viewerCanResolve: boolean;
}>;
export type GitLabLifecycleStateV1 = Readonly<{
  commandLedgerWatermark: "0";
  complete: true;
  loadedForHeadSha: string;
  targets: readonly GitLabLifecycleStateTargetV1[];
  warnings: readonly string[];
}>;
type Helpers = Readonly<{
  sha256Utf8: (value: string) => string;
  uniqueFingerprint: (body: string) => string | null;
}>;
const fail = (): never => {
  throw new Error("gitlab_lifecycle_invalid");
};
const rec = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return fail();
  return v as Record<string, unknown>;
};
const timestamp = (v: unknown): v is string => {
  if (typeof v !== "string") return false;
  const d = new Date(v);
  return Number.isFinite(d.getTime()) && d.toISOString() === v;
};
const line = (v: unknown): v is number | null =>
  v === null ||
  (typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 1_000_000);
const path = (v: unknown): v is string =>
  typeof v === "string" &&
  v.length > 0 &&
  v.length <= 4096 &&
  !v.startsWith("/") &&
  !Array.from(v).some(
    (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 || c === "\\",
  ) &&
  !v.split("/").some((p) => !p || p === "." || p === "..");

/** Exact parsing and canonical inventory fields used by the GitLab engine.
 * Callers supply their existing SHA-256 and strict unique marker parser. The
 * DTO's <=4 MB transport bound and actual SCM provenance are caller duties. */
export function normalizeGitLabLifecycleInventoryV1(
  raw: unknown,
  expectedHead: string,
  helpers: Helpers,
): Readonly<{
  threads: readonly GitLabLifecycleThreadV1[];
  state: GitLabLifecycleStateV1;
}> {
  const root = rec(raw);
  if (
    Object.keys(root).sort().join(",") !==
      "commandLedgerWatermark,protocolVersion,reviewedHeadSha,targets" ||
    root.protocolVersion !== 1 ||
    root.reviewedHeadSha !== expectedHead ||
    !/^[a-f0-9]{40}$/.test(expectedHead) ||
    root.commandLedgerWatermark !== "0" ||
    !Array.isArray(root.targets) ||
    root.targets.length > 10_000
  )
    return fail();
  const threads = root.targets
    .map((value) => {
      const r = rec(value);
      if (
        typeof r.targetId !== "string" ||
        !/^rrt_[a-f0-9]{16}$/.test(r.targetId) ||
        typeof r.threadId !== "string" ||
        !/^[a-f0-9]{40}$/.test(r.threadId) ||
        typeof r.parentCommentId !== "string" ||
        !/^[1-9][0-9]{0,15}$/.test(r.parentCommentId) ||
        typeof r.markerFingerprint !== "string" ||
        typeof r.body !== "string" ||
        r.body.length > 1_000_000 ||
        helpers.uniqueFingerprint(r.body) !== r.markerFingerprint ||
        typeof r.parentBodyHash !== "string" ||
        r.parentBodyHash !== helpers.sha256Utf8(r.body) ||
        r.targetId !==
          "rrt_" +
            helpers
              .sha256Utf8(
                r.threadId +
                  "\n" +
                  r.parentCommentId +
                  "\n" +
                  r.markerFingerprint,
              )
              .slice(0, 16) ||
        typeof r.threadStateHash !== "string" ||
        !/^[a-f0-9]{64}$/.test(r.threadStateHash) ||
        !timestamp(r.parentCreatedAt) ||
        !timestamp(r.parentUpdatedAt) ||
        r.parentUpdatedAt < r.parentCreatedAt ||
        !Number.isSafeInteger(r.threadCommentCount) ||
        Number(r.threadCommentCount) < 1 ||
        Number(r.threadCommentCount) > 1000 ||
        typeof r.hasHumanReply !== "boolean" ||
        typeof r.resolvable !== "boolean" ||
        typeof r.isResolved !== "boolean" ||
        r.parentOwnedByIntegration !== true
      )
        return fail();
      let position: GitLabLifecycleThreadV1["position"] = null;
      if (r.position !== null) {
        const pos = rec(r.position);
        if (
          !path(pos.oldPath) ||
          !path(pos.newPath) ||
          !line(pos.oldLine) ||
          !line(pos.newLine) ||
          (pos.oldLine === null && pos.newLine === null) ||
          (pos.headSha !== null &&
            (typeof pos.headSha !== "string" ||
              !/^[a-f0-9]{40}$/.test(pos.headSha)))
        )
          return fail();
        position = Object.freeze({
          oldPath: pos.oldPath,
          newPath: pos.newPath,
          oldLine: pos.oldLine,
          newLine: pos.newLine,
          headSha: pos.headSha as string | null,
        });
      }
      return Object.freeze({
        targetId: r.targetId,
        threadId: r.threadId,
        markerFingerprint: r.markerFingerprint,
        threadStateHash: r.threadStateHash,
        parentCommentId: r.parentCommentId,
        parentBodyHash: r.parentBodyHash,
        parentCreatedAt: r.parentCreatedAt,
        parentUpdatedAt: r.parentUpdatedAt,
        body: r.body,
        threadCommentCount: Number(r.threadCommentCount),
        hasHumanReply: r.hasHumanReply,
        resolvable: r.resolvable,
        isResolved: r.isResolved,
        position,
      });
    })
    .sort((a, b) =>
      a.targetId < b.targetId ? -1 : a.targetId > b.targetId ? 1 : 0,
    );
  if (
    new Set(threads.map((t) => t.targetId)).size !== threads.length ||
    new Set(threads.map((t) => t.threadId)).size !== threads.length
  )
    return fail();
  const targets: GitLabLifecycleStateTargetV1[] = [],
    warnings: string[] = [];
  for (const thread of threads) {
    if (thread.isResolved) continue;
    const claim = extractReviewLifecycleClaimV1(thread.body, null);
    const severity = extractReviewLifecycleSeverityV1(thread.body);
    const p = thread.position;
    const filePath = p?.newPath ?? p?.oldPath ?? "unknown";
    const newLine = p?.newLine ?? undefined;
    const anchored = p?.headSha === expectedHead && newLine !== undefined;
    if (p === null && !warnings.includes("gitlab_review_position_unavailable"))
      warnings.push("gitlab_review_position_unavailable");
    const originalLine = anchored ? p?.oldLine : (newLine ?? p?.oldLine);
    targets.push(
      Object.freeze({
        targetId: thread.targetId,
        threadId: thread.threadId,
        trustedMarker: thread.markerFingerprint,
        title: claim.title,
        message: claim.message,
        severity,
        originalPath: p?.oldPath ?? filePath,
        ...(p ? { currentPath: filePath } : {}),
        ...(originalLine ? { originalLine } : {}),
        ...(anchored ? { currentLine: newLine } : {}),
        parentCommentUpdatedAt: thread.parentUpdatedAt,
        threadCommentCount: thread.threadCommentCount,
        threadStateHash: thread.threadStateHash,
        disposition: thread.hasHumanReply ? "human_reply" : "active",
        viewerCanResolve: thread.resolvable && p !== null,
      }),
    );
  }
  return Object.freeze({
    threads: Object.freeze(threads),
    state: Object.freeze({
      commandLedgerWatermark: "0",
      complete: true,
      loadedForHeadSha: expectedHead,
      targets: Object.freeze(targets),
      warnings: Object.freeze(warnings),
    }),
  });
}
