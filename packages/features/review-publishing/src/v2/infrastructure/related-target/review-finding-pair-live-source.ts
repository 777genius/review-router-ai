import { scmProviderCapability } from "@reviewrouter/shared/scm";
import { createHash } from "node:crypto";
import {
  cleanReviewLifecycleCommentV1,
  extractReviewLifecycleClaimV1,
  extractReviewLifecycleSeverityV1,
  lifecycleVerificationContract,
  findingPairPlanContract,
  type ReviewLifecycleTargetWitness,
} from "@reviewrouter/shared";
import { evaluateResolutionHistory } from "../../domain/review-thread-resolution-history";
import {
  LiveReviewPublicationLifecycleStatus,
  type ReviewPublicationResolutionHistoryPort,
  type LiveReviewPublicationLifecycleDecision,
} from "../../application/ports/review-publication-ports";
import type { ReviewPublicationScope } from "../../domain/review-publication-attempt";

type GitHubObservation = Readonly<{
  targetId: string;
  body: string;
  diffHunk: string | null | undefined;
  parentUpdatedAt: string;
  parentPath: string | null | undefined;
  parentLine: number | null | undefined;
  parentOriginalLine: number | null | undefined;
  threadPath: string | null | undefined;
  threadLine: number | null | undefined;
  threadOriginalLine: number | null | undefined;
}>;
type GitLabObservation = Readonly<{
  targetId: string;
  body: string;
  parentUpdatedAt: string;
  position: Readonly<{
    oldPath: string;
    newPath: string;
    oldLine: number | null;
    newLine: number | null;
    headSha: string | null;
  }> | null;
}>;
type SourceResult<T> =
  | Exclude<
      LiveReviewPublicationLifecycleDecision,
      { status: LiveReviewPublicationLifecycleStatus.Available }
    >
  | (Extract<
      LiveReviewPublicationLifecycleDecision,
      { status: LiveReviewPublicationLifecycleStatus.Available }
    > & { observations: readonly T[] });

type Source =
  | {
      provider: "github";
      resolveForReview(
        scope: ReviewPublicationScope,
      ): Promise<SourceResult<GitHubObservation>>;
    }
  | {
      provider: "gitlab";
      resolveForReview(
        scope: ReviewPublicationScope,
      ): Promise<SourceResult<GitLabObservation>>;
    };

/** A fresh source read, not dispatch authority. Scope, head and witness must be
 * loaded from the locked immutable plan by the authenticated server caller.
 * SCM can change immediately afterwards: recheck at the effect boundary.
 * The per-target byte check does not bound the SCM transport, whole inventory,
 * or final model envelope. Those bounds are required before dispatch. */
