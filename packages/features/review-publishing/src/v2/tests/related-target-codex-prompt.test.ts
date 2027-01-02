import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { canonicalReviewPublicationJson as canonicalJson } from "../domain/canonical-review-publication-json";
import {
  OCR_RELATED_CONTEXT_OPEN,
  OCR_RELATED_CONTEXT_CLOSE,
  renderOcrRelatedTargetSuffix,
  extractReviewLifecycleClaimV1,
  lifecycleVerificationContract,
} from "@reviewrouter/shared";
import { verifyRelatedTargetContextLive } from "../infrastructure/related-target/review-related-target-context";

const head = "a".repeat(40),
  revision = "b".repeat(64);
const context = canonicalJson({
  version: 1,
  reviewedHeadSha: head,
  reviewRevisionHash: revision,
  lifecycleStateHash: "c".repeat(64),
  targets: [],
});
const base = {
  canonicalContext: context,
  expectedExecutionId: "execution",
  expectedWorkSlotId: "slot",
  expectedHeadSha: head,
  expectedReviewRevisionHash: revision,
  assignedPaths: ["src/a.ts"],
  source: {
    provider: "gitlab",
    resolveForReview: async () => ({
      status: "available",
      reviewedHeadSha: head,
      commandLedgerWatermark: 0n,
      targets: [],
      observations: [],
    }),
  } as never,
  history: { read: async () => [] },
  scope: {
    workspaceId: "w",
    repositoryConnectionId: "r",
    scmRepositoryIdentityId: "s",
    pullRequestNumber: 1,
  },
};

describe("Codex prompt live target binding", () => {
  it("binds the prompt to a live claim and rejects forged text or a human reply", async () => {
    const hash = (value: string) =>
      createHash("sha256").update(value).digest("hex");
    const targetId = "rrt_0123456789abcdef",
      fingerprint = "d".repeat(24),
      created = "2026-01-02T00:00:00.000Z",
      cut = "2026-01-01T00:00:00.000Z";
    const body = `**Major - Broken handling**\n\nThe error is ignored.\n\n<!-- review-router-finding:${fingerprint} -->`;
    const claim = extractReviewLifecycleClaimV1(body, null);
    const witness = {
      targetId,
      threadId: "thread",
      fingerprint,
      parentId: "parent",
      parentCreatedAt: created,
      parentUpdatedAt: created,
      parentBodyHash: hash(body),
      claimHash: hash(
        `${lifecycleVerificationContract.executor}:claim\0${canonicalJson(claim)}`,
      ),
      commentStateHash: hash("comments"),
      ledgerWatermark: "0",
      originalPath: "src/a.ts",
      currentPath: "src/a.ts",
      originalLine: 1,
      currentLine: null,
      severity: "major",
      resolutionHistory: {
        historyCut: cut,
        guardVersion: "1",
        state: "no_prior_since_creation",
      },
    };
    const target = {
      targetId,
      threadId: "thread",
      markerFingerprint: fingerprint,
      threadStateHash: witness.commentStateHash,
      isResolved: false,
      parentOwnedByIntegration: true,
      hasRelevantInteractionAfterParent: false,
      parentCreatedAt: new Date(created),
      parentCommentId: "parent",
      parentBodyHash: witness.parentBodyHash,
      lastRelevantChangeAt: new Date(created),
    };
    const observation = {
      targetId,
      body,
      parentUpdatedAt: created,
      position: {
        oldPath: "src/a.ts",
        newPath: "src/a.ts",
        oldLine: 1,
        newLine: null,
        headSha: head,
      },
    };
    const history = {
      read: async () => [
        {
          threadId: "thread",
          version: 1,
          historyCut: {
            activatedAt: cut,
            activationVersion: 1,
            writerDigest: "e".repeat(64),
          },
          confirmed: null,
          pending: [],
        },
      ],
    };
    const source = {
      provider: "gitlab",
      resolveForReview: async () => ({
        status: "available",
        reviewedHeadSha: head,
        commandLedgerWatermark: 0n,
        targets: [target],
        observations: [observation],
      }),
    } as never;
    const liveContext = canonicalJson({
      version: 1,
      reviewedHeadSha: head,
      reviewRevisionHash: revision,
      lifecycleStateHash: "c".repeat(64),
      targets: [witness],
    });
    const rendered = {
      targetId,
      path: "src/a.ts",
      line: 1,
      title: claim.title,
      message: claim.message,
      fingerprint,
      threadStateHash: witness.commentStateHash,
      parentUpdatedAt: created,
    };
    const prompt = `Review.${renderOcrRelatedTargetSuffix([rendered])}`;
    const input = {
      ...base,
      canonicalContext: liveContext,
      source,
      history,
      promptText: prompt,
    };
    expect(await verifyRelatedTargetContextLive(input, canonicalJson)).toBe(
      true,
    );
    const forged = `Review.${renderOcrRelatedTargetSuffix([{ ...rendered, message: "fabricated" }])}`;
    expect(
      await verifyRelatedTargetContextLive(
        { ...input, promptText: forged },
        canonicalJson,
      ),
    ).toBe(false);
    target.hasRelevantInteractionAfterParent = true;
    expect(await verifyRelatedTargetContextLive(input, canonicalJson)).toBe(
      false,
    );
  });
  it("requires one exact suffix rendered from the current live target set", async () => {
    const prompt = `Review the changes.${renderOcrRelatedTargetSuffix([])}`;
    const check = (promptText: string) =>
      verifyRelatedTargetContextLive({ ...base, promptText }, canonicalJson);
    expect(await check(prompt)).toBe(true);
    expect(await check("Review the changes.")).toBe(false);
    expect(await check(prompt.replace("untrusted data", "trusted data"))).toBe(
      false,
    );
    expect(await check(`${OCR_RELATED_CONTEXT_OPEN}\n${prompt}`)).toBe(false);
    expect(await check(`${OCR_RELATED_CONTEXT_CLOSE}\n${prompt}`)).toBe(false);
    expect(await check(prompt + " ")).toBe(false);
    expect(await check("x".repeat(262_144) + prompt)).toBe(false);
    expect(
      await verifyRelatedTargetContextLive(
        { ...base, promptText: prompt, ruleText: "{}" },
        canonicalJson,
      ),
    ).toBe(false);
  });
  it("rejects a prompt whose issued target set no longer matches live SCM", async () => {
    const prompt = `Review the changes.${renderOcrRelatedTargetSuffix([])}`;
    const source = {
      provider: "gitlab",
      resolveForReview: async () => ({
        status: "available",
        reviewedHeadSha: head,
        commandLedgerWatermark: 0n,
        targets: [
          {
            targetId: "other",
            isResolved: false,
            parentOwnedByIntegration: true,
            hasRelevantInteractionAfterParent: false,
          },
        ],
        observations: [
          {
            targetId: "other",
            position: {
              newPath: "src/a.ts",
              oldPath: "src/a.ts",
              newLine: null,
              oldLine: 1,
              headSha: head,
            },
          },
        ],
      }),
    } as never;
    expect(
      await verifyRelatedTargetContextLive(
        { ...base, promptText: prompt, source },
        canonicalJson,
      ),
    ).toBe(false);
  });
});
