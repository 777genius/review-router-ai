import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ReviewCoverageState,
  type FinalizedReviewProjectionArtifact,
} from "@reviewrouter/features-review-executions";
import {
  ReviewPublicationOperationPlanningService,
  ReviewPublicationKind,
  ReviewPublicationEffectStrategy,
  ReviewPublicationOperationRole,
  ReviewPublicationOperationIdentityVersion,
  ReviewPublicationOperationState,
} from "@reviewrouter/features-review-publishing/v2";
import { ReviewV2PublicationPayloadKind } from "@reviewrouter/features-review-publishing/v2";
import { CanonicalReviewV2ProjectionAdapter } from "./review-v2-publication-payloads";

describe("canonical review v2 projection adapter", () => {
  it("plans and restores an independent GitLab discussion for each finding", async () => {
    const artifact = finalizedArtifact();
    const adapter = new CanonicalReviewV2ProjectionAdapter(
      {
        async findArtifact() {
          return {
            artifact,
            protocolLimitsProfileId: "limits-1",
            limitsDigest: hash("8"),
          };
        },
      },
      async () => "gitlab",
    );
    const envelope = await adapter.publicationEnvelope(artifact);
    expect(envelope?.managedCheck).toBeNull();
    expect(envelope?.inlineReviews).toHaveLength(1);
    expect(envelope?.inlineReviews[0]?.delivery).toBe("submitted");
    const planner = new ReviewPublicationOperationPlanningService({
      async findReleaseBoundLimits() {
        return {
          producerReleaseId: "release-1",
          protocolLimitsProfileId: "limits-1",
          limitsDigest: hash("8"),
          maxPublicationOperations: 20,
          maxPublicationChunks: 20,
          maxPublicationBodyBytes: 1_000_000,
          maxReconciliationDurationMs: 60_000,
        };
      },
    });
    const plans = await planner.plan({
      identity: {
        publicationAttemptId: "publication-1",
        version: ReviewPublicationOperationIdentityVersion.AttemptScopedV2,
      },
      envelope: envelope!,
    });
    const inline = plans.find(
      (plan) => plan.publicationKind === ReviewPublicationKind.SubmittedReview,
    )!;
    expect(inline.effectStrategy).toBe(
      ReviewPublicationEffectStrategy.AppendOnlyCanonicalReceipt,
    );
    const payload = await adapter.resolve({
      permit: artifact.publicationPermit,
      operation: {
        ...inline,
        publicationAttemptId: "publication-1",
        state: ReviewPublicationOperationState.Planned,
      },
    });
    expect(payload).toMatchObject({
      kind: ReviewV2PublicationPayloadKind.SubmittedReview,
      markerHash: inline.markerHash,
      bodyHash: inline.bodyHash,
      comments: [expect.objectContaining({ line: 7 })],
    });
  });
  it("preserves the verification-time artifact and rejects malformed confirmation facts", async () => {
    const base = finalizedArtifact();
    const projection = JSON.parse(base.projectionEnvelopeJson);
    projection.publishing.summary.body =
      "2 fixes verified. Closure status as of projection: closure planned.";
    projection.publishing.check.summary = projection.publishing.summary.body;
    projection.publishing.lifecycle = ["tax-a", "tax-b"].map((targetId) => ({
      targetId,
      threadId: `thread-${targetId}`,
      verdict: "resolved",
      mutationEligible: true,
      verification: {
        targetId,
        semanticVerdict: "resolved",
        confirmationState: "fix_confirmed_thread_open",
        severity: "major",
        observationIds: ["observation-1"],
        providerVoteKeys: ["verifier/account"],
        reasonCodes: ["accepted_verification"],
        mutationStatus: "pending",
      },
    }));
    const projectionEnvelopeJson = canonicalJson(projection);
    const artifact = Object.freeze({
      ...base,
      projectionPolicyVersion:
        "review-projection-policy.v7-lifecycle-verification",
      projectionEnvelopeJson,
      projectionHash: hash(projectionEnvelopeJson),
      publicationPermit: {
        ...base.publicationPermit,
        projectionHash: hash(projectionEnvelopeJson),
      },
      byteCount: Buffer.byteLength(projectionEnvelopeJson),
    });
    const adapter = new CanonicalReviewV2ProjectionAdapter({
      async findArtifact() {
        return {
          artifact,
          protocolLimitsProfileId: "limits-1",
          limitsDigest: hash("8"),
        };
      },
    });
    const envelope = await adapter.publicationEnvelope(artifact);
    expect(envelope?.renderPolicyVersion).toBe(6);
    expect(artifact.projectionEnvelopeJson).toBe(projectionEnvelopeJson);
    expect(
      JSON.parse(artifact.projectionEnvelopeJson).publishing.summary
        .occurrenceCounts.resolved,
    ).toBe(0);
    projection.publishing.lifecycle[0].verification.targetId = "forged";
    await expect(
      adapter.publicationEnvelope({
        ...artifact,
        projectionEnvelopeJson: canonicalJson(projection),
      }),
    ).rejects.toThrow("publication_verification_invalid");
  });

  it.each(["github", "gitlab"] as const)(
    "plans a report-only verified fix as an independent %s reply",
    async (provider) => {
      const base = finalizedArtifact();
      const projection = JSON.parse(base.projectionEnvelopeJson);
      const targetId = "rrt_report_1";
      projection.publishing.lifecycle = [
        {
          targetId,
          threadId: "PRRT_report_1",
          verdict: "resolved",
          mutationEligible: false,
          verification: {
            targetId,
            semanticVerdict: "resolved",
            confirmationState: "fix_confirmed_thread_open",
            severity: "major",
            observationIds: ["observation-1"],
            providerVoteKeys: ["verifier/account"],
            reasonCodes: ["accepted_verification"],
            mutationStatus: "report_only",
          },
        },
      ];
      const projectionEnvelopeJson = canonicalJson(projection);
      const projectionHash = hash(projectionEnvelopeJson);
      const artifact = {
        ...base,
        projectionPolicyVersion:
          "review-projection-policy.v7-lifecycle-verification",
        projectionEnvelopeJson,
        projectionHash,
        publicationPermit: { ...base.publicationPermit, projectionHash },
      };
      const adapter = new CanonicalReviewV2ProjectionAdapter(
        {
          async findArtifact() {
            return {
              artifact,
              protocolLimitsProfileId: "limits-1",
              limitsDigest: hash("8"),
            };
          },
        },
        async () => provider,
      );
      const envelope = await adapter.publicationEnvelope(artifact);
      expect(envelope?.lifecycle).toHaveLength(1);
      expect(envelope?.lifecycle[0]).toMatchObject({
        semantic: "confirm_reply",
        chunkIndex: 0,
      });
      const planner = new ReviewPublicationOperationPlanningService({
        async findReleaseBoundLimits() {
          return {
            producerReleaseId: "release-1",
            protocolLimitsProfileId: "limits-1",
            limitsDigest: hash("8"),
            maxPublicationOperations: 20,
            maxPublicationChunks: 20,
            maxPublicationBodyBytes: 1_000_000,
            maxReconciliationDurationMs: 60_000,
          };
        },
      });
      const plan = await planner.plan({
        identity: {
          publicationAttemptId: "publication-report-only",
          version: ReviewPublicationOperationIdentityVersion.AttemptScopedV2,
        },
        envelope: envelope!,
      });
      const reply = plan.find(
        (item) => item.publicationKind === ReviewPublicationKind.ThreadReply,
      );
      expect(reply).toMatchObject({
        effectStrategy:
          ReviewPublicationEffectStrategy.AppendOnlyCanonicalReceipt,
        role: ReviewPublicationOperationRole.Standalone,
        required: true,
      });
      expect(
        plan.some(
          (item) =>
            item.publicationKind === ReviewPublicationKind.ThreadLifecycle,
        ),
      ).toBe(false);
      const payload = await adapter.resolve({
        permit: artifact.publicationPermit,
        operation: {
          ...reply!,
          publicationAttemptId: "publication-report-only",
          state: ReviewPublicationOperationState.Planned,
        },
      });
      expect(payload).toMatchObject({
        kind: ReviewV2PublicationPayloadKind.ThreadReply,
        threadId: "PRRT_report_1",
        targetId,
        markerHash: reply!.markerHash,
        bodyHash: reply!.bodyHash,
      });
      if (payload?.kind !== ReviewV2PublicationPayloadKind.ThreadReply)
        throw new Error("expected_native_thread_reply");
      expect(payload.body).toContain(
        "<!-- reviewrouter:fix-verified:v1:rrt_report_1 -->",
      );
      expect(payload.body).toContain(
        provider === "gitlab"
          ? "GitLab discussion resolution"
          : "GitHub thread resolution",
      );
    },
  );

  it("derives the same bounded payload identities used by planning and SCM", async () => {
    const artifact = finalizedArtifact();
    const adapter = new CanonicalReviewV2ProjectionAdapter({
      async findArtifact() {
        return {
          artifact,
          protocolLimitsProfileId: "limits-1",
          limitsDigest: hash("8"),
        };
      },
    });
    const envelope = await adapter.publicationEnvelope(artifact);
    expect(envelope).not.toBeNull();
    const planner = new ReviewPublicationOperationPlanningService({
      async findReleaseBoundLimits() {
        return {
          producerReleaseId: "release-1",
          protocolLimitsProfileId: "limits-1",
          limitsDigest: hash("8"),
          maxPublicationOperations: 20,
          maxPublicationChunks: 20,
          maxPublicationBodyBytes: 1_000_000,
          maxReconciliationDurationMs: 60_000,
        };
      },
    });
    const plans = await planner.plan({
      identity: {
        publicationAttemptId: "publication-1",
        version: ReviewPublicationOperationIdentityVersion.AttemptScopedV2,
      },
      envelope: envelope!,
    });
    expect(plans).toHaveLength(5);

    const payloads = await Promise.all(
      plans.map((plan) =>
        adapter.resolve({
          permit: artifact.publicationPermit,
          operation: {
            ...plan,
            publicationAttemptId: "publication-1",
            state: ReviewPublicationOperationState.Planned,
          },
        }),
      ),
    );
    expect(payloads.every(Boolean)).toBe(true);
    expect(payloads.map((payload) => payload?.kind)).toEqual([
      ReviewV2PublicationPayloadKind.Summary,
      ReviewV2PublicationPayloadKind.ManagedCheck,
      ReviewV2PublicationPayloadKind.PendingReviewCreate,
      ReviewV2PublicationPayloadKind.PendingReviewSubmit,
      ReviewV2PublicationPayloadKind.ThreadLifecycle,
    ]);
    expect(payloads[0]).toMatchObject({
      body: "One finding\n\n<!-- reviewrouter:summary:v2:test -->",
    });
    expect(payloads[2]).toMatchObject({
      body: "<!-- reviewrouter:inline:v2:test -->",
    });
    expect(payloads[3]).toMatchObject({
      body: "<!-- reviewrouter:inline:v2:test:submitted -->",
    });
    expect(
      payloads.every(
        (payload, index) =>
          payload?.bodyHash === plans[index]?.bodyHash &&
          payload?.markerHash === plans[index]?.markerHash,
      ),
    ).toBe(true);

    await expect(adapter.snapshotProjection(artifact)).resolves.toMatchObject({
      occurrences: [{ lineageId: "lineage-1" }],
      lineageHints: { hints: [{ lineageId: "lineage-1" }] },
    });
  });

  it("rejects noncanonical and malformed persisted projection envelopes", async () => {
    const artifact = finalizedArtifact();
    const adapter = new CanonicalReviewV2ProjectionAdapter({
      async findArtifact() {
        return null;
      },
    });
    const projection = JSON.parse(artifact.projectionEnvelopeJson);

    await expect(
      adapter.snapshotProjection({ ...artifact, projectionEnvelopeJson: "{" }),
    ).rejects.toThrow("review_v2_projection_invalid_json");
    await expect(
      adapter.snapshotProjection({
        ...artifact,
        projectionEnvelopeJson: JSON.stringify(projection, null, 2),
      }),
    ).rejects.toThrow("review_v2_projection_not_canonical");

    projection.publishing.summary.occurrenceCounts.new =
      Number.MAX_SAFE_INTEGER;
    projection.publishing.summary.occurrenceCounts.changed = 1;
    await expect(
      adapter.snapshotProjection({
        ...artifact,
        projectionEnvelopeJson: canonicalJson(projection),
      }),
    ).rejects.toThrow("review_v2_projection_shape_invalid");
  });

  it("rejects invalid snapshot occurrence and lineage identifiers", async () => {
    const artifact = finalizedArtifact();
    const adapter = new CanonicalReviewV2ProjectionAdapter({
      async findArtifact() {
        return null;
      },
    });
    const projection = JSON.parse(artifact.projectionEnvelopeJson);
    projection.occurrences[0].observationIds = [" invalid"];
    await expect(
      adapter.snapshotProjection({
        ...artifact,
        projectionEnvelopeJson: canonicalJson(projection),
      }),
    ).rejects.toThrow("identifier_invalid");

    projection.occurrences[0].observationIds = ["observation-1"];
    projection.snapshot.lineageHints[0].lineageId = "";
    await expect(
      adapter.snapshotProjection({
        ...artifact,
        projectionEnvelopeJson: canonicalJson(projection),
      }),
    ).rejects.toThrow("lineage_id_invalid");
  });

  it("publishes only an explicit generated narrative and withholds it for partial coverage", async () => {
    for (const partial of [false, true]) {
      const artifact = finalizedArtifact({
        partial,
        generatedMarkdown: "## Changes\n\nIndependent description",
      });
      const adapter = new CanonicalReviewV2ProjectionAdapter({
        async findArtifact() {
          return {
            artifact,
            protocolLimitsProfileId: "limits-1",
            limitsDigest: hash("8"),
          };
        },
      });
      const envelope = await adapter.publicationEnvelope(artifact);
      if (partial) {
        expect(envelope?.prDescription).toBeUndefined();
        continue;
      }
      expect(envelope?.prDescription).toBeDefined();
      const payload = await adapter.resolve({
        permit: artifact.publicationPermit,
        operation: {
          ...envelope!.prDescription!,
          publicationAttemptId: "publication-1",
          publicationOperationId: "description-1",
          publicationKind: ReviewPublicationKind.PrDescription,
          chunkIndex: 0,
          effectStrategy: ReviewPublicationEffectStrategy.MutableSingleton,
          role: ReviewPublicationOperationRole.Standalone,
          renderPolicyVersion: envelope!.renderPolicyVersion,
          targetCommitId: artifact.reviewedHeadSha,
          reviewRevisionHash: artifact.reviewRevisionHash,
          required: true,
          dependsOnOperationId: null,
          reconcileUntil: new Date("2026-07-23T12:30:00.000Z"),
          state: ReviewPublicationOperationState.Planned,
        },
      });
      expect(payload).toMatchObject({
        kind: ReviewV2PublicationPayloadKind.PrDescription,
        body: "<!-- review-router-summary:start -->\n## Changes\n\nIndependent description\n<!-- review-router-summary:end -->",
      });
    }
  });

  it("rejects a generated narrative beyond the UTF-8 byte bound", async () => {
    const artifact = finalizedArtifact({
      generatedMarkdown: "😀".repeat(2049),
    });
    const adapter = new CanonicalReviewV2ProjectionAdapter({
      async findArtifact() {
        return {
          artifact,
          protocolLimitsProfileId: "limits-1",
          limitsDigest: hash("8"),
        };
      },
    });
    await expect(adapter.publicationEnvelope(artifact)).rejects.toThrow(
      "publication_pr_description_markdown_invalid",
    );
  });

  it("publishes only the preserved summary for a partial v5 projection", async () => {
    const artifact = finalizedArtifact({ partial: true });
    const adapter = new CanonicalReviewV2ProjectionAdapter({
      async findArtifact() {
        return {
          artifact,
          protocolLimitsProfileId: "limits-1",
          limitsDigest: hash("8"),
        };
      },
    });

    const envelope = await adapter.publicationEnvelope(artifact);
    const planner = new ReviewPublicationOperationPlanningService({
      async findReleaseBoundLimits() {
        return {
          producerReleaseId: "release-1",
          protocolLimitsProfileId: "limits-1",
          limitsDigest: hash("8"),
          maxPublicationOperations: 20,
          maxPublicationChunks: 20,
          maxPublicationBodyBytes: 1_000_000,
          maxReconciliationDurationMs: 60_000,
        };
      },
    });
    const plans = await planner.plan({
      identity: {
        publicationAttemptId: "publication-1",
        version: ReviewPublicationOperationIdentityVersion.AttemptScopedV2,
      },
      envelope: envelope!,
    });
    const payload = await adapter.resolve({
      permit: artifact.publicationPermit,
      operation: {
        ...plans[0]!,
        publicationAttemptId: "publication-1",
        state: ReviewPublicationOperationState.Planned,
      },
    });

    expect(envelope).not.toBeNull();
    expect(plans).toHaveLength(1);
    expect(payload).toMatchObject({
      kind: ReviewV2PublicationPayloadKind.Summary,
      bodyHash: plans[0]?.bodyHash,
      markerHash: plans[0]?.markerHash,
    });
    if (payload?.kind !== ReviewV2PublicationPayloadKind.Summary) {
      throw new Error("expected_summary_payload");
    }
    expect(payload.body).toContain(
      "Review incomplete - 1 preliminary finding preserved",
    );
    expect(envelope?.managedCheck).toBeNull();
    expect(envelope?.inlineReviews).toEqual([]);
    expect(envelope?.lifecycle).toEqual([]);
  });
});

