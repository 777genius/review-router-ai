import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalJson } from "@reviewrouter/features-review-run-control";
import { projectSavedObservations } from "./gitlab-saved-observation-projection";

describe("saved GitLab observations", () => {
  const payload = {
    payloadVersion: 2,
    normalizedFindings: [
      {
        category: "bug",
        severity: "high",
        title: "Example",
        message: "Details",
        evidence: ["Evidence"],
        path: null,
        startLine: null,
        endLine: null,
        suggestion: "Fix",
        normalizedFailureModeHash: "secret metadata",
      },
    ],
    normalizedLifecycleRevalidations: [],
    safeUsage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
  };
  const canonical = canonicalJson(payload);
  const entry = {
    payload,
    hash: createHash("sha256").update(canonical).digest("hex"),
    bytes: Buffer.byteLength(canonical),
  };
  it("verifies the stored hash and returns only finding fields", () => {
    expect(projectSavedObservations([entry])).toEqual([
      {
        category: "bug",
        severity: "high",
        title: "Example",
        message: "Details",
        evidence: ["Evidence"],
        path: null,
        startLine: null,
        endLine: null,
        suggestion: "Fix",
      },
    ]);
  });
  it("rejects modified bytes and malformed or over-limit content", () => {
    expect(
      projectSavedObservations([{ ...entry, hash: "0".repeat(64) }]),
    ).toBeNull();
    expect(
      projectSavedObservations([{ ...entry, bytes: entry.bytes + 1 }]),
    ).toBeNull();
    expect(projectSavedObservations(Array(17).fill(entry))).toBeNull();
    expect(projectSavedObservations([])).toBeNull();
  });

  it("preserves domain-sized messages and suggestions at the 16,384 limit", () => {
    const accepted = {
      ...payload,
      normalizedFindings: [
        {
          ...payload.normalizedFindings[0]!,
          message: "a".repeat(16_384),
          suggestion: "b".repeat(16_384),
        },
      ],
    };
    const makeEntry = (p: typeof payload) => {
      const encoded = canonicalJson(p);
      return {
        payload: p,
        bytes: Buffer.byteLength(encoded),
        hash: createHash("sha256").update(encoded).digest("hex"),
      };
    };
    expect(projectSavedObservations([makeEntry(accepted)])?.[0]).toMatchObject({
      message: accepted.normalizedFindings[0]!.message,
      suggestion: accepted.normalizedFindings[0]!.suggestion,
    });
    const oversized = {
      ...accepted,
      normalizedFindings: [
        { ...accepted.normalizedFindings[0]!, message: "a".repeat(16_385) },
      ],
    };
    expect(projectSavedObservations([makeEntry(oversized)])).toBeNull();
  });
  it("retains more than 500 valid findings but rejects more than 1 MiB overall", () => {
    const makeEntry = (count: number, length: number) => {
      const p = {
        ...payload,
        normalizedFindings: Array.from({ length: count }, () => ({
          ...payload.normalizedFindings[0]!,
          message: "a".repeat(length),
        })),
      };
      const encoded = canonicalJson(p);
      return {
        payload: p,
        bytes: Buffer.byteLength(encoded),
        hash: createHash("sha256").update(encoded).digest("hex"),
      };
    };
    expect(
      projectSavedObservations(Array(3).fill(makeEntry(200, 4)))?.length,
    ).toBe(600);
    expect(
      projectSavedObservations(Array(16).fill(makeEntry(200, 400))),
    ).toBeNull();
  });
});
