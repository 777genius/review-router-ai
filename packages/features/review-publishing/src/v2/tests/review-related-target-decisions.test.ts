import { describe, expect, it } from "vitest";
import {
  deriveRelatedTargetFindingDecisions,
  verifyRelatedTargetProjectionBindings,
} from "../domain/review-related-target-decisions";

const a = "rrt_0000000000000001",
  b = "rrt_0000000000000002";
const compare = (
  observationId: string,
  findingIndex: number,
  verdicts: readonly ("same" | "different" | "uncertain")[],
) => ({
  observationId,
  findingIndex,
  providerVoteIdentityHash: "a".repeat(64),
  targetIds: [a, b],
  comparisons: [a, b].map((targetId, i) => ({
    targetId,
    verdict: verdicts[i]!,
  })),
});

describe("related target projection bindings", () => {
  it("only accepts the exact unambiguous evidence-to-lineage binding", () => {
    const valid = {
      authoritativeObservationIds: ["obs"],
      findings: [compare("obs", 0, ["same", "different"])],
      targetLineages: [{ targetId: a, lineageId: "lineage" }],
      bindings: [
        {
          observationId: "obs",
          findingIndex: 0,
          targetId: a,
          lineageId: "lineage",
        },
      ],
      occurrences: [{ lineageId: "lineage", observationIds: ["obs"] }],
    };
    expect(verifyRelatedTargetProjectionBindings(valid)).toBe(true);
    expect(
      verifyRelatedTargetProjectionBindings({ ...valid, bindings: [] }),
    ).toBe(false);
    expect(
      verifyRelatedTargetProjectionBindings({
        ...valid,
        authoritativeObservationIds: [],
      }),
    ).toBe(false);
    expect(
      verifyRelatedTargetProjectionBindings({
        ...valid,
        occurrences: [{ lineageId: "lineage", observationIds: ["other"] }],
      }),
    ).toBe(false);
    expect(
      verifyRelatedTargetProjectionBindings({
        ...valid,
        bindings: [{ ...valid.bindings[0]!, targetId: b }],
      }),
    ).toBe(false);
    expect(
      verifyRelatedTargetProjectionBindings({
        ...valid,
        findings: [compare("obs", 0, ["same", "uncertain"])],
      }),
    ).toBe(false);
  });
});

describe("related target comparison decisions", () => {
  it("allows one same claim per independent lane but rejects repeated claims within a lane", () => {
    const first = compare("one", 0, ["same", "different"]);
    const second = {
      ...compare("two", 0, ["same", "different"]),
      providerVoteIdentityHash: "b".repeat(64),
    };
    expect(
      deriveRelatedTargetFindingDecisions({ findings: [first, second] }),
    ).toEqual([
      { observationId: "one", findingIndex: 0, kind: "same", targetId: a },
      { observationId: "two", findingIndex: 0, kind: "same", targetId: a },
    ]);
    expect(
      deriveRelatedTargetFindingDecisions({
        findings: [
          first,
          {
            ...second,
            providerVoteIdentityHash: first.providerVoteIdentityHash,
          },
        ],
      }),
    ).toEqual([
      { observationId: "one", findingIndex: 0, kind: "ambiguous" },
      { observationId: "two", findingIndex: 0, kind: "ambiguous" },
    ]);
  });
  it("requires a complete matrix and returns no authority from malformed rows", () => {
    const valid = compare("obs", 0, ["same", "different"]);
    expect(
      deriveRelatedTargetFindingDecisions({
        findings: [valid],
      }),
    ).toEqual([
      { observationId: "obs", findingIndex: 0, kind: "same", targetId: a },
    ]);
    expect(
      deriveRelatedTargetFindingDecisions({
        findings: [{ ...valid, comparisons: valid.comparisons.slice(0, 1) }],
      }),
    ).toBeNull();
    expect(
      deriveRelatedTargetFindingDecisions({
        findings: [valid, valid],
      }),
    ).toBeNull();
    expect(
      deriveRelatedTargetFindingDecisions({
        findings: [{ ...valid, targetIds: [b, a] }],
      }),
    ).toBeNull();
  });
  it("keeps uncertain, multiple matches and conflicting claims distinct from a same issue", () => {
    expect(
      deriveRelatedTargetFindingDecisions({
        findings: [
          compare("one", 0, ["same", "different"]),
          compare("two", 0, ["same", "different"]),
          compare("three", 0, ["different", "uncertain"]),
          compare("four", 0, ["different", "different"]),
        ],
      }),
    ).toEqual([
      { observationId: "one", findingIndex: 0, kind: "ambiguous" },
      { observationId: "two", findingIndex: 0, kind: "ambiguous" },
      { observationId: "three", findingIndex: 0, kind: "uncertain" },
      { observationId: "four", findingIndex: 0, kind: "different" },
    ]);
    expect(
      deriveRelatedTargetFindingDecisions({
        findings: [compare("one", 0, ["same", "same"])],
      })?.[0]?.kind,
    ).toBe("ambiguous");
    expect(
      deriveRelatedTargetFindingDecisions({
        findings: [compare("one", 0, ["same", "uncertain"])],
      })?.[0]?.kind,
    ).toBe("uncertain");
  });
  it("handles a legitimate empty target set without inventing a match", () => {
    expect(
      deriveRelatedTargetFindingDecisions({
        findings: [
          {
            observationId: "obs",
            findingIndex: 0,
            providerVoteIdentityHash: "a".repeat(64),
            targetIds: [],
            comparisons: [],
          },
        ],
      }),
    ).toEqual([{ observationId: "obs", findingIndex: 0, kind: "different" }]);
  });
});
