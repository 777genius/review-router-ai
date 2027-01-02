import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { buildCodexRelatedReviewOutputSchema } from "@reviewrouter/shared";
import { canonicalJson } from "@reviewrouter/features-review-run-control";
import { verifyCodexRelatedTargetInput } from "./review-related-target-codex-input";

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const json = (value: unknown) => canonicalJson(value as never);
const targetIds = ["rrt_0123456789abcdef"];
const prompt = "private-source-marker: test prompt";
const revision = {
  baseSha: "a".repeat(40),
  mergeBaseSha: "b".repeat(40),
  headSha: "c".repeat(40),
};
const agent = {
  profileRef: "codex-approved",
  binarySha256: "d".repeat(64),
  packageVersion: "1.2.3",
};
const outputSchema = buildCodexRelatedReviewOutputSchema(targetIds);
const schemaHash = hash(json(outputSchema));
const contextHash = "e".repeat(64);

function sample() {
  const semantic = {
    contract: "codex-semantic-identity.v1",
    revision,
    assignedPaths: ["src/a.ts"],
    engine: agent,
    model: { model: "model-1" },
    promptHash: hash(prompt),
    outputSchemaHash: schemaHash,
    contextHash,
  };
  const requestEnvelope = json({ prompt, outputSchema });
  const semanticPreimage = json(semantic);
  return {
    semanticPreimage,
    requestEnvelope,
    providerRequestEnvelopeHash: hash(semanticPreimage),
    outputSchemaHash: schemaHash,
    contextHash,
    targetIds,
    revision,
    assignedPaths: ["src/a.ts"],
    agent,
    requestedModel: "model-1",
  };
}

describe("Codex related-target request binding", () => {
  it("accepts a synthetic envelope produced by the engine adapter", () => {
    const wire = JSON.parse(
      readFileSync(
        new URL(
          "./test-support/fixtures/codex-related-admission.sample.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ) as {
      semanticPreimage: string;
      requestEnvelope: string;
      contextHash: string;
      targetIds: string[];
    };
    expect(wire.contextHash).toBe(
      "604fa236300c271498878c77ff8b70a85ea3382e10c54e768c43e9867e61f5a7",
    );
    expect(wire.targetIds).toEqual(["rrt_0000000000000001"]);
    expect(
      verifyCodexRelatedTargetInput({
        ...wire,
        providerRequestEnvelopeHash: hash(wire.semanticPreimage),
        outputSchemaHash: hash(
          json(buildCodexRelatedReviewOutputSchema(wire.targetIds)),
        ),
        revision: {
          baseSha: "1".repeat(40),
          mergeBaseSha: "2".repeat(40),
          headSha: "3".repeat(40),
        },
        assignedPaths: ["src/a.ts"],
        agent: {
          profileRef: "codex-default",
          binarySha256: "c".repeat(64),
          packageVersion: "0.147.0",
        },
        requestedModel: "model-1",
      }),
    ).toBeTypeOf("string");
  });
  it("accepts the exact server schema and request-local identity", () => {
    expect(verifyCodexRelatedTargetInput(sample())).toBe(prompt);
  });
  it("rejects a self-consistent but different output schema", () => {
    const input = sample();
    const changed = { ...outputSchema, additionalProperties: true };
    const changedHash = hash(json(changed));
    const semanticPreimage = json({
      ...JSON.parse(input.semanticPreimage),
      outputSchemaHash: changedHash,
    });
    expect(
      verifyCodexRelatedTargetInput({
        ...input,
        semanticPreimage,
        providerRequestEnvelopeHash: hash(semanticPreimage),
        outputSchemaHash: changedHash,
        requestEnvelope: json({ prompt, outputSchema: changed }),
      }),
    ).toBeNull();
  });
  it("rejects a changed prompt, context, agent, assignment and non-canonical envelope", () => {
    const input = sample();
    for (const changed of [
      { requestEnvelope: json({ prompt: prompt + "!", outputSchema }) },
      { contextHash: "f".repeat(64) },
      { agent: { ...agent, binarySha256: "f".repeat(64) } },
      { assignedPaths: ["src/other.ts"] },
      { requestEnvelope: JSON.stringify({ prompt, outputSchema }, null, 2) },
    ])
      expect(
        verifyCodexRelatedTargetInput({ ...input, ...changed }),
      ).toBeNull();
  });
  it("rejects an oversized private prompt without returning or logging it", () => {
    const input = sample();
    const oversized = "private-source-marker".repeat(20_000);
    const log = vi.spyOn(console, "log");
    const error = vi.spyOn(console, "error");
    const warn = vi.spyOn(console, "warn");
    try {
      expect(
        verifyCodexRelatedTargetInput({
          ...input,
          requestEnvelope: json({ prompt: oversized, outputSchema }),
        }),
      ).toBeNull();
      expect(log).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
      error.mockRestore();
      warn.mockRestore();
    }
  });
});
