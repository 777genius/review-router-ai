import type {
  ProgressPhase,
  ProgressSnapshot,
} from "../domain/review-progress";

export const githubProgressCommentMarker =
  "<!-- review-router-live-progress -->";
export const githubProgressSourceIdentityMarkerPrefix =
  "<!-- review-router-live-progress-source ";
/**
 * Hidden machine-readable counts of the snapshot (plan 2026-12-19). The
 * visible text is written for people and carries no counts, so operator tools
 * such as the hosted progress canary read this line instead of the prose.
 * Every value is an enum or a non-negative integer.
 */
export const githubProgressStateMarkerPrefix =
  "<!-- review-router-live-progress-state ";

const retryHint =
  "To try again, push a new commit or re-run the ReviewRouter check.";

export function formatGithubProgressSourceIdentityMarker(
  sourceRunId: string,
  sourceRunAttempt: string,
): string {
  if (!/^[1-9][0-9]{0,19}$/u.test(sourceRunId)) {
    throw new Error("progress_source_run_id_invalid");
  }
  if (!/^[1-9][0-9]{0,19}$/u.test(sourceRunAttempt)) {
    throw new Error("progress_source_run_attempt_invalid");
  }
  return `${githubProgressSourceIdentityMarkerPrefix}run-id=${sourceRunId} run-attempt=${sourceRunAttempt} -->`;
}

export function parseGithubProgressSourceIdentity(
  body: string,
): { readonly sourceRunId: string; readonly sourceRunAttempt: string } | null {
  const sourceLines = body
    .split(/\r?\n/u)
    .filter((line) => line.includes(githubProgressSourceIdentityMarkerPrefix));
  if (sourceLines.length === 0) return null;
  if (sourceLines.length !== 1) {
    throw new Error("progress_source_identity_marker_invalid");
  }
  const match =
    /^<!-- review-router-live-progress-source run-id=([1-9][0-9]{0,19}) run-attempt=([1-9][0-9]{0,19}) -->$/u.exec(
      sourceLines[0]!,
    );
  if (match === null) {
    throw new Error("progress_source_identity_marker_invalid");
  }
  return { sourceRunId: match[1]!, sourceRunAttempt: match[2]! };
}

/**
 * The live progress comment, written for anyone reading the pull request.
 * While the review runs it shows a step and a bar. At the end the worker
 * writes the terminal text and then deletes the comment, so only the review
 * results stay; the terminal text remains only when GitHub refuses the DELETE
 * or no outcome notice could be posted (see github-review-outcome-notice).
 */
export function formatGithubProgressComment(
  snapshot: ProgressSnapshot,
): string {
  return [
    githubProgressCommentMarker,
    ...(snapshot.sourceIdentity === undefined
      ? []
      : [
          formatGithubProgressSourceIdentityMarker(
            snapshot.sourceIdentity.sourceRunId,
            snapshot.sourceIdentity.sourceRunAttempt,
          ),
        ]),
    formatGithubProgressStateMarker(snapshot),
    ...(snapshot.publicationChecking === true && snapshot.phase !== "terminal"
      ? ["**Review incomplete.** Publication status is not yet confirmed."]
      : snapshot.phase === "terminal"
        ? terminalLines(snapshot)
        : runningLines(snapshot, snapshot.phase)),
  ].join("\n");
}

type RunningPhase = Exclude<ProgressPhase, "terminal">;

function runningLines(
  snapshot: ProgressSnapshot,
  phase: RunningPhase,
): string[] {
  const percent = stepPercent(snapshot, phase);
  return [
    "**ReviewRouter is reviewing this pull request**",
    "",
    `\`${progressBar(percent)}\` ${percent}% - ${stepLabel(phase)}`,
    "",
    "This comment updates by itself while the review runs.",
  ];
}

function terminalLines(snapshot: ProgressSnapshot): string[] {
  switch (snapshot.terminal) {
    case "complete":
    case "none":
      // The summary and inline comments carry the result; repeating counts
      // here would only compete with them.
      return [
        "**ReviewRouter:** Review finished. See the review summary and any comments on the code.",
      ];
    case "complete_with_gaps":
      return [
        "**ReviewRouter: the review is not complete**",
        "",
        "Part of the review could not be finished or checked, so some changes may have no comments. The review summary explains what is missing.",
        ...skippedFilesLines(snapshot),
        "",
        retryHint,
      ];
    case "failed":
      return [
        "**ReviewRouter: the review failed**",
        "",
        "Something went wrong and the review could not finish.",
        "",
        retryHint,
      ];
    case "cancelled":
      return [
        "**ReviewRouter: the review was cancelled**",
        "",
        "The review was stopped before it finished.",
        "",
        retryHint,
      ];
    case "superseded":
      return [
        "**ReviewRouter: this review was replaced**",
        "",
        "A newer review of this pull request took its place, so there is nothing to do here.",
      ];
  }
}

function skippedFilesLines(snapshot: ProgressSnapshot): string[] {
  if (!snapshot.fileCoverage.valid) return [];
  const skipped =
    snapshot.fileCoverage.uncovered + snapshot.fileCoverage.excluded;
  if (skipped === 0) return [];
  return [
    "",
    // Excluded files can be left out on purpose (configuration, binary or
    // unavailable files), so say only that they were not part of the review.
    skipped === 1
      ? "1 changed file was not part of this review."
      : `${skipped} changed files were not part of this review.`,
  ];
}

