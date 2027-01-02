import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import fixture from "./fixtures/review-lifecycle-claim-v1.golden.json";
import { extractReviewLifecycleClaimV1 } from "../review-lifecycle-claim-v1";
import { extractReviewLifecycleClaimV1 as generatedClaim } from "../../../protocol-review-action-v2/src/generated/review-lifecycle-claim-v1";
import { lifecycleVerificationContract } from "../review-action-companion-contracts";

describe("lifecycle claim extraction", () => {
  it.each(fixture)("preserves the $provider inventory claim", (row) => {
    for (const extract of [extractReviewLifecycleClaimV1, generatedClaim]) {
      const claim = extract(row.body, row.diffHunk);
      expect(claim).toEqual(row.claim);
      const canonical = JSON.stringify(
        Object.fromEntries(
          Object.entries(claim).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        ),
      );
      expect(
        createHash("sha256")
          .update(`${lifecycleVerificationContract.executor}:claim\0`)
          .update(canonical)
          .digest("hex"),
      ).toBe(row.claimHash);
    }
  });
});
