import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as current from "../generated/review-action-v2.js";
import * as preIssuer from "../generated/review-action-v2-preissuer.js";
import * as previous from "../generated/review-action-v2-prer01.js";
import {
  reviewActionV2ContractSlot,
  reviewActionV2SchemaSlot,
} from "../schema-slots.js";

describe("related-target evidence schema slot", () => {
  it("preserves the pinned old descriptors, fixtures and parser behavior", () => {
    const digest = (value: unknown) =>
      createHash("sha256").update(JSON.stringify(value)).digest("hex");
    expect(digest(previous.reviewActionV2Operations)).toBe(
      "ca496296dd8107b9d60734c34f858f8923e279b5db0b65240786e923179950cd",
    );
    expect(digest(previous.reviewActionV2GoldenFixtures)).toBe(
      "5b86ccdf538924e9a6fe2605e767489da008379df974e74924c71ce6fadd8c57",
    );
    const rows = previous.reviewActionV2Operations.map(
      ({ operationId: id }) => {
        const request = previous.reviewActionV2GoldenFixtures[id].request;
        const variants = [
          request,
          { ...request, extra: "x" },
          { ...request, schemaDigest: "bad" },
          { ...request, relatedTargetContextHash: "a".repeat(64) },
          { ...request, requestId: "" },
          null,
          [],
        ];
        return [
          previous.canonicalizeReviewActionV2Request(id, request),
          ...variants.map((value) =>
            previous.parseReviewActionV2Request(id, value),
          ),
        ];
      },
    );
    expect(digest(rows)).toBe(
      "e527cdcc71b6dbc33a379634acbc7c160a0ee276b61a4aefbdba2bfd7899d049",
    );
  });
  it("requires a distinct attested slot for issuance", () => {
    const id = "review_related_target_context_issue_v1" as const;
    const request = current.reviewActionV2GoldenFixtures[id].request;
    expect(current.parseReviewActionV2Request(id, request).ok).toBe(true);
    expect(
      current.parseReviewActionV2Request(id, { ...request, extra: true }).ok,
    ).toBe(false);
    expect(
      current.parseReviewActionV2Request(id, { ...request, executionId: "" })
        .ok,
    ).toBe(false);
    expect(() =>
      preIssuer.parseReviewActionV2Request(id, {
        ...request,
        schemaDigest: preIssuer.reviewActionV2PublishedSchemaDigest,
      }),
    ).toThrow("review_action_v2_operation_unknown");
    expect(() =>
      previous.parseReviewActionV2Request(id, {
        ...request,
        schemaDigest: previous.reviewActionV2PublishedSchemaDigest,
      }),
    ).toThrow("review_action_v2_operation_unknown");
    expect(
      reviewActionV2SchemaSlot(preIssuer.reviewActionV2PublishedSchemaDigest),
    ).toBe(preIssuer);
  });
  it("retains the previous slot and accepts the context hash only in the new slot", () => {
    const id = current.ReviewActionV2OperationId.ReviewEvidenceCommit;
    const old = previous.reviewActionV2GoldenFixtures[id].request;
    expect(
      reviewActionV2SchemaSlot(previous.reviewActionV2PublishedSchemaDigest),
    ).toBe(previous);
    expect(
      reviewActionV2ContractSlot(
        previous.reviewActionV2PublishedSchemaDigest,
        previous.reviewActionV2CanonicalizerDigest,
      ),
    ).toBe(previous);
    expect(previous.parseReviewActionV2Request(id, old).ok).toBe(true);
    const withHash = {
      ...old,
      schemaDigest: current.reviewActionV2PublishedSchemaDigest,
      relatedTargetContextHash: "a".repeat(64),
    };
    expect(current.parseReviewActionV2Request(id, withHash).ok).toBe(true);
    const matrix = [
      { findingIndex: 0, targetId: "rrt_0123456789abcdef", verdict: "same" },
    ];
    expect(
      current.parseReviewActionV2Request(id, {
        ...withHash,
        relatedTargetComparisons: matrix,
      }).ok,
    ).toBe(true);
    expect(
      current.parseReviewActionV2Request(id, {
        ...withHash,
        relatedTargetComparisons: [{ ...matrix[0], verdict: "maybe" }],
      }).ok,
    ).toBe(false);
    expect(
      current.parseReviewActionV2Request(id, {
        ...withHash,
        relatedTargetComparisons: [{ ...matrix[0], extra: true }],
      }).ok,
    ).toBe(false);
    expect(
      current.parseReviewActionV2Request(id, {
        ...withHash,
        relatedTargetComparisons: [{ ...matrix[0], findingIndex: -1 }],
      }).ok,
    ).toBe(false);

    expect(
      current.parseReviewActionV2Request(id, {
        ...withHash,
        relatedTargetContextHash: "bad",
      }).ok,
    ).toBe(false);
    expect(
      previous.parseReviewActionV2Request(id, {
        ...old,
        relatedTargetContextHash: "a".repeat(64),
      }).ok,
    ).toBe(false);
  });
});
