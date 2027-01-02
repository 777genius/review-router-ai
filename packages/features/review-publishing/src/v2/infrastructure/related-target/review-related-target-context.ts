import { scmProviderCapability } from "@reviewrouter/shared/scm";
import { createHash } from "node:crypto";
import {
  parseReviewLifecycleTargetWitness,
  assertOcrRelatedTargetContext,
  OCR_RELATED_CONTEXT_OPEN,
  OCR_RELATED_CONTEXT_CLOSE,
  renderOcrRelatedTargetSuffix,
  redactSensitiveText,
  type OcrRelatedTarget,
  type ReviewLifecycleTargetWitness,
} from "@reviewrouter/shared";

/** Structurally parsed context, not SCM authority or dispatch permission. */
export type RelatedTargetContextV1 = Readonly<{
  version: 1;
  reviewedHeadSha: string;
  reviewRevisionHash: string;
  lifecycleStateHash: string;
  targets: readonly ReviewLifecycleTargetWitness[];
}>;

export function parseRelatedTargetContextV1(
  value: string,
  canonicalJson: (value: unknown) => string,
): RelatedTargetContextV1 {
  if (Buffer.byteLength(value, "utf8") > 65_536)
    throw new Error("related_target_context_too_large");
  const root: unknown = JSON.parse(value);
  if (
    !root ||
    typeof root !== "object" ||
    Array.isArray(root) ||
    canonicalJson(root as never) !== value
  )
    throw new Error("related_target_context_invalid");
  const row = root as Record<string, unknown>;
  if (
    Object.keys(row).sort().join(",") !==
      "lifecycleStateHash,reviewRevisionHash,reviewedHeadSha,targets,version" ||
    row.version !== 1 ||
    typeof row.reviewedHeadSha !== "string" ||
    !/^[a-f0-9]{40}$/.test(row.reviewedHeadSha) ||
    typeof row.reviewRevisionHash !== "string" ||
    !/^[a-f0-9]{64}$/.test(row.reviewRevisionHash) ||
    typeof row.lifecycleStateHash !== "string" ||
    !/^[a-f0-9]{64}$/.test(row.lifecycleStateHash) ||
    !Array.isArray(row.targets) ||
    row.targets.length > 8
  )
    throw new Error("related_target_context_invalid");
  const targets = row.targets.map((value) => {
    const target = parseReviewLifecycleTargetWitness(value);
    return Object.freeze({
      ...target,
      resolutionHistory: Object.freeze({ ...target.resolutionHistory }),
    });
  });
  let previous = "";
  const positions = new Set<string>();
  for (const target of targets) {
    if (
      !/^rrt_[a-f0-9]{16}$/.test(target.targetId) ||
      target.targetId <= previous ||
      target.currentLine !== null ||
      !target.currentPath ||
      !target.originalLine
    )
      throw new Error("related_target_context_invalid");
    previous = target.targetId;
    const position = JSON.stringify([target.currentPath, target.originalLine]);
    if (positions.has(position))
      throw new Error("related_target_context_ambiguous");
    positions.add(position);
  }
  return Object.freeze({
    ...row,
    targets: Object.freeze(targets),
  } as RelatedTargetContextV1);
}

export function relatedTargetContextHashV1(
  canonical: string,
  canonicalJson: (value: unknown) => string,
): string {
  parseRelatedTargetContextV1(canonical, canonicalJson);
  return createHash("sha256")
    .update("rr.related-target-context.v1\0")
    .update(canonical)
    .digest("hex");
}

import { readVerifiedFindingPairLiveSource } from "./review-finding-pair-live-source";
type LiveSourceInput = Parameters<typeof readVerifiedFindingPairLiveSource>[0];

/** Read-only, transient SCM observation. Caller must recheck authorization,
 * selection and lease before effect. It conveys no model authority.
 * lifecycleStateHash is the producer's local projection and is not verified here;
 * authority derives from the separately compared complete live witness set. */
