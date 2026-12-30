import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { canonicalJson } from "@reviewrouter/features-review-run-control";
import {
  extractReviewLifecycleClaimV1,
  lifecycleVerificationContract,
  type ReviewLifecycleTargetWitness,
} from "@reviewrouter/shared";
import { readVerifiedFindingPairLiveSource } from "./review-finding-pair-live-source";
import { prepareFindingPairRequest } from "./review-finding-pair-prepare-request";
import { verifyRelatedTargetContextLive } from "./review-action-v2-related-target-context";

const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const head = "a".repeat(40),
  body =
    "**Major - Broken handling**\n\nThe error is ignored.\n\n<!-- review-router-finding:bbbbbbbbbbbbbbbbbbbbbbbb -->";
const scope = {
  workspaceId: "w",
  repositoryConnectionId: "r",
  scmRepositoryIdentityId: "s",
  pullRequestNumber: 1,
};
const created = "2026-01-02T00:00:00.000Z",
  cut = "2026-01-01T00:00:00.000Z";
function fixture(provider: "github" | "gitlab") {
  const hunk = provider === "github" ? "@@ -1 +1 @@" : null;
  const claim = extractReviewLifecycleClaimV1(body, hunk);
  const witness: ReviewLifecycleTargetWitness = {
    targetId: "target",
    threadId: "thread",
    fingerprint: "b".repeat(24),
    parentId: "parent",
    parentCreatedAt: created,
    parentUpdatedAt: created,
    parentBodyHash: digest(body),
    claimHash: digest(
      `${lifecycleVerificationContract.executor}:claim\0${canonicalJson(claim)}`,
    ),
    commentStateHash: digest("comments"),
    ledgerWatermark: "0",
    originalPath: "src/a.ts",
    currentPath: "src/a.ts",
    originalLine: 1,
    currentLine: 2,
    severity: "major",
    resolutionHistory: {
      historyCut: cut,
      guardVersion: "1",
      state: "no_prior_since_creation",
    },
  };
  const target = {
    targetId: "target",
    threadId: "thread",
    markerFingerprint: witness.fingerprint,
    threadStateHash: witness.commentStateHash,
    isResolved: false,
    parentOwnedByIntegration: true,
    hasRelevantInteractionAfterParent: false,
    parentCreatedAt: new Date(created),
    parentCommentId: "parent",
    parentBodyHash: witness.parentBodyHash,
    lastRelevantChangeAt: new Date(created),
  };
  const observation =
    provider === "github"
      ? {
          targetId: "target",
          body,
          diffHunk: hunk,
          parentUpdatedAt: created,
          parentPath: "src/a.ts",
          parentLine: 2,
          parentOriginalLine: 1,
          threadPath: "src/a.ts",
          threadLine: 2,
          threadOriginalLine: 1,
        }
      : {
          targetId: "target",
          body,
          parentUpdatedAt: created,
          position: {
            oldPath: "src/a.ts",
            newPath: "src/a.ts",
            oldLine: 1,
            newLine: 2,
            headSha: head,
          },
        };
  const live = {
    status: "available" as const,
    reviewedHeadSha: head,
    commandLedgerWatermark: 0n,
    targets: [target],
    observations: [observation],
  };
  const history = {
    threadId: "thread",
    version: 1,
    historyCut: {
      activatedAt: cut,
      activationVersion: 1,
      writerDigest: "c".repeat(64),
    },
    confirmed: null,
    pending: [],
  };
  return {
    claim,
    witness,
    target,
    observation,
    live,
    history,
    run: () =>
      readVerifiedFindingPairLiveSource({
        source: { provider, resolveForReview: async () => live } as never,
        history: { read: async () => [history] },
        scope,
        expectedHead: head,
        maxPromptBytes: 98304,
        witness,
      }),
  };
}