function finalizedArtifact(
  options: {
    readonly partial?: boolean;
    readonly generatedMarkdown?: string;
  } = {},
): FinalizedReviewProjectionArtifact {
  const partial = options.partial ?? false;
  const createdAt = new Date("2026-07-23T12:00:00.000Z");
  const publicationNotAfter = new Date("2026-07-23T12:10:00.000Z");
  const retainUntil = new Date("2026-08-23T12:00:00.000Z");
  const projectionEnvelopeJson = canonicalJson({
    commandLedgerWatermark: "2",
    coverage: { state: partial ? "partial" : "complete" },
    envelopeVersion: "review_projection.v1",
    lifecycleStateHash: hash("4"),
    occurrences: [
      {
        lineageId: "lineage-1",
        observationIds: ["observation-1"],
        placement: { kind: "inline" },
        providerVoteKeys: ["vote-1"],
        state: "new",
      },
    ],
    publishing: {
      ...(options.generatedMarkdown === undefined
        ? {}
        : {
            prDescription: {
              generatedMarkdown: options.generatedMarkdown,
              generationProvenance: {
                leaseId: "description-lease",
                providerIndex: 0,
                requestedModel: "requested",
                actualModel: "actual",
                providerRequestEnvelopeHash: hash("9"),
              },
            },
          }),
      check: {
        conclusion: "success",
        marker: "reviewrouter:check:v2:test",
        name: "ReviewRouter",
        summary: "All checks passed",
        title: "Review complete",
      },
      inlineReviewChunks: [
        {
          chunkIndex: 0,
          comments: [
            {
              body: "Finding body",
              line: 7,
              marker: "reviewrouter:finding:v2:test",
              path: "src/index.ts",
            },
          ],
          marker: "reviewrouter:inline:v2:test",
        },
      ],
      lifecycle: [
        {
          mutationEligible: true,
          targetId: "target-1",
          threadId: "THREAD_1",
          verdict: "resolved",
        },
      ],
      summary: {
        allClear: false,
        body: "One finding",
        marker: "reviewrouter:summary:v2:test",
        occurrenceCounts: {
          new: 1,
          reconfirmed: 0,
          changed: 0,
          carried_unverified: 0,
          resolved: 0,
          uncertain: 0,
          suppressed_by_human: 0,
        },
      },
    },
    snapshot: {
      lineageHints: [{ active: true, lineageId: "lineage-1" }],
    },
  });
  return {
    artifactId: "artifact-1",
    executionId: "execution-1",
    generation: 1n,
    reviewedHeadSha: "a".repeat(40),
    reviewRevisionHash: hash("2"),
    coverageState: partial
      ? ReviewCoverageState.Partial
      : ReviewCoverageState.Completed,
    projectionEnvelopeVersion: 1,
    projectionEnvelopeJson,
    projectionHash: hash("3"),
    byteCount: Buffer.byteLength(projectionEnvelopeJson),
    findingCount: 1,
    lifecycleStateHash: hash("4"),
    commandLedgerWatermark: 2n,
    projectionPolicyVersion: "review-projection-policy.v5-t0",
    publicationPermit: {
      workspaceId: "workspace-1",
      repositoryConnectionId: "repository-1",
      scmRepositoryIdentityId: "identity-1",
      pullRequestNumber: 42,
      executionId: "execution-1",
      generation: 1n,
      authorizationId: "authorization-1",
      producerReleaseId: "release-1",
      reviewedHeadSha: "a".repeat(40),
      reviewRevisionHash: hash("2"),
      projectionHash: hash("3"),
      lifecycleStateHash: hash("4"),
      commandLedgerWatermark: 2n,
      permitEpoch: 3n,
      publicationSafetyDecisionHash: hash("5"),
      publicationNotAfter,
    },
    createdAt,
    retainUntil,
  };
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Readonly<Record<string, unknown>>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

function hash(character: string): string {
  return createHash("sha256").update(character.repeat(8)).digest("hex");
}
