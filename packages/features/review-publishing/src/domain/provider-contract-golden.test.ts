import { describe, expect, it } from "vitest";
import type { ReviewFinding } from "./review-publication";
import { renderFindingsSummaryMarkdown } from "./review-publication-summary";

const findings: readonly ReviewFinding[] = [
  {
    fingerprint: "fp-1",
    severity: "major",
    title: "Reject unowned route",
    body: "The handler accepts a workspace without an ownership check.",
    location: { filePath: "src/app.ts", newLine: 12 },
  },
];

const target = (provider: "github" | "gitlab") => ({
  provider,
  repositoryExternalId: "repo-1",
  repositoryFullName: "acme/platform",
  changeRequestExternalId: "7",
  headSha: "a".repeat(40),
  baseSha: "b".repeat(40),
});

describe("SCM provider contract golden", () => {
  it("keeps the findings summary identical per provider", () => {
    expect(
      renderFindingsSummaryMarkdown({
        language: "en",
        findings,
        target: target("github"),
        reviewState: "complete",
      }),
    ).toMatchInlineSnapshot(`
      "🟠 **1 major finding**

      **Merge risk: Moderate · Level 3 of 5** · reviewed commit \`aaaaaaaaaaaa\`
      <sub>Why this level: 1 major finding; complete change statistics unavailable.</sub>

      **Security risk: Insufficient evidence**
      This review has no location-backed security finding to support a rating.

      **[major] Reject unowned route**
      [src/app.ts:12](<https://github.com/acme/platform/blob/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/src/app.ts#L12>)

      The handler accepts a workspace without an ownership check.

      <details>
      <summary>Details</summary>

      The handler accepts a workspace without an ownership check.

      </details>"
    `);
    expect(
      renderFindingsSummaryMarkdown({
        language: "en",
        findings,
        target: target("gitlab"),
        reviewState: "complete",
      }),
    ).toMatchInlineSnapshot(`
      "🟠 **1 major finding**

      **Merge risk: Moderate · Level 3 of 5** · reviewed commit \`aaaaaaaaaaaa\`
      <sub>Why this level: 1 major finding; complete change statistics unavailable.</sub>

      **Security risk: Insufficient evidence**
      This review has no location-backed security finding to support a rating.

      **[major] Reject unowned route**
      \`src/app.ts:12\`

      The handler accepts a workspace without an ownership check.

      <details>
      <summary>Details</summary>

      The handler accepts a workspace without an ownership check.

      </details>"
    `);
  });
});