describe.each(["github", "gitlab"] as const)(
  "$0 live pair provenance",
  (provider) => {
    it("prepares transient wire bytes only after a matching second capture", async () => {
      const f = fixture(provider);
      const commitment = {
        version: 1,
        executionId: "execution",
        workSlotId: "slot",
        headSha: head,
        reviewRevisionHash: "1".repeat(64),
        staticPlanHash: "2".repeat(64),
        inventoryHash: "3".repeat(64),
        pairs: [
          {
            observationId: "observation",
            payloadHash: "4".repeat(64),
            findingIndex: 0,
            findingHash: "5".repeat(64),
            targetId: "target",
            fingerprint: f.witness.fingerprint,
            targetStateHash: "6".repeat(64),
          },
        ],
      };
      const finding = {
        category: "correctness",
        normalizedFailureModeHash: "a".repeat(64),
        severity: "major",
        title: "Unhandled error",
        message: "The error is ignored.",
        evidence: [],
        path: "src/a.ts",
        startLine: 1,
        endLine: 1,
        placementConfidence: 0.75,
        suggestion: null,
      };
      const captured = {
        commitment,
        commitmentHash: "7".repeat(64),
        pairs: [{ target: f.witness, finding }],
        route: {
          scope,
          snapshotCanonicalJson: "private",
          normalization: "gateway-responses-v1",
          model: "model",
          maxPromptBytes: 98304,
          maxOutputTokens: 512,
        },
      };
      const readForRequestV7 = vi.fn().mockResolvedValue(captured);
      const input = {
        repository: { readForRequestV7 } as never,
        authority: {
          authorizationId: "auth",
          workspaceId: "w",
          repositoryConnectionId: "r",
          leaseId: "lease",
          leaseCapabilityId: "cap",
          ownerIdHash: "a".repeat(64),
          fencingToken: 1n,
        },
        commitment,
        source: { provider, resolveForReview: async () => f.live } as never,
        history: { read: async () => [f.history] },
      };
      const prepared = await prepareFindingPairRequest(input);
      expect(prepared).not.toBeNull();
      expect(prepared!.engineWireHash).toBe(
        createHash("sha256").update(prepared!.engineWireBytes).digest("hex"),
      );
      expect(prepared!.upstreamWireHash).toBe(
        createHash("sha256").update(prepared!.upstreamWireBytes).digest("hex"),
      );
      expect(readForRequestV7).toHaveBeenCalledTimes(2);
      readForRequestV7
        .mockReset()
        .mockResolvedValueOnce(captured)
        .mockResolvedValueOnce({ ...captured, commitmentHash: "8".repeat(64) });
      expect(await prepareFindingPairRequest(input)).toBeNull();
      readForRequestV7.mockReset().mockResolvedValue(captured);
      f.observation.body += " edited";
      expect(await prepareFindingPairRequest(input)).toBeNull();
      expect(readForRequestV7).toHaveBeenCalledTimes(1);
    });
    it("requires matching live source, complete witness and retained history", async () => {
      const f = fixture(provider);
      expect(await f.run()).toEqual(f.claim);
      f.target.hasRelevantInteractionAfterParent = true;
      expect(await f.run()).toBeNull();
      f.target.hasRelevantInteractionAfterParent = false;
      f.observation.body += " changed";
      expect(await f.run()).toBeNull();
      f.observation.body = body;
      f.live.reviewedHeadSha = "d".repeat(40);
      expect(await f.run()).toBeNull();
      f.live.reviewedHeadSha = head;
      f.history.version++;
      expect(await f.run()).toBeNull();
    });
    it("rejects an oversized full claim without truncation", async () => {
      const f = fixture(provider);
      const oversized = body + "x".repeat(5000);
      f.observation.body = oversized;
      f.target.parentBodyHash = digest(oversized);
      const mutable = f.witness as {
        parentBodyHash: string;
        claimHash: string;
      };
      mutable.parentBodyHash = digest(oversized);
      const claim = extractReviewLifecycleClaimV1(
        oversized,
        provider === "github" ? "@@ -1 +1 @@" : null,
      );
      mutable.claimHash = digest(
        `${lifecycleVerificationContract.executor}:claim\0${canonicalJson(claim)}`,
      );
      expect(await f.run()).toBeNull();
    });
    it("fails closed on claim, coordinates and resolution history mismatch", async () => {
      const f = fixture(provider);
      const witness = f.witness as {
        claimHash: string;
        currentLine: number | null;
        resolutionHistory: { state: string };
      };
      witness.claimHash = digest("different");
      expect(await f.run()).toBeNull();
      witness.claimHash = digest(
        `${lifecycleVerificationContract.executor}:claim\0${canonicalJson(f.claim)}`,
      );
      witness.currentLine = 99;
      expect(await f.run()).toBeNull();
      witness.currentLine = 2;
      witness.resolutionHistory.state = "effect_unknown";
      expect(await f.run()).toBeNull();
    });
  },
);

