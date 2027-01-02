import { describe, expect, it } from "vitest";
import {
  computeProgressSnapshot,
  type ProgressSnapshot,
  type ReviewSlotProgressInput,
} from "../domain/review-progress";
import {
  formatGithubProgressComment,
  formatGithubProgressNotStartedComment,
  formatGithubProgressWaitingForRunnerComment,
  githubProgressCommentMarker,
  parseGithubProgressSourceIdentity,
} from "./github-progress-comment";

const sourceMarker =
  "<!-- review-router-live-progress-source run-id=700001 run-attempt=1 -->";

// Technical wording the owner removed from the comment (plan 2026-12-19).
const removedTechnicalText = [
  "Phase:",
  "Files fully reviewed",
  "Files not assigned",
  "Files skipped (unavailable or excluded)",
  "Parts not needed",
  "Parts that could not be finished",
  "Parts being retried",
  "How progress is measured",
  "best effort",
  "Started:",
  "Last update",
  "UTC",
  "<details>",
];

function snapshot(
  input: Partial<Parameters<typeof computeProgressSnapshot>[0]> & {
    readonly slots: readonly ReviewSlotProgressInput[];
  },
): ProgressSnapshot {
  return computeProgressSnapshot({
    generation: 1,
    sourceIdentity: { sourceRunId: "700001", sourceRunAttempt: "1" },
    phase: "reviewing",
    terminal: "none",
    startedAt: "2026-08-12T16:58:00.000Z",
    updatedAt: "2026-08-12T17:00:00.000Z",
    ...input,
  });
}

function visibleText(comment: string): string {
  return comment
    .split("\n")
    .filter((line) => !line.startsWith("<!--"))
    .join("\n");
}

const settledFallback = snapshot({
  phase: "assembling",
  slots: [
    { slotId: "first-1", required: true, state: "exhausted" },
    { slotId: "second-1", required: true, state: "accepted" },
    { slotId: "second-2", required: true, state: "accepted" },
    { slotId: "third-1", required: true, state: "cancelled" },
  ],
  assignmentManifest: {
    paths: [
      {
        pathId: "opaque",
        disposition: "reviewable",
        requiredCoveringSlotIds: ["second-1"],
      },
      // Two files no part was assigned to.
      {
        pathId: "lost-1",
        disposition: "reviewable",
        requiredCoveringSlotIds: [],
      },
      {
        pathId: "lost-2",
        disposition: "reviewable",
        requiredCoveringSlotIds: [],
      },
    ],
    uncoveredCount: 2,
    excludedCount: 1,
  },
});

