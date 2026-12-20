import { describe, expect, it } from "vitest";
import {
  assessMergeRisk,
  classifySensitivePath,
  formatMergeRiskReason,
  mergeRiskLabel,
  type MergeRiskInput,
} from "./review-merge-risk";

const none = { critical: 0, major: 0, minor: 0, info: 0 };
const small = { changedFiles: 2, changedLines: 20, paths: ["src/a.ts"] };
const score = (input: MergeRiskInput) => assessMergeRisk(input).score;

describe("assessMergeRisk", () => {
  it("scores a clean small change as minimal risk with positive reasons", () => {
    const result = assessMergeRisk({
      findings: none,
      reviewState: "complete",
      change: small,
    });
    expect(result).toMatchObject({ score: 5, level: "minimal" });
    expect(result.reasons.map(formatMergeRiskReason)).toEqual([
      "no critical or major findings",
      "small change (20 lines)",
    ]);
    expect(mergeRiskLabel(result.score)).toBe("Minimal merge risk");
  });

  it("never lets a critical finding look mergeable", () => {
    expect(score({ findings: { ...none, critical: 1 }, change: small })).toBe(
      1,
    );
  });

  it("caps an incomplete review at moderate risk even without findings", () => {
    const result = assessMergeRisk({
      findings: none,
      reviewState: "incomplete",
      change: small,
    });
    expect(result.score).toBe(3);
    expect(result.reasons[0]).toEqual({ code: "review_incomplete" });
    expect(result.reasons).not.toContainEqual({ code: "no_blocking_findings" });
  });

  it("combines severity, sensitive paths and size into the score", () => {
    expect(score({ findings: { ...none, major: 1 }, change: small })).toBe(3);
    expect(
      score({
        findings: { ...none, major: 1 },
        change: { ...small, paths: ["src/auth/session-guard.ts"] },
      }),
    ).toBe(2);
    expect(
      score({
        findings: { ...none, major: 2, minor: 5 },
        change: {
          changedFiles: 40,
          changedLines: 2_400,
          paths: ["db/migrations/001.sql"],
        },
      }),
    ).toBe(1);
    // Minor and informational findings alone stay low risk.
    expect(score({ findings: { ...none, minor: 9, info: 4 } })).toBe(4);
  });

  it("reports at most three reasons, heaviest first", () => {
    const result = assessMergeRisk({
      findings: { ...none, major: 1, minor: 1 },
      reviewState: "incomplete",
      change: {
        changedFiles: 3,
        changedLines: 1_500,
        paths: [".github/workflows/ci.yml", "pnpm-lock.yaml", "src/billing.ts"],
      },
      priorFindings: { fixesVerified: 0, unverified: 1, confirmedOpen: 2 },
    });
    expect(result.reasons.map((reason) => reason.code)).toEqual([
      "major_findings",
      "sensitive_paths",
      "review_incomplete",
    ]);
    expect(formatMergeRiskReason(result.reasons[1]!)).toBe(
      "touches payments, CI configuration and dependency lockfiles",
    );
  });

  it("counts open previous findings and treats unmeasured diffs as sizable", () => {
    expect(
      score({
        findings: none,
        priorFindings: { fixesVerified: 1, unverified: 0, confirmedOpen: 1 },
      }),
    ).toBe(4);
    const partial = assessMergeRisk({
      findings: none,
      change: { changedFiles: 3, changedLines: 10, partial: true, paths: [] },
    });
    expect(partial.score).toBe(4);
    expect(formatMergeRiskReason(partial.reasons[0]!)).toBe(
      "sizable change: 3 files, some diffs too large to measure",
    );
  });

  it("rejects malformed counts instead of guessing", () => {
    expect(() => assessMergeRisk({ findings: { ...none, major: -1 } })).toThrow(
      "merge_risk_input_invalid",
    );
    expect(() =>
      assessMergeRisk({
        findings: none,
        change: { ...small, changedLines: 1.5 },
      }),
    ).toThrow("merge_risk_input_invalid");
  });
});

describe("classifySensitivePath", () => {
  it.each([
    ["apps/api/src/auth/github-oauth.ts", ["auth"]],
    ["src/middleware/authGuard.ts", ["auth"]],
    ["prisma/migrations/20261220_init/migration.sql", ["migrations"]],
    ["packages/db/prisma/schema.prisma", ["migrations"]],
    ["services/billing/stripe-webhook.ts", ["payments"]],
    ["deploy/.env.production", ["secrets"]],
    ["certs/server.pem", ["secrets"]],
    [".github/workflows/release.yml", ["ci"]],
    [".gitlab-ci.yml", ["ci"]],
    ["apps/web/package-lock.json", ["lockfile"]],
    ["Cargo.lock", ["lockfile"]],
  ])("classifies %s", (path, areas) => {
    expect(classifySensitivePath(path)).toEqual(areas);
  });

  it.each([
    "src/author.ts",
    "docs/authoring-guide.md",
    "src/keyboard.ts",
    "src/migration-notes-renderer.ts",
    "src/components/Button.tsx",
  ])("does not flag %s", (path) => {
    expect(classifySensitivePath(path)).toEqual([]);
  });
});