describe.each(["github", "gitlab"] as const)(
  "$0 adapter to source verifier",
  (provider) => {
    it("rereads the actual adapter and rejects a human edit", async () => {
      const {
        GitHubReviewPublicationLifecycleAdapter,
        GitLabReviewPublicationLifecycleAdapter,
      } =
        await import("@reviewrouter/features-review-publishing/v2/composition");
      const { gitLabDotCom } = await import("@reviewrouter/shared/scm");
      let currentBody = body;
      let updated = created;
      const threadId = "e".repeat(40),
        parentId = provider === "github" ? "parent" : "101";
      const github = new GitHubReviewPublicationLifecycleAdapter(
        {
          resolve: async () => ({
            githubInstallationId: "1",
            githubRepositoryId: "2",
            repositoryFullName: "owner/repo",
            owner: "owner",
            repo: "repo",
          }),
        },
        {
          create: async () => ({
            graphql: async <T>(query: string) =>
              ({
                repository: {
                  pullRequest: {
                    headRefOid: head,
                    ...(query.includes("CommandLedger")
                      ? {
                          comments: {
                            pageInfo: { hasNextPage: false, endCursor: null },
                            nodes: [],
                          },
                        }
                      : {
                          reviewThreads: {
                            pageInfo: { hasNextPage: false, endCursor: null },
                            nodes: [
                              {
                                id: threadId,
                                isResolved: false,
                                path: "src/a.ts",
                                line: 2,
                                originalLine: 1,
                                comments: {
                                  pageInfo: {
                                    hasNextPage: false,
                                    endCursor: null,
                                  },
                                  nodes: [
                                    {
                                      id: parentId,
                                      body: currentBody,
                                      diffHunk: "@@ -1 +1 @@",
                                      path: "src/a.ts",
                                      line: 2,
                                      originalLine: 1,
                                      createdAt: created,
                                      publishedAt: created,
                                      updatedAt: updated,
                                      lastEditedAt:
                                        updated === created ? null : updated,
                                      viewerDidAuthor: true,
                                      author: {
                                        login: "review-router-ai[bot]",
                                      },
                                    },
                                  ],
                                },
                              },
                            ],
                          },
                        }),
                  },
                },
              }) as T,
          }),
        },
        { verify: async () => ({ status: "invalid" }) } as never,
        new Set(["review-router-ai[bot]"]),
      );
      const gitlab = new GitLabReviewPublicationLifecycleAdapter({
        resolveTarget: async () => ({
          projectId: "123",
          botUserId: "57",
          token: "test-only",
        }),
        resolveCurrentHead: async () => head,
        instance: gitLabDotCom(async (url) =>
          String(url).endsWith("/user")
            ? Response.json({ id: 57 })
            : Response.json([
                {
                  id: threadId,
                  notes: [
                    {
                      id: 101,
                      author: { id: 57, username: "bot" },
                      body: currentBody,
                      created_at: created,
                      updated_at: updated,
                      system: false,
                      resolvable: true,
                      resolved: false,
                      position: {
                        old_path: "src/a.ts",
                        new_path: "src/a.ts",
                        old_line: 1,
                        new_line: 2,
                        head_sha: head,
                      },
                    },
                  ],
                },
              ]),
        ),
      });
      const adapter = provider === "github" ? github : gitlab;
      const live = await adapter.resolveForReview(scope);
      if (live.status !== "available") throw new Error("fixture_live_missing");
      const target = live.targets[0]!;
      const expectedClaim = extractReviewLifecycleClaimV1(
        body,
        provider === "github" ? "@@ -1 +1 @@" : null,
      );
      const witness: ReviewLifecycleTargetWitness = {
        targetId: target.targetId,
        threadId,
        fingerprint: target.markerFingerprint,
        parentId,
        parentCreatedAt: created,
        parentUpdatedAt: created,
        parentBodyHash: digest(body),
        claimHash: digest(
          `${lifecycleVerificationContract.executor}:claim\0${canonicalJson(expectedClaim)}`,
        ),
        commentStateHash: target.threadStateHash,
        ledgerWatermark: "0",
        originalPath: "src/a.ts",
        currentPath: "src/a.ts",
        originalLine: 1,
        currentLine: 2,
        severity: "major",
        resolutionHistory: {
          historyCut: cut,
          guardVersion: "1",
          state: "no_prior_since_creation",
        },
      };
      const input = {
        source: {
          provider,
          resolveForReview: adapter.resolveForReview.bind(adapter),
        } as never,
        history: {
          read: async () => [
            {
              threadId,
              version: 1,
              historyCut: {
                activatedAt: cut,
                activationVersion: 1,
                writerDigest: "c".repeat(64),
              },
              confirmed: null,
              pending: [],
            },
          ],
        },
        scope,
        expectedHead: head,
        maxPromptBytes: 98304,
        witness,
      };
      expect(await readVerifiedFindingPairLiveSource(input)).toEqual(
        expectedClaim,
      );
      currentBody += " human edit";
      updated = "2026-01-03T00:00:00.000Z";
      expect(await readVerifiedFindingPairLiveSource(input)).toBeNull();
    });
  },
);