describe("formatGithubProgressComment", () => {
  it("shows only a fixed nonterminal status while incomplete publication is checked", () => {
    const body = formatGithubProgressComment({
      ...settledFallback,
      publicationChecking: true,
    });
    expect(visibleText(body)).toBe(
      "**Review incomplete.** Publication status is not yet confirmed.",
    );
    expect(body).toContain("phase=assembling terminal=none");
  });
  it("renders a running single-part review with a step bar", () => {
    expect(
      formatGithubProgressComment(
        snapshot({
          slots: [{ slotId: "only", required: true, state: "running" }],
        }),
      ),
    ).toBe(
      [
        githubProgressCommentMarker,
        sourceMarker,
        "<!-- review-router-live-progress-state phase=reviewing terminal=none parts=0/1 unfinished=0 retrying=0 recovered=0 -->",
        "**ReviewRouter is reviewing this pull request**",
        "",
        "`[■■□□□□□□□□]` 20% - Reviewing the changes",
        "",
        "This comment updates by itself while the review runs.",
      ].join("\n"),
    );
  });

  it("moves the bar through every step and with settled parts", () => {
    const bar = (
      phase: ProgressSnapshot["phase"],
      states: ReviewSlotProgressInput["state"][],
    ) =>
      visibleText(
        formatGithubProgressComment(
          snapshot({
            phase,
            slots: states.map((state, index) => ({
              slotId: `part-${index}`,
              required: true,
              state,
            })),
          }),
        ),
      )
        .match(/`\[[■□]{10}\]` (\d+)% - (.+)/u)
        ?.slice(1);
    expect(bar("preparing", ["pending"])).toEqual(["10", "Getting ready"]);
    expect(
      bar("reviewing", ["accepted", "running", "pending", "pending"]),
    ).toEqual(["32", "Reviewing the changes"]);
    // A part that will not finish is settled: the bar does not wait for it.
    expect(bar("reviewing", ["accepted", "exhausted"])).toEqual([
      "70",
      "Reviewing the changes",
    ]);
    expect(bar("assembling", ["accepted"])).toEqual([
      "80",
      "Putting the findings together",
    ]);
    expect(bar("publishing", ["accepted"])).toEqual([
      "90",
      "Posting the results",
    ]);
    // No required parts yet: the review step starts at its floor.
    expect(bar("reviewing", [])).toEqual(["20", "Reviewing the changes"]);
  });

  it("never fills the bar before the review has ended", () => {
    const settled: ReviewSlotProgressInput["state"][] = [
      "accepted",
      "exhausted",
      "cancelled",
    ];
    for (const phase of [
      "preparing",
      "reviewing",
      "assembling",
      "publishing",
    ] as const) {
      const comment = formatGithubProgressComment(
        snapshot({
          phase,
          slots: settled.map((state, index) => ({
            slotId: `part-${index}`,
            required: true,
            state,
          })),
        }),
      );
      expect(comment).not.toContain("100%");
      expect(comment).not.toContain("[■■■■■■■■■■]");
    }
  });

  it("ends a complete review with one short line and no numbers", () => {
    const comment = formatGithubProgressComment({
      ...settledFallback,
      phase: "terminal",
      terminal: "complete",
    });
    expect(visibleText(comment)).toBe(
      "**ReviewRouter:** Review finished. See the review summary and any comments on the code.",
    );
    expect(visibleText(comment)).not.toMatch(/\d/u);
  });

  it("explains each unusual ending in plain words", () => {
    const ending = (
      terminal: ProgressSnapshot["terminal"],
      extra: Partial<ProgressSnapshot> = {},
    ) =>
      visibleText(
        formatGithubProgressComment({
          ...settledFallback,
          phase: "terminal",
          terminal,
          ...extra,
        }),
      );
    const incomplete = ending("complete_with_gaps");
    expect(incomplete).toContain("the review is not complete");
    expect(incomplete).toContain(
      "The review summary explains what is missing.",
    );
    expect(incomplete).toContain(
      "3 changed files were not part of this review.",
    );
    expect(incomplete).toContain("push a new commit or re-run");
    expect(ending("failed")).toContain("the review failed");
    expect(ending("failed")).toContain("push a new commit or re-run");
    expect(ending("cancelled")).toContain("stopped before it finished");
    expect(ending("superseded")).toContain(
      "A newer review of this pull request",
    );
    expect(ending("superseded")).not.toContain("re-run");

    // The skipped-file sentence appears only when a file was skipped.
    const noSkips = ending("complete_with_gaps", {
      fileCoverage: {
        valid: true,
        total: 1,
        covered: 1,
        uncovered: 0,
        excluded: 0,
      },
    });
    expect(noSkips).not.toContain("not part of this review");
    expect(
      ending("complete_with_gaps", {
        fileCoverage: {
          valid: true,
          total: 1,
          covered: 0,
          uncovered: 1,
          excluded: 0,
        },
      }),
    ).toContain("1 changed file was not part of this review.");
  });

  it("never shows the removed technical text in any state", () => {
    const states: ProgressSnapshot[] = [
      { ...settledFallback, phase: "preparing" },
      { ...settledFallback, phase: "reviewing" },
      settledFallback,
      { ...settledFallback, phase: "publishing" },
      ...(
        [
          "complete",
          "complete_with_gaps",
          "failed",
          "cancelled",
          "superseded",
        ] as const
      ).map((terminal) => ({
        ...settledFallback,
        phase: "terminal" as const,
        terminal,
      })),
    ];
    for (const state of states) {
      const comment = visibleText(formatGithubProgressComment(state));
      for (const text of removedTechnicalText) {
        expect(comment).not.toContain(text);
      }
      expect(comment).not.toContain("—");
      expect(comment).not.toContain("opaque");
    }
  });

  it("keeps the functional markers and hidden counts tools rely on", () => {
    const comment = formatGithubProgressComment({
      ...settledFallback,
      phase: "terminal",
      terminal: "complete_with_gaps",
      requiredCoverageComplete: true,
    });
    const lines = comment.split("\n");
    expect(lines[0]).toBe(githubProgressCommentMarker);
    expect(comment.split(githubProgressCommentMarker)).toHaveLength(2);
    expect(parseGithubProgressSourceIdentity(comment)).toEqual({
      sourceRunId: "700001",
      sourceRunAttempt: "1",
    });
    // A covered review counts only the parts it needed (plans 67 and 69).
    expect(lines[2]).toBe(
      "<!-- review-router-live-progress-state phase=terminal terminal=complete_with_gaps parts=2/2 unfinished=0 retrying=0 recovered=0 files=1/3 unassigned=2 excluded=1 -->",
    );
    // Without the server's coverage fact the same counts are real gaps.
    expect(
      formatGithubProgressComment({
        ...settledFallback,
        phase: "terminal",
        terminal: "complete_with_gaps",
      }),
    ).toContain("parts=2/4 unfinished=1 ");
  });

  it("keeps legacy snapshots identity-less and rejects marker injection", () => {
    const legacy = computeProgressSnapshot({
      generation: 1,
      phase: "reviewing",
      terminal: "none",
      updatedAt: "2026-08-12T17:00:00Z",
      slots: [],
    });
    expect(formatGithubProgressComment(legacy)).not.toContain(
      "review-router-live-progress-source",
    );
    expect(() =>
      computeProgressSnapshot({
        generation: 1,
        phase: "reviewing",
        terminal: "none",
        updatedAt: "2026-08-12T17:00:00Z",
        slots: [],
        sourceIdentity: {
          sourceRunId: "7 --> hostile",
          sourceRunAttempt: "1",
        },
      }),
    ).toThrow("progress_source_run_id_invalid");
  });

  it("parses only one exact canonical source marker", () => {
    expect(
      parseGithubProgressSourceIdentity(
        `${githubProgressCommentMarker}\n<!-- review-router-live-progress-source run-id=700001 run-attempt=2 -->`,
      ),
    ).toEqual({ sourceRunId: "700001", sourceRunAttempt: "2" });
    expect(parseGithubProgressSourceIdentity(githubProgressCommentMarker)).toBe(
      null,
    );
    expect(() =>
      parseGithubProgressSourceIdentity(
        "<!-- review-router-live-progress-source run-id=0700001 run-attempt=2 -->",
      ),
    ).toThrow("progress_source_identity_marker_invalid");
    expect(() =>
      parseGithubProgressSourceIdentity(
        "<!-- review-router-live-progress-source run-id=700001 run-attempt=2 -->\n<!-- review-router-live-progress-source run-id=700001 run-attempt=3 -->",
      ),
    ).toThrow("progress_source_identity_marker_invalid");
  });
});

