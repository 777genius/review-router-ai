import { it, expect } from "vitest";
import { createHash } from "node:crypto";
import { CanonicalReviewV2ProjectionAdapter } from "./review-v2-publication-payloads";
import {
  ReviewPublicationOperationPlanningService,
  ReviewPublicationOperationIdentityVersion,
  ReviewPublicationOperationState,
  ReviewPublicationKind,
} from "@reviewrouter/features-review-publishing/v2";
import { GitLabReviewV2PublicationClient } from "@reviewrouter/features-review-publishing/v2/composition";
import { gitLabDotCom } from "@reviewrouter/shared/scm";
import { multiFixture } from "./test-fixtures/related-target-multilane-fixture";
import { verifiedActionDirectory } from "./test-fixtures/action-checkout-preflight";
const actionDirectory = process.env.REVIEW_ROUTER_ACTION_DIR;
const actionSha = "6620d85baf80582f9a7d73ad89ee65c1a0dc26e6";

// Run with REVIEW_ROUTER_ACTION_DIR=/absolute/path/to/action pnpm exec vitest
// run apps/worker/src/review-related-target-cross-repository.test.ts. The
// checkout must be clean and at actionSha. An unset path is explicitly skipped.
// Synthetic HTTP and observations do not establish a live GitLab/model E2E.
it.skipIf(!actionDirectory)(
  "retains and resolves one synthetic GitLab discussion across Action generations",
  async () => {
    const a = await verifiedActionDirectory(actionDirectory!, actionSha, 462);
    const { BuildCurrentReviewProjection } = await import(
      `${a}/src/review-projection/application/build-current-review-projection.ts`
    );
    const { LegacyReviewProjectionPolicyAdapter } = await import(
      `${a}/src/review-projection/infrastructure/legacy/legacy-review-projection-policy-adapter.ts`
    );
    const { DEFAULT_CONFIG } = await import(`${a}/src/config/defaults.ts`);
    const { REVIEW_PROJECTION_ABSOLUTE_LIMITS } = await import(
      `${a}/src/review-projection/domain/review-projection-limits.ts`
    );
    const policy = new LegacyReviewProjectionPolicyAdapter({
      ...DEFAULT_CONFIG,
      inlineMinAgreement: 1,
      reviewThreadLifecycle: "resolve",
    });
    const head = "a".repeat(40),
      base = "b".repeat(40),
      revision = "c".repeat(64);
    const inventory = {
      inventoryVersion: "review_lifecycle_inventory.v1",
      loadedForHeadSha: head,
      lifecycleStateHash: "state-1",
      commandLedgerWatermark: "ledger-1",
      complete: true,
      warnings: [],
      targets: [],
    };
    const build = new BuildCurrentReviewProjection({
      lifecycleInventory: { loadCurrent: async () => inventory },
      findingPolicy: policy,
      lifecyclePolicy: policy,
      presentationPolicy: policy,
      mergeGatePolicy: policy,
      limits: REVIEW_PROJECTION_ABSOLUTE_LIMITS,
    });
    const finding = {
      sourceFindingId: "finding-1",
      category: "correctness",
      normalizedFailureModeHash: "failure-mode-1",
      severity: "major",
      title: "Wrong invoice total",
      message:
        "The added expression adds price and quantity; multiply instead.",
      filePath: "invoice.py",
      line: 2,
      startLine: 2,
      endLine: 2,
      providerIds: ["ocr"],
      providerVoteKeys: ["ocr/account"],
      observationIds: ["observation-1"],
      anchorVerified: true,
    };
    const result = await build.execute({
      projectionPolicyVersion: "review-projection-policy.v6-comparison",
      authoritativeObservationIds: ["observation-1"],
      scope: {
        scmRepositoryIdentityId: "s",
        pullRequestNumber: 1,
        baseSha: base,
        reviewedHeadSha: head,
        reviewRevisionHash: revision,
      },
      presentation: {
        title: "Invoice test",
        author: "test",
        additions: 1,
        deletions: 1,
      },
      providerExecution: { plannedProviders: 1, succeededProviders: 1 },
      currentFindings: [finding],
      priorLineageHints: [],
      lifecycleRevalidations: [],
      coverage: {
        state: "complete",
        mode: "full",
        totalFiles: 1,
        reviewedFiles: 1,
        unreviewedFiles: 0,
        limitations: [],
      },
      revisionFiles: [
        {
          path: "invoice.py",
          status: "modified",
          patch:
            "@@ -1 +1,2 @@\n def total(price, quantity):\n+    return price + quantity",
        },
      ],
      diff: "diff --git a/invoice.py b/invoice.py\n@@ -1 +1,2 @@\n def total(price, quantity):\n+    return price + quantity",
      failOnSeverity: "major",
    });
    const permit = {
      workspaceId: "w",
      repositoryConnectionId: "r",
      scmRepositoryIdentityId: "s",
      pullRequestNumber: 1,
      executionId: "exec-1",
      generation: 1n,
      authorizationId: "auth-1",
      producerReleaseId: "release-1",
      reviewedHeadSha: head,
      reviewRevisionHash: revision,
      projectionHash: result.projectionHash,
      lifecycleStateHash: "state-1",
      commandLedgerWatermark: 1n,
      permitEpoch: 1n,
      publicationSafetyDecisionHash: "d".repeat(64),
      publicationNotAfter: new Date("2027-12-01T00:00:00Z"),
    };
    const artifact = {
      artifactId: "artifact-1",
      executionId: "exec-1",
      generation: 1n,
      reviewedHeadSha: head,
      reviewRevisionHash: revision,
      coverageState: "completed",
      projectionEnvelopeVersion: 1,
      projectionEnvelopeJson: result.canonicalJson,
      projectionHash: result.projectionHash,
      byteCount: result.byteCount,
      findingCount: result.findingCount,
      lifecycleStateHash: "state-1",
      commandLedgerWatermark: 1n,
      projectionPolicyVersion: "review-projection-policy.v6-comparison",
      publicationPermit: permit,
      createdAt: new Date("2027-01-01T00:00:00Z"),
      retainUntil: new Date("2027-12-01T00:00:00Z"),
    };
    const adapter = new CanonicalReviewV2ProjectionAdapter(
      {
        findArtifact: async () => ({
          artifact,
          protocolLimitsProfileId: "limits-1",
          limitsDigest: "8".repeat(64),
        }),
      } as never,
      async () => "gitlab",
    );
    const envelope = await adapter.publicationEnvelope(artifact as never);
    const planner = new ReviewPublicationOperationPlanningService({
      findReleaseBoundLimits: async () => ({
        producerReleaseId: "release-1",
        protocolLimitsProfileId: "limits-1",
        limitsDigest: "8".repeat(64),
        maxPublicationOperations: 20,
        maxPublicationChunks: 20,
        maxPublicationBodyBytes: 1000000,
        maxReconciliationDurationMs: 60000,
      }),
    });
    const plans = await planner.plan({
      identity: {
        publicationAttemptId: "publication-1",
        version: ReviewPublicationOperationIdentityVersion.AttemptScopedV2,
      },
      envelope: envelope!,
    });
    const inline = plans.find(
      (p) => p.publicationKind === ReviewPublicationKind.SubmittedReview,
    )!;
    const operation = {
      ...inline,
      publicationAttemptId: "publication-1",
      state: ReviewPublicationOperationState.Planned,
    };
    await adapter.resolve({
      permit: permit as never,
      operation,
    } as never);
    const discussionId = "d".repeat(40);
    const summaryDiscussionId = "9".repeat(40);
    let saved: Record<string, unknown> | null = null;
    let summaryNote: Record<string, unknown> | null = null;
    // Only positioned discussion POSTs count as inline findings.
    let postCount = 0;
    const fetchImpl = async (
      url: string | URL | Request,
      init?: RequestInit,
    ) => {
      const path = String(url);
      let value: unknown;
      if (path.endsWith("/user")) value = { id: 42 };
      else if (path.includes("/versions?"))
        value = [
          {
            head_commit_sha: head,
            base_commit_sha: base,
            start_commit_sha: base,
          },
        ];
      else if (path.includes("/diffs?"))
        value = [
          {
            old_path: "invoice.py",
            new_path: "invoice.py",
            diff: "@@ -1 +1,2 @@\n def total(price, quantity):\n+    return price + quantity",
          },
        ];
      else if (path.includes("/discussions") && init?.method === "POST") {
        const req = JSON.parse(String(init.body));
        if (req.position) {
          postCount++;
          saved = {
            id: 11,
            author: { id: 42 },
            body: req.body,
            position: req.position,
            system: false,
            resolvable: true,
            resolved: false,
          };
          value = { id: discussionId, notes: [saved] };
        } else {
          summaryNote = { id: 12, author: { id: 42 }, body: req.body };
          value = { id: summaryDiscussionId, notes: [summaryNote] };
        }
      } else if (
        path.endsWith("/discussions/" + discussionId) &&
        init?.method === "PUT"
      ) {
        if (saved) saved.resolved = true;
        value = { id: discussionId, notes: [saved] };
      } else if (path.endsWith("/discussions/" + discussionId))
        value = { id: discussionId, notes: [saved] };
      else if (path.includes("/discussions?"))
        value = [
          ...(saved ? [{ id: discussionId, notes: [saved] }] : []),
          ...(summaryNote
            ? [{ id: summaryDiscussionId, notes: [summaryNote] }]
            : []),
        ];
      else throw new Error(`unexpected:${path}`);
      return new Response(JSON.stringify(value), {
        headers: { "content-type": "application/json" },
      });
    };
    const client = new GitLabReviewV2PublicationClient({
      projectId: "1",
      botUserId: "42",
      token: "synthetic-token",
      permit: permit as never,
      payloads: adapter,
      assertCurrent: async () => {},
      assertRevision: async () => {},
      instance: gitLabDotCom(fetchImpl as typeof fetch),
    });
    const obj = await client.applyOperation({
      operation: operation as never,
      capability: {} as never,
    });
    expect(obj.externalObjectId).toBe(`gitlab-discussion:${discussionId}:11`);
    expect(postCount).toBe(1);
    const lineage = result.envelope.snapshot.lineageHints[0].lineageId;
    const targetId =
      "rrt_" +
      createHash("sha256")
        .update(`${discussionId}\n11\n${lineage}`)
        .digest("hex")
        .slice(0, 16);
    const head2 = "e".repeat(40),
      revision2 = "f".repeat(64);
    const fixture = await multiFixture(false, false, {
      head: head2,
      revision: revision2,
      targetId,
      fingerprint: lineage,
      threadId: discussionId,
      parentBody: String((saved as Record<string, unknown> | null)?.body),
      parentId: "11",
      path: "invoice.py",
      line: 2,
      oldLine: null,
      newLine: 2,
      previousHead: "a".repeat(40),
      title: "Wrong invoice total",
      message:
        "The added expression adds price and quantity; multiply instead.",
    });
    const rows = fixture.projection.relatedTargetSourceLedger;
    const target = {
      targetId,
      threadId: discussionId,
      trustedMarker: lineage,
      title: finding.title,
      message: finding.message,
      severity: "major",
      originalPath: "invoice.py",
      currentPath: "invoice.py",
      originalLine: 2,
      currentLine: 2,
      parentCommentUpdatedAt: "2027-01-01T00:00:00.000Z",
      threadCommentCount: 1,
      threadStateHash: "1".repeat(64),
      disposition: "active",
      viewerCanResolve: true,
    };
    const inventory2 = {
      ...inventory,
      loadedForHeadSha: head2,
      targets: [target],
    };
    const build2 = new BuildCurrentReviewProjection({
      lifecycleInventory: { loadCurrent: async () => inventory2 },
      findingPolicy: policy,
      lifecyclePolicy: policy,
      presentationPolicy: policy,
      mergeGatePolicy: policy,
      limits: REVIEW_PROJECTION_ABSOLUTE_LIMITS,
    });
    const prior = result.envelope.snapshot.lineageHints;
    const second = await build2.execute({
      projectionPolicyVersion: "review-projection-policy.v6-comparison",
      authoritativeObservationIds: ["obs-1", "obs-2"],
      scope: {
        scmRepositoryIdentityId: "s",
        pullRequestNumber: 1,
        baseSha: base,
        reviewedHeadSha: head2,
        reviewRevisionHash: revision2,
      },
      presentation: {
        title: "Invoice test",
        author: "test",
        additions: 2,
        deletions: 1,
      },
      providerExecution: { plannedProviders: 1, succeededProviders: 1 },
      currentFindings: rows.map((row, i) => ({
        ...finding,
        sourceFindingId: row.sourceFindingId,
        normalizedFailureModeHash: "d".repeat(64),
        observationIds: [row.observationId],
        providerVoteKeys: [fixture.votes[i]],
      })),
      priorLineageHints: prior,
      lifecycleRevalidations: [],
      relatedTarget: {
        sources: rows.map((row, i) => ({
          sourceFindingId: row.sourceFindingId,
          observationId: row.observationId,
          findingIndex: 0,
          providerVoteIdentityHash: fixture.votes[i],
          comparisons: [{ targetId, verdict: "same" }],
        })),
        targetSetsByObservation: new Map(
          rows.map((row) => [row.observationId, [targetId]]),
        ),
      },
      coverage: {
        state: "complete",
        mode: "full",
        totalFiles: 1,
        reviewedFiles: 1,
        unreviewedFiles: 0,
        limitations: [],
      },
      revisionFiles: [
        {
          path: "invoice.py",
          status: "modified",
          patch:
            "@@ -1 +1,3 @@\n def total(price, quantity):\n+    return price + quantity\n+    # neighbor",
        },
      ],
      diff: "diff --git a/invoice.py b/invoice.py\n@@ -1 +1,3 @@\n def total(price, quantity):\n+    return price + quantity\n+    # neighbor",
      failOnSeverity: "major",
    });
    expect(second.envelope.publishing.inlineReviewChunks).toEqual([]);
    expect(second.envelope.occurrences[0].lineageId).toBe(lineage);
    (fixture.permit as { projectionHash: string }).projectionHash =
      second.projectionHash;
    (
      fixture.snapshot.artifact as {
        projectionHash: string;
        projectionEnvelopeJson: string;
      }
    ).projectionHash = second.projectionHash;
    (
      fixture.snapshot.artifact as {
        projectionHash: string;
        projectionEnvelopeJson: string;
      }
    ).projectionEnvelopeJson = second.canonicalJson;
    expect(await fixture.verify()).toBe(true);
    fixture.setEdited(true);
    expect(await fixture.verify()).toBe(false);
    fixture.setEdited(false);

    const permit2 = {
      ...permit,
      executionId: "exec-2",
      generation: 2n,
      authorizationId: "auth-2",
      reviewedHeadSha: head2,
      reviewRevisionHash: revision2,
      projectionHash: second.projectionHash,
    };
    const artifact2 = {
      ...artifact,
      artifactId: "artifact-2",
      executionId: "exec-2",
      generation: 2n,
      reviewedHeadSha: head2,
      reviewRevisionHash: revision2,
      projectionHash: second.projectionHash,
      projectionEnvelopeJson: second.canonicalJson,
      byteCount: second.byteCount,
      findingCount: second.findingCount,
      publicationPermit: permit2,
    };
    const adapter2 = new CanonicalReviewV2ProjectionAdapter(
      {
        findArtifact: async () => ({
          artifact: artifact2,
          protocolLimitsProfileId: "limits-1",
          limitsDigest: "8".repeat(64),
        }),
      } as never,
      async () => "gitlab",
    );
    const envelope2 = await adapter2.publicationEnvelope(artifact2 as never);
    const plans2 = await planner.plan({
      identity: {
        publicationAttemptId: "publication-2",
        version: ReviewPublicationOperationIdentityVersion.AttemptScopedV2,
      },
      envelope: envelope2!,
    });
    expect(
      plans2.filter(
        (plan) =>
          plan.publicationKind === ReviewPublicationKind.SubmittedReview,
      ),
    ).toEqual([]);
    const summary2 = plans2.find(
      (plan) => plan.publicationKind === ReviewPublicationKind.Summary,
    );
    expect(summary2).toBeDefined();
    const client2 = new GitLabReviewV2PublicationClient({
      projectId: "1",
      botUserId: "42",
      token: "synthetic-token",
      permit: permit2 as never,
      payloads: adapter2,
      assertCurrent: async () => {},
      assertRevision: async () => {},
      instance: gitLabDotCom(fetchImpl as typeof fetch),
    });
    const summaryResult = await client2.applyOperation({
      operation: {
        ...summary2!,
        publicationAttemptId: "publication-2",
        state: ReviewPublicationOperationState.Planned,
      } as never,
      capability: {} as never,
    });
    expect(summaryResult.externalObjectId).toBe(
      `gitlab-discussion:${summaryDiscussionId}:12`,
    );
    const originalThread = await fetchImpl(
      `https://gitlab.com/api/v4/projects/1/merge_requests/1/discussions/${discussionId}`,
    );
    expect(await originalThread.json()).toMatchObject({
      id: discussionId,
      notes: [{ id: 11, resolved: false }],
    });
    expect(postCount).toBe(1);

    const head3 = "4".repeat(40),
      revision3 = "5".repeat(64),
      inventory3 = { ...inventory2, loadedForHeadSha: head3 };
    const build3 = new BuildCurrentReviewProjection({
      lifecycleInventory: { loadCurrent: async () => inventory3 },
      findingPolicy: policy,
      lifecyclePolicy: policy,
      presentationPolicy: policy,
      mergeGatePolicy: policy,
      limits: REVIEW_PROJECTION_ABSOLUTE_LIMITS,
    });
    const third = await build3.execute({
      projectionPolicyVersion:
        "review-projection-policy.v7-lifecycle-verification",
      authoritativeObservationIds: ["observation-3"],
      scope: {
        scmRepositoryIdentityId: "s",
        pullRequestNumber: 1,
        baseSha: base,
        reviewedHeadSha: head3,
        reviewRevisionHash: revision3,
      },
      presentation: {
        title: "Invoice test",
        author: "test",
        additions: 1,
        deletions: 1,
      },
      providerExecution: { plannedProviders: 1, succeededProviders: 1 },
      currentFindings: [],
      priorLineageHints: second.envelope.snapshot.lineageHints,
      lifecycleRevalidations: [],
      lifecycleVerification: {
        plannedProviderVoteKeys: ["verifier/account"],
        mode: "resolve",
        observations: [
          {
            targetId,
            threadId: discussionId,
            fingerprint: lineage,
            threadStateHash: target.threadStateHash,
            parentCommentUpdatedAt: target.parentCommentUpdatedAt,
            reviewedHeadSha: head3,
            providerVoteKey: "verifier/account",
            observationId: "observation-3",
            verdict: "resolved",
            confidence: 0.99,
            reasonCodes: ["accepted_verification"],
          },
        ],
      },
      coverage: {
        state: "complete",
        mode: "full",
        totalFiles: 1,
        reviewedFiles: 1,
        unreviewedFiles: 0,
        limitations: [],
      },
      revisionFiles: [
        {
          path: "invoice.py",
          status: "modified",
          patch:
            "@@ -1 +1,2 @@\n def total(price, quantity):\n+    return price * quantity",
        },
      ],
      diff: "diff --git a/invoice.py b/invoice.py\n@@ -1 +1,2 @@\n def total(price, quantity):\n+    return price * quantity",
      failOnSeverity: "major",
    });
    expect(third.envelope.publishing.lifecycle[0]).toMatchObject({
      targetId,
      threadId: discussionId,
      verdict: "resolved",
      mutationEligible: true,
    });
    const permit3 = {
      ...permit,
      executionId: "exec-3",
      generation: 3n,
      authorizationId: "auth-3",
      reviewedHeadSha: head3,
      reviewRevisionHash: revision3,
      projectionHash: third.projectionHash,
    };
    const artifact3 = {
      ...artifact,
      projectionPolicyVersion:
        "review-projection-policy.v7-lifecycle-verification",
      artifactId: "artifact-3",
      executionId: "exec-3",
      generation: 3n,
      reviewedHeadSha: head3,
      reviewRevisionHash: revision3,
      projectionHash: third.projectionHash,
      projectionEnvelopeJson: third.canonicalJson,
      byteCount: third.byteCount,
      findingCount: third.findingCount,
      publicationPermit: permit3,
    };
    const adapter3 = new CanonicalReviewV2ProjectionAdapter(
      {
        findArtifact: async () => ({
          artifact: artifact3,
          protocolLimitsProfileId: "limits-1",
          limitsDigest: "8".repeat(64),
        }),
      } as never,
      async () => "gitlab",
    );
    const envelope3 = await adapter3.publicationEnvelope(artifact3 as never);
    const plans3 = await planner.plan({
      identity: {
        publicationAttemptId: "publication-3",
        version: ReviewPublicationOperationIdentityVersion.AttemptScopedV2,
      },
      envelope: envelope3!,
    });
    const resolution = plans3.find(
      (p) => p.publicationKind === ReviewPublicationKind.ThreadLifecycle,
    )!;
    const operation3 = {
      ...resolution,
      publicationAttemptId: "publication-3",
      state: ReviewPublicationOperationState.Planned,
    };
    const client3 = new GitLabReviewV2PublicationClient({
      projectId: "1",
      botUserId: "42",
      token: "synthetic-token",
      permit: permit3 as never,
      payloads: adapter3,
      assertCurrent: async () => {},
      assertRevision: async () => {},
      instance: gitLabDotCom(fetchImpl as typeof fetch),
    });
    const obj3 = await client3.applyOperation({
      operation: operation3 as never,
      capability: {} as never,
    });
    expect(obj3.externalObjectId).toBe(`gitlab-thread:${discussionId}`);
    expect((saved as Record<string, unknown> | null)?.resolved).toBe(true);
    expect(postCount).toBe(1);
  },
);