/**
 * The bar follows the review's steps, and while it reviews, the share of
 * required parts that are settled. It is not a time estimate: one part can take
 * most of the review, so the bar may rest on a step for a while.
 */
function stepPercent(snapshot: ProgressSnapshot, phase: RunningPhase): number {
  switch (phase) {
    case "preparing":
      return 10;
    case "reviewing": {
      const { requiredTotal } = snapshot.counts;
      if (requiredTotal === 0) return 20;
      const settled = Math.min(
        requiredTotal,
        snapshot.counts.requiredCompleted +
          snapshot.counts.requiredExhausted +
          snapshot.counts.requiredCancelled,
      );
      return 20 + Math.floor((settled / requiredTotal) * 50);
    }
    case "assembling":
      return 80;
    case "publishing":
      return 90;
  }
}

function stepLabel(phase: RunningPhase): string {
  return {
    preparing: "Getting ready",
    reviewing: "Reviewing the changes",
    assembling: "Putting the findings together",
    publishing: "Posting the results",
  }[phase];
}

/**
 * Counts for tools, with the meaning the comment's visible counts used to
 * have. A review the server covered counts only the parts that covered it: an
 * ordered fallback completes once one reviewer covers the review, and a part
 * that did not finish there (an optional part, or a reviewer that another one
 * covered, plans 67 and 69) left no gap.
 */
function formatGithubProgressStateMarker(snapshot: ProgressSnapshot): string {
  const { counts } = snapshot;
  const covered =
    snapshot.phase === "terminal" &&
    (snapshot.terminal === "complete" ||
      (snapshot.terminal === "complete_with_gaps" &&
        snapshot.requiredCoverageComplete === true));
  const partsTotal = covered ? counts.requiredCompleted : counts.requiredTotal;
  const fields = [
    `phase=${snapshot.phase}`,
    `terminal=${snapshot.terminal}`,
    `parts=${counts.requiredCompleted}/${partsTotal}`,
    `unfinished=${covered ? 0 : counts.exhausted}`,
    `retrying=${counts.retrying}`,
    `recovered=${counts.recovered}`,
    ...(snapshot.fileCoverage.valid
      ? [
          `files=${snapshot.fileCoverage.covered}/${snapshot.fileCoverage.total}`,
          `unassigned=${snapshot.fileCoverage.uncovered}`,
          `excluded=${snapshot.fileCoverage.excluded}`,
        ]
      : []),
  ];
  return `${githubProgressStateMarkerPrefix}${fields.join(" ")} -->`;
}

/**
 * Plan 88: the progress comment while the review's GitHub Actions job is
 * still queued without a runner. The review's own progress replaces it once
 * the job starts, and the not-started notice replaces it when the wait ends.
 */
export function formatGithubProgressWaitingForRunnerComment(input: {
  readonly headSha: string;
  readonly queuedSince: string;
  readonly queuedUntil: string;
}): string {
  const waitMinutes = Math.round(
    (Date.parse(input.queuedUntil) - Date.parse(input.queuedSince)) / 60_000,
  );
  if (!Number.isSafeInteger(waitMinutes) || waitMinutes < 1) {
    throw new Error("progress_start_notice_window_invalid");
  }
  return [
    githubProgressCommentMarker,
    "**ReviewRouter is waiting to start**",
    "",
    `The review of commit \`${shortHeadSha(input.headSha)}\` is waiting for GitHub Actions to give it a runner. It starts by itself as soon as one is free. If it has not started within about ${waitMinutes} minutes of being requested, it will not run, and this comment will say so.`,
  ].join("\n");
}

/**
 * Plan 88: the progress comment of a review whose run never reached
 * ReviewRouter, either because GitHub gave its job no runner or because the
 * job got one too late or stopped before it checked in. The next review
 * replaces it.
 */
export function formatGithubProgressNotStartedComment(input: {
  readonly headSha: string;
  readonly waitedMinutes: number;
  readonly runnerAssigned: boolean;
  readonly runUrl: string;
}): string {
  if (!Number.isSafeInteger(input.waitedMinutes) || input.waitedMinutes < 1) {
    throw new Error("progress_start_notice_minutes_invalid");
  }
  if (!/^https:\/\/github\.com\/[^\s()]+$/u.test(input.runUrl)) {
    throw new Error("progress_start_notice_run_url_invalid");
  }
  const cause = input.runnerAssigned
    ? `the review job did not reach ReviewRouter within ${input.waitedMinutes} minutes.`
    : `GitHub Actions did not give the review job a runner within ${input.waitedMinutes} minutes.`;
  return [
    githubProgressCommentMarker,
    "**ReviewRouter: the review did not start**",
    "",
    `The review of commit \`${shortHeadSha(input.headSha)}\` did not start because ${cause}`,
    "",
    `To try again, push a new commit or re-run [the ReviewRouter run](${input.runUrl}).`,
  ].join("\n");
}

function shortHeadSha(headSha: string): string {
  if (!/^[0-9a-f]{40}$/iu.test(headSha)) {
    throw new Error("progress_start_notice_head_invalid");
  }
  return headSha.slice(0, 12);
}

function progressBar(percent: number): string {
  const filled = Math.floor(percent / 10);
  return `[${"■".repeat(filled)}${"□".repeat(10 - filled)}]`;
}