export async function readVerifiedFindingPairLiveSource(
  input: {
    source: Source;
    history: ReviewPublicationResolutionHistoryPort;
    scope: ReviewPublicationScope;
    expectedHead: string;
    witness: ReviewLifecycleTargetWitness;
    /** From the server-attested pair capability; not from a client claim. */
    maxPromptBytes: number;
  },
  canonicalJson: (value: unknown) => string,
): Promise<ReturnType<typeof extractReviewLifecycleClaimV1> | null> {
  try {
    const { witness } = input;
    if (
      !Number.isSafeInteger(input.maxPromptBytes) ||
      input.maxPromptBytes < 1 ||
      input.maxPromptBytes > findingPairPlanContract.maxPromptBytes
    )
      return null;
    const live = await input.source.resolveForReview(input.scope);
    if (
      live.status !== LiveReviewPublicationLifecycleStatus.Available ||
      live.reviewedHeadSha !== input.expectedHead ||
      live.commandLedgerWatermark.toString() !== witness.ledgerWatermark
    )
      return null;
    const targets = live.targets.filter(
      (item) => item.targetId === witness.targetId,
    );
    const observations = live.observations.filter(
      (item) => item.targetId === witness.targetId,
    );
    if (targets.length !== 1 || observations.length !== 1) return null;
    const target = targets[0]!,
      observation = observations[0]!;
    if (Buffer.byteLength(observation.body, "utf8") > input.maxPromptBytes)
      return null;
    if (
      target.threadId !== witness.threadId ||
      target.parentCommentId !== witness.parentId ||
      target.markerFingerprint !== witness.fingerprint ||
      target.threadStateHash !== witness.commentStateHash ||
      target.parentBodyHash !== witness.parentBodyHash ||
      target.parentCreatedAt.toISOString() !== witness.parentCreatedAt ||
      new Date(observation.parentUpdatedAt).toISOString() !==
        witness.parentUpdatedAt ||
      !target.parentOwnedByIntegration ||
      target.isResolved ||
      target.hasRelevantInteractionAfterParent ||
      createHash("sha256").update(observation.body).digest("hex") !==
        witness.parentBodyHash ||
      !cleanReviewLifecycleCommentV1(observation.body) ||
      extractReviewLifecycleSeverityV1(observation.body) !== witness.severity
    )
      return null;

    let diffHunk: string | null;
    let originalPath: string | null,
      currentPath: string | null,
      originalLine: number | null,
      currentLine: number | null;
    if (
      scmProviderCapability(input.source.provider, "installationScopedReview")
    ) {
      const o = observation as GitHubObservation;
      // Omitted GraphQL fields are unavailable, not evidence of null.
      if (
        o.diffHunk === undefined ||
        o.parentPath === undefined ||
        o.parentLine === undefined ||
        o.parentOriginalLine === undefined ||
        o.threadPath === undefined ||
        o.threadLine === undefined ||
        o.threadOriginalLine === undefined
      )
        return null;
      diffHunk = o.diffHunk;
      originalPath = o.parentPath || o.threadPath || "unknown";
      currentPath = o.threadPath || o.parentPath || null;
      originalLine = o.parentOriginalLine ?? o.threadOriginalLine ?? null;
      currentLine = o.parentLine ?? o.threadLine ?? null;
    } else {
      const o = observation as GitLabObservation;
      if (!o.position) return null;
      diffHunk = null;
      const path = o.position.newPath ?? o.position.oldPath ?? "unknown";
      const line = o.position.newLine ?? undefined;
      const anchored =
        o.position.headSha === input.expectedHead && line !== undefined;
      originalPath = o.position.oldPath ?? path;
      currentPath = path;
      originalLine =
        (anchored ? o.position.oldLine : (line ?? o.position.oldLine)) ?? null;
      currentLine = anchored ? line! : null;
    }
    if (
      originalPath !== witness.originalPath ||
      currentPath !== witness.currentPath ||
      originalLine !== witness.originalLine ||
      currentLine !== witness.currentLine
    )
      return null;
    if (
      Buffer.byteLength(observation.body, "utf8") +
        Buffer.byteLength(diffHunk ?? "", "utf8") >
      input.maxPromptBytes
    )
      return null;
    const claim = extractReviewLifecycleClaimV1(observation.body, diffHunk);
    if (
      Buffer.byteLength(canonicalJson(claim), "utf8") >
      Math.min(
        input.maxPromptBytes,
        lifecycleVerificationContract.maxClaimBytes,
      )
    )
      return null;
    if (
      createHash("sha256")
        .update(`${lifecycleVerificationContract.executor}:claim\0`)
        .update(canonicalJson(claim))
        .digest("hex") !== witness.claimHash
    )
      return null;
    const histories = await input.history.read(input.scope, [witness.threadId]);
    if (histories.length !== 1 || histories[0]!.threadId !== witness.threadId)
      return null;
    const history = histories[0]!;
    const cut = history.historyCut;
    if (
      !cut ||
      !Number.isSafeInteger(history.version) ||
      history.version < 0 ||
      !Number.isSafeInteger(cut.activationVersion) ||
      cut.activationVersion < 1 ||
      !/^[a-f0-9]{64}$/.test(cut.writerDigest) ||
      new Date(cut.activatedAt).toISOString() !== cut.activatedAt ||
      witness.resolutionHistory.historyCut !== cut.activatedAt ||
      witness.resolutionHistory.guardVersion !== String(history.version)
    )
      return null;
    if (
      cut.bootstrap &&
      (!/^[a-f0-9]{64}$/.test(cut.bootstrap.executorSetHash) ||
        !/^[a-f0-9]{64}$/.test(cut.bootstrap.proofHash) ||
        new Date(cut.bootstrap.retiredAt).toISOString() !==
          cut.bootstrap.retiredAt ||
        new Date(cut.bootstrap.activationCut).toISOString() !==
          cut.bootstrap.activationCut ||
        Date.parse(cut.bootstrap.retiredAt) >
          Date.parse(cut.bootstrap.activationCut))
    )
      return null;
    const decision = evaluateResolutionHistory({
      history,
      parentCreatedAt: witness.parentCreatedAt,
      isResolved: false,
    });
    if (decision.status !== "eligible") return null;
    const state =
      decision.historyStatus === "no_prior_rr_resolution"
        ? "no_prior_since_creation"
        : "before_cut_unobserved";
    if (witness.resolutionHistory.state !== state) return null;
    return claim;
  } catch {
    return null;
  }
}