describe("start notices in the progress comment (plan 88)", () => {
  it("keeps the progress marker and explains the wait without clock times", () => {
    const waiting = formatGithubProgressWaitingForRunnerComment({
      headSha: "c".repeat(40),
      queuedSince: "2026-11-21T13:28:24.000Z",
      queuedUntil: "2026-11-21T14:58:24.000Z",
    });
    const notStarted = formatGithubProgressNotStartedComment({
      headSha: "c".repeat(40),
      waitedMinutes: 90,
      runnerAssigned: false,
      runUrl: "https://github.com/777genius/social-monitor/actions/runs/701",
    });
    const notReached = formatGithubProgressNotStartedComment({
      headSha: "c".repeat(40),
      waitedMinutes: 30,
      runnerAssigned: true,
      runUrl: "https://github.com/777genius/social-monitor/actions/runs/701",
    });
    for (const comment of [waiting, notStarted, notReached]) {
      expect(comment.split("\n")[0]).toBe(githubProgressCommentMarker);
      expect(parseGithubProgressSourceIdentity(comment)).toBeNull();
      expect(comment).not.toContain("UTC");
      expect(comment).not.toContain("Phase:");
    }
    expect(waiting).toContain(
      "is waiting for GitHub Actions to give it a runner",
    );
    expect(waiting).toContain("within about 90 minutes of being requested");
    expect(notReached).toContain(
      "the review job did not reach ReviewRouter within 30 minutes.",
    );
    expect(notReached).not.toContain("runner within");
    expect(notStarted).toContain("the review did not start");
    expect(notStarted).toContain("a runner within 90 minutes");
    expect(notStarted).toContain(
      "re-run [the ReviewRouter run](https://github.com/777genius/social-monitor/actions/runs/701)",
    );
    expect(() =>
      formatGithubProgressWaitingForRunnerComment({
        headSha: "c".repeat(40),
        queuedSince: "2026-11-21T13:28:24.000Z",
        queuedUntil: "2026-11-21T13:28:24.000Z",
      }),
    ).toThrow("progress_start_notice_window_invalid");
  });
});