export async function verifyRelatedTargetContextLive(
  input: {
    readonly canonicalContext: string;
    readonly expectedExecutionId: string;
    readonly expectedWorkSlotId: string;
    readonly expectedHeadSha: string;
    readonly expectedReviewRevisionHash: string;
    readonly assignedPaths: readonly string[];
    readonly ruleText?: string;
    /** Codex prompt; callers must separately verify its semantic preimage and release. */
    readonly promptText?: string;
    readonly source: LiveSourceInput["source"];
    readonly history: LiveSourceInput["history"];
    readonly scope: LiveSourceInput["scope"];
  },
  canonicalJson: (value: unknown) => string,
): Promise<boolean> {
  try {
    const context = parseRelatedTargetContextV1(
      input.canonicalContext,
      canonicalJson,
    );
    const paths = new Set(input.assignedPaths);
    const pathCount = input.assignedPaths.length;
    const scope = { ...input.scope };
    const source = input.source,
      history = input.history;
    const ruleText = input.ruleText;
    const promptText = input.promptText;
    if (ruleText !== undefined && promptText !== undefined) return false;
    const expected = {
      executionId: input.expectedExecutionId,
      workSlotId: input.expectedWorkSlotId,
      headSha: input.expectedHeadSha,
      reviewRevisionHash: input.expectedReviewRevisionHash,
    };
    if (
      !expected.executionId ||
      !expected.workSlotId ||
      context.reviewedHeadSha !== expected.headSha ||
      context.reviewRevisionHash !== expected.reviewRevisionHash ||
      paths.size !== pathCount ||
      paths.size === 0
    )
      return false;
    const live = await source.resolveForReview(scope);
    if (
      live.status !== "available" ||
      live.reviewedHeadSha !== context.reviewedHeadSha ||
      live.targets.length !== live.observations.length
    )
      return false;
    // This cap applies after the SCM adapter has read its response. It is not
    // a transport-level bound; those adapters must enforce one before rollout.
    const snapshotBytes = JSON.stringify(live, (_key, value) =>
      typeof value === "bigint" ? value.toString() : value,
    );
    if (Buffer.byteLength(snapshotBytes, "utf8") > 4_000_000) return false;
    const observations = new Map(live.observations.map((o) => [o.targetId, o]));
    if (observations.size !== live.targets.length) return false;
    const eligible: string[] = [];
    for (const target of live.targets) {
      const observation = observations.get(target.targetId);
      if (!observation) return false;
      if (target.isResolved) continue;
      let path: string | null, line: number | null, current: number | null;
      if (
        scmProviderCapability(source.provider, "relatedTargetRuntimeSource")
      ) {
        const p = (
          observation as {
            position?: {
              newPath: string | null;
              oldPath: string | null;
              newLine: number | null;
              oldLine: number | null;
              headSha: string | null;
            } | null;
          }
        ).position;
        if (
          !p ||
          !Object.hasOwn(p, "newPath") ||
          !Object.hasOwn(p, "oldPath") ||
          !Object.hasOwn(p, "newLine") ||
          !Object.hasOwn(p, "oldLine") ||
          !Object.hasOwn(p, "headSha") ||
          (p.newPath !== null && typeof p.newPath !== "string") ||
          (p.oldPath !== null && typeof p.oldPath !== "string") ||
          (p.newLine !== null &&
            (!Number.isSafeInteger(p.newLine) || p.newLine < 1)) ||
          (p.oldLine !== null &&
            (!Number.isSafeInteger(p.oldLine) || p.oldLine < 1)) ||
          (p.headSha !== null &&
            (typeof p.headSha !== "string" ||
              !/^[a-f0-9]{40}$/.test(p.headSha)))
        )
          return false;
        path = p.newPath ?? p.oldPath;
        const anchored =
          p.headSha === context.reviewedHeadSha && p.newLine !== null;
        current = anchored ? p.newLine : null;
        line = anchored ? p.oldLine : (p.newLine ?? p.oldLine);
      } else {
        const o = observation as {
          parentPath?: string | null;
          threadPath?: string | null;
          parentLine?: number | null;
          threadLine?: number | null;
          parentOriginalLine?: number | null;
          threadOriginalLine?: number | null;
        };
        if (
          o.parentPath === undefined ||
          o.threadPath === undefined ||
          o.parentLine === undefined ||
          o.threadLine === undefined ||
          o.parentOriginalLine === undefined ||
          o.threadOriginalLine === undefined
        )
          return false;
        path = o.threadPath || o.parentPath;
        current = o.threadLine ?? o.parentLine;
        line = o.parentOriginalLine ?? o.threadOriginalLine;
      }
      if (!path) return false;
      if (current !== null || !paths.has(path)) continue;
      if (
        !Number.isSafeInteger(line) ||
        (line ?? 0) < 1 ||
        !target.parentOwnedByIntegration ||
        target.hasRelevantInteractionAfterParent
      )
        return false;
      eligible.push(target.targetId);
    }
    eligible.sort();
    if (
      new Set(eligible).size !== eligible.length ||
      JSON.stringify(eligible) !==
        JSON.stringify(context.targets.map((target) => target.targetId))
    )
      return false;
    const rendered: OcrRelatedTarget[] = [];
    for (const witness of context.targets) {
      const claim = await readVerifiedFindingPairLiveSource(
        {
          source,
          history,
          scope,
          expectedHead: context.reviewedHeadSha,
          witness,
          maxPromptBytes: 4_000,
        },
        canonicalJson,
      );
      if (!claim || claim.title.length > 512 || claim.message.length > 1200)
        return false;
      // Match the existing lifecycle sensitive-context policy: never send a
      // claim whose text the shared redactor would change to the model.
      if (
        [claim.title, claim.message, witness.currentPath!].some(
          (text) => redactSensitiveText(text) !== text,
        )
      )
        return false;
      rendered.push({
        targetId: witness.targetId,
        path: witness.currentPath!,
        line: witness.originalLine!,
        title: claim.title,
        message: claim.message,
        fingerprint: witness.fingerprint,
        threadStateHash: witness.commentStateHash,
        parentUpdatedAt: witness.parentUpdatedAt,
      });
    }
    if (Buffer.byteLength(JSON.stringify(rendered), "utf8") > 4_000)
      return false;
    if (ruleText !== undefined)
      assertOcrRelatedTargetContext(ruleText, rendered);
    if (promptText !== undefined) {
      if (
        typeof promptText !== "string" ||
        Buffer.byteLength(promptText, "utf8") > 262_144
      )
        return false;
      const suffix = renderOcrRelatedTargetSuffix(rendered);
      if (!promptText.endsWith(suffix)) return false;
      const prefix = promptText.slice(0, -suffix.length);
      if (
        prefix.includes(OCR_RELATED_CONTEXT_OPEN) ||
        prefix.includes(OCR_RELATED_CONTEXT_CLOSE)
      )
        return false;
    }
    const final = await source.resolveForReview(scope);
    const finalBytes = JSON.stringify(final, (_key, value) =>
      typeof value === "bigint" ? value.toString() : value,
    );
    return (
      Buffer.byteLength(finalBytes, "utf8") <= 4_000_000 &&
      snapshotBytes === finalBytes
    );
  } catch {
    return false;
  }
}
