import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extractUniqueReviewFindingFingerprint } from "../../../features/review-publishing/src/v2/domain/review-finding-marker";
import { normalizeGitLabLifecycleInventoryV1 } from "../review-gitlab-lifecycle-inventory";

const sha = (value: string) =>
  createHash("sha256").update(value, "utf8").digest("hex");
const helpers = {
  sha256Utf8: sha,
  uniqueFingerprint: extractUniqueReviewFindingFingerprint,
};
const fixture = JSON.parse(
  readFileSync(
    new URL(
      "./fixtures/review-gitlab-lifecycle-inventory-v1.golden.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as {
  head: string;
  cases: readonly {
    name: string;
    input: unknown;
    expectedState: unknown;
    expectedCanonicalJson: string;
    expectedSha256: string;
  }[];
};
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const row = value as Record<string, unknown>;
  return (
    "{" +
    Object.keys(row)
      .sort()
      .map((key) => JSON.stringify(key) + ":" + canonical(row[key]))
      .join(",") +
    "}"
  );
}
describe("GitLab lifecycle inventory V1", () => {
  it.each(fixture.cases)(
    "matches independently specified $name state and canonical bytes",
    ({ input, expectedState, expectedCanonicalJson, expectedSha256 }) => {
      const result = normalizeGitLabLifecycleInventoryV1(
        input,
        fixture.head,
        helpers,
      );
      expect(result.state).toEqual(expectedState);
      expect(canonical(result.state)).toBe(expectedCanonicalJson);
      expect(sha(expectedCanonicalJson)).toBe(expectedSha256);
    },
  );
  it("rejects wrong head, duplicate identities, malformed markers and bad source bindings", () => {
    const base = structuredClone(
      fixture.cases.find((c) => c.name === "current")!.input,
    ) as { reviewedHeadSha: string; targets: Record<string, unknown>[] };
    const reject = (input: unknown) =>
      expect(() =>
        normalizeGitLabLifecycleInventoryV1(input, fixture.head, helpers),
      ).toThrow("gitlab_lifecycle_invalid");
    reject({ ...base, reviewedHeadSha: "9".repeat(40) });
    reject({ ...base, targets: [base.targets[0], base.targets[0]] });
    reject({
      ...base,
      targets: [{ ...base.targets[0], parentOwnedByIntegration: false }],
    });
    reject({
      ...base,
      targets: [{ ...base.targets[0], parentBodyHash: "0".repeat(64) }],
    });
    reject({
      ...base,
      targets: [
        {
          ...base.targets[0],
          body: String(base.targets[0]!.body) + " review-router-finding:broken",
        },
      ],
    });
    reject({
      ...base,
      targets: [
        {
          ...base.targets[0],
          position: {
            ...(base.targets[0]!.position as object),
            newPath: "../escape",
          },
        },
      ],
    });
  });
});
