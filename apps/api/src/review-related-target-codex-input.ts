import { createHash } from "node:crypto";
import { buildCodexRelatedReviewOutputSchema } from "@reviewrouter/shared";
import { canonicalJson } from "@reviewrouter/features-review-run-control";

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const hashPattern = /^[a-f0-9]{64}$/;

function exactObject(
  value: unknown,
  keys: readonly string[],
): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).sort().join(",") === [...keys].sort().join(",")
  );
}

/** The prompt is transient and untrusted. Caller must verify its suffix
 * against fresh SCM facts; neither input string may be persisted or logged. */
export function verifyCodexRelatedTargetInput(
  input: Readonly<{
    semanticPreimage: string;
    requestEnvelope: string;
    providerRequestEnvelopeHash: string;
    outputSchemaHash: string;
    contextHash: string;
    targetIds: readonly string[];
    revision: Readonly<{
      baseSha: string;
      mergeBaseSha: string;
      headSha: string;
    }>;
    assignedPaths: readonly string[];
    agent: Readonly<{
      profileRef: string;
      binarySha256: string;
      packageVersion: string;
    }>;
    requestedModel: string;
  }>,
): string | null {
  try {
    if (
      typeof input.semanticPreimage !== "string" ||
      Buffer.byteLength(input.semanticPreimage, "utf8") > 65_536 ||
      typeof input.requestEnvelope !== "string" ||
      Buffer.byteLength(input.requestEnvelope, "utf8") > 262_144 ||
      !hashPattern.test(input.providerRequestEnvelopeHash) ||
      !hashPattern.test(input.outputSchemaHash) ||
      !hashPattern.test(input.contextHash)
    )
      return null;
    const semantic: unknown = JSON.parse(input.semanticPreimage);
    const envelope: unknown = JSON.parse(input.requestEnvelope);
    if (
      !exactObject(semantic, [
        "contract",
        "revision",
        "assignedPaths",
        "engine",
        "model",
        "promptHash",
        "outputSchemaHash",
        "contextHash",
      ]) ||
      !exactObject(envelope, ["prompt", "outputSchema"]) ||
      canonicalJson(semantic as never) !== input.semanticPreimage ||
      canonicalJson(envelope as never) !== input.requestEnvelope ||
      digest(input.semanticPreimage) !== input.providerRequestEnvelopeHash ||
      semantic.contract !== "codex-semantic-identity.v1" ||
      !exactObject(semantic.revision, ["baseSha", "mergeBaseSha", "headSha"]) ||
      !exactObject(semantic.engine, [
        "profileRef",
        "binarySha256",
        "packageVersion",
      ]) ||
      !exactObject(semantic.model, ["model"]) ||
      !Array.isArray(semantic.assignedPaths) ||
      typeof envelope.prompt !== "string" ||
      semantic.contextHash !== input.contextHash ||
      semantic.model.model !== input.requestedModel ||
      canonicalJson(semantic.revision as never) !==
        canonicalJson(input.revision) ||
      canonicalJson(semantic.engine as never) !== canonicalJson(input.agent) ||
      canonicalJson(semantic.assignedPaths as never) !==
        canonicalJson([...input.assignedPaths].sort()) ||
      semantic.promptHash !== digest(envelope.prompt)
    )
      return null;
    const schema = canonicalJson(envelope.outputSchema as never);
    if (
      schema !==
        canonicalJson(
          buildCodexRelatedReviewOutputSchema(input.targetIds) as never,
        ) ||
      semantic.outputSchemaHash !== input.outputSchemaHash ||
      digest(schema) !== input.outputSchemaHash
    )
      return null;
    return envelope.prompt;
  } catch {
    return null;
  }
}
