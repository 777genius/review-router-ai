import { describe, expect, it } from "vitest";
import {
  executionStateTerminal,
  terminalSnapshot,
} from "./review-progress-terminal-policy";

const now = new Date("2026-08-12T12:00:00.000Z");

describe("Review progress terminal policy", () => {
  it("removes the checking flag when the confirmed outcome arrives", () => {
    expect(
      terminalSnapshot(
        {
          schemaVersion: 1,
          publicationChecking: true,
          counts: {
            requiredCompleted: 0,
            requiredTotal: 1,
            requiredExhausted: 1,
            requiredCancelled: 0,
          },
        },
        "complete_with_gaps",
        now,
      ),
    ).not.toHaveProperty("publicationChecking");
  });
  it("preserves explicit settlement precedence", () => {
    expect(executionStateTerminal("completed", "succeeded", "complete")).toBe(
      "complete",
    );
    expect(executionStateTerminal("partial", "succeeded", "complete")).toBe(
      "complete_with_gaps",
    );
    expect(executionStateTerminal("completed", "failed", "complete")).toBe(
      "failed",
    );
    expect(
      executionStateTerminal("completed", "superseded", "incomplete"),
    ).toBe("superseded");
    expect(
      executionStateTerminal("running", "succeeded", "complete"),
    ).toBeNull();
  });

  it("ends incomplete whenever the published review is incomplete", () => {
    // Unverified native spans: every part finished, the summary says incomplete.
    expect(executionStateTerminal("completed", "succeeded", "incomplete")).toBe(
      "complete_with_gaps",
    );
    // Exhausted required parts: the execution itself is partial.
    expect(executionStateTerminal("partial", "succeeded", "incomplete")).toBe(
      "complete_with_gaps",
    );
  });

  it("accepts an incomplete outcome with every required part finished", () => {
    const snapshot = {
      schemaVersion: 1,
      counts: {
        requiredCompleted: 2,
        requiredTotal: 2,
        requiredExhausted: 0,
        requiredCancelled: 0,
      },
    };
    expect(terminalSnapshot(snapshot, "complete_with_gaps", now)).toMatchObject(
      { terminal: "complete_with_gaps" },
    );
  });

  it("preserves the original terminal snapshot projection", () => {
    const snapshot = {
      schemaVersion: 1,
      phase: "publishing",
      counts: {
        requiredCompleted: 1,
        requiredTotal: 1,
        requiredExhausted: 0,
        requiredCancelled: 0,
      },
    };
    expect(terminalSnapshot(snapshot, "complete", now)).toEqual({
      ...snapshot,
      phase: "terminal",
      terminal: "complete",
      updatedAt: now.toISOString(),
    });
  });

  it("rejects inconsistent complete required counts", () => {
    expect(() =>
      terminalSnapshot(
        {
          schemaVersion: 1,
          counts: {
            requiredCompleted: 0,
            requiredTotal: 1,
            requiredExhausted: 0,
            requiredCancelled: 0,
          },
        },
        "complete",
        now,
      ),
    ).toThrow("review_progress_complete_outcome_inconsistent");
  });

  it.each([
    { name: "later reviewers were not needed", cancelled: 2, exhausted: 0 },
    { name: "an earlier reviewer failed", cancelled: 0, exhausted: 1 },
  ])("completes an ordered fallback when $name", ({ cancelled, exhausted }) => {
    // The execution's coverage verdict owns completeness (plan 67).
    const snapshot = {
      schemaVersion: 1,
      counts: {
        requiredCompleted: 1,
        requiredTotal: 1 + cancelled + exhausted,
        requiredExhausted: exhausted,
        requiredCancelled: cancelled,
      },
    };
    expect(terminalSnapshot(snapshot, "complete", now)).toMatchObject({
      phase: "terminal",
      terminal: "complete",
    });
  });

  it("rejects over-total required settlements before partial-outcome checks", () => {
    for (const gaps of [
      { requiredExhausted: 1, requiredCancelled: 0 },
      { requiredExhausted: 0, requiredCancelled: 1 },
    ]) {
      expect(() =>
        terminalSnapshot(
          {
            schemaVersion: 1,
            counts: {
              requiredCompleted: 1,
              requiredTotal: 1,
              ...gaps,
            },
          },
          "complete_with_gaps",
          now,
        ),
      ).toThrow("review_progress_snapshot_invalid");
    }
  });

  it("rejects an incomplete outcome with unsettled required parts", () => {
    expect(() =>
      terminalSnapshot(
        {
          schemaVersion: 1,
          counts: {
            requiredCompleted: 1,
            requiredTotal: 2,
            requiredExhausted: 0,
            requiredCancelled: 0,
          },
        },
        "complete_with_gaps",
        now,
      ),
    ).toThrow("review_progress_partial_outcome_inconsistent");
  });

  it("rejects required gap counts exceeding the declared total", () => {
    expect(() =>
      terminalSnapshot(
        {
          schemaVersion: 1,
          counts: {
            requiredCompleted: 0,
            requiredTotal: 1,
            requiredExhausted: 1,
            requiredCancelled: 1,
          },
        },
        "complete_with_gaps",
        now,
      ),
    ).toThrow("review_progress_snapshot_invalid");
  });

  it("accepts a genuine partially completed required outcome", () => {
    const snapshot = {
      schemaVersion: 1,
      counts: {
        requiredCompleted: 1,
        requiredTotal: 2,
        requiredExhausted: 1,
        requiredCancelled: 0,
      },
    };
    const actual = terminalSnapshot(snapshot, "complete_with_gaps", now);
    expect(actual).toMatchObject({
      ...snapshot,
      phase: "terminal",
      terminal: "complete_with_gaps",
    });
  });
});