describe.each(["github", "gitlab"] as const)(
  "%s complete related-target inventory",
  (provider) => {
    it("compares full stale set and fails closed on omission or human interaction", async () => {
      const f = fixture(provider),
        id = "rrt_0123456789abcdef";
      const witness = { ...f.witness, targetId: id, currentLine: null };
      const target = { ...f.target, targetId: id };
      const o = f.observation as Record<string, unknown>;
      const observation =
        provider === "github"
          ? { ...o, targetId: id, parentLine: null, threadLine: null }
          : {
              ...o,
              targetId: id,
              position: {
                ...(o.position as object),
                headSha: "f".repeat(40),
                newLine: 1,
              },
            };
      const live = {
        ...f.live,
        targets: [target],
        observations: [observation],
      };
      const context = canonicalJson({
        version: 1,
        reviewedHeadSha: head,
        reviewRevisionHash: "d".repeat(64),
        lifecycleStateHash: "e".repeat(64),
        targets: [witness],
      });
      const input = {
        canonicalContext: context,
        expectedExecutionId: "exec",
        expectedWorkSlotId: "slot",
        expectedHeadSha: head,
        expectedReviewRevisionHash: "d".repeat(64),
        assignedPaths: ["src/a.ts"],
        source: { provider, resolveForReview: async () => live } as never,
        history: { read: async () => [f.history] },
        scope,
      };
      expect(await verifyRelatedTargetContextLive(input)).toBe(true);
      // Synthetic credential-like content: the accepted witness matches exactly,
      // yet no OCR context may be formed when the common policy redacts it.
      const sensitiveBody = body.replace(
        "The error is ignored.",
        "access_token=" + "x".repeat(24),
      );
      const sensitiveClaim = extractReviewLifecycleClaimV1(
        sensitiveBody,
        provider === "github" ? "@@ -1 +1 @@" : null,
      );
      const sensitiveWitness = {
        ...witness,
        parentBodyHash: digest(sensitiveBody),
        claimHash: digest(
          `${lifecycleVerificationContract.executor}:claim\0${canonicalJson(sensitiveClaim)}`,
        ),
      };
      const sensitiveTarget = {
        ...target,
        parentBodyHash: sensitiveWitness.parentBodyHash,
      };
      const sensitiveLive = {
        ...live,
        targets: [sensitiveTarget],
        observations: [{ ...observation, body: sensitiveBody }],
      };
      const sensitiveContext = canonicalJson({
        version: 1,
        reviewedHeadSha: head,
        reviewRevisionHash: "d".repeat(64),
        lifecycleStateHash: "e".repeat(64),
        targets: [sensitiveWitness],
      });
      expect(
        await verifyRelatedTargetContextLive({
          ...input,
          canonicalContext: sensitiveContext,
          source: {
            provider,
            resolveForReview: async () => sensitiveLive,
          } as never,
        }),
      ).toBe(false);
      const omitted = {
        ...input,
        canonicalContext: canonicalJson({
          version: 1,
          reviewedHeadSha: head,
          reviewRevisionHash: "d".repeat(64),
          lifecycleStateHash: "e".repeat(64),
          targets: [],
        }),
      };
      expect(await verifyRelatedTargetContextLive(omitted)).toBe(false);
      const interacted = {
        ...live,
        targets: [{ ...target, hasRelevantInteractionAfterParent: true }],
      };
      expect(
        await verifyRelatedTargetContextLive({
          ...input,
          source: {
            provider,
            resolveForReview: async () => interacted,
          } as never,
        }),
      ).toBe(false);
      let reads = 0;
      const changedAtEnd = { ...live, reviewedHeadSha: "b".repeat(40) };
      expect(
        await verifyRelatedTargetContextLive({
          ...input,
          source: {
            provider,
            resolveForReview: async () => (++reads >= 3 ? changedAtEnd : live),
          } as never,
        }),
      ).toBe(false);
      expect(reads).toBe(3);
    });
  },
);
