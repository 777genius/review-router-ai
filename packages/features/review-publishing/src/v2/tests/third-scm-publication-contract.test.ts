import { createHash } from "node:crypto";
import { isScmProvider } from "@reviewrouter/shared";
import { describe, expect, it, vi } from "vitest";
import {
  CurrentMutationAuthorityStatus,
  ExecuteReviewV2PublicationOperation,
  RequestReviewPublicationStatus,
  ReviewPublicationAdjudicationEvidenceStatus,
  ReviewPublicationCapability,
  ReviewPublicationExternalEffectKind,
  ReviewPublicationGateRejectedError,
  ReviewPublicationGateRejectionReason,
  ReviewPublicationKind,
  ReviewPublicationOperationIdentityVersion,
  ReviewPublicationPlanningError,
  ReviewPublicationPlanningErrorCode,
  ReviewPublicationProjectionCoverage,
  ReviewPublicationSummarySemantic,
  ReviewV2PublicationCompensationDecision,
  ReviewV2PublicationEffectGateDecision,
  ReviewV2PublicationExecutionStatus,
  ReviewV2PublicationFreshnessReadStatus,
  ReviewV2ScmMutationError,
  ReviewV2ScmMutationFailureOutcome,
  ReviewV2ScmProvider,
  planReviewPublicationOperations,
  publishedReviewProjectionPublicationEnvelopeVersion,
  type ReviewPublicationGatewayObject,
  type ReviewPublicationPermitIdentity,
  type ReviewV2ProviderPublicationClientPort,
} from "../index";
import { createReviewPublicationV2Application } from "../composition";
import { ProviderNeutralReviewV2ScmCredentialRouter } from "../infrastructure/scm/review-publication-credential-router";
import {
  InMemoryReviewPublicationRepository,
  MutableReviewPublicationClock,
  allowingReviewPublicationDecisionPorts,
} from "../testing";

const provider = "summary-only-test";
const project = "sandbox:team.delta";
const now = new Date("2026-12-26T12:00:00Z");
const digestUtf8 = (text: string) =>
  createHash("sha256").update(text).digest("hex");
const publicationAttemptId = "publication-1";
const body = "Finding: validate the project scope.";

// The adapter exchanges its own consent form for a repository-scoped grant.
function connect(form: FormData) {
  const id = form.get("projectKey");
  if (
    typeof id !== "string" ||
    !id.startsWith("sandbox:") ||
    form.get("allowFinalNote") !== "yes"
  ) {
    throw new Error("consent_required");
  }
  return {
    id,
    active: true,
    supportedPublicationKinds: [ReviewPublicationKind.Summary],
  };
}

function fixture(visibilityDelayMs = 0) {
  const form = new FormData();
  form.set("projectKey", project);
  form.set("allowFinalNote", "yes");
  const grant = connect(form);
  const clock = new MutableReviewPublicationClock(now);
  const repository = new InMemoryReviewPublicationRepository();
  const permit: ReviewPublicationPermitIdentity = {
    workspaceId: "workspace-1",
    repositoryConnectionId: "connection-1",
    scmRepositoryIdentityId: grant.id,
    pullRequestNumber: 42,
    executionId: "execution-1",
    generation: 1n,
    authorizationId: "authorization-1",
    producerReleaseId: "release-1",
    reviewedHeadSha: digestUtf8("head"),
    reviewRevisionHash: digestUtf8("revision"),
    projectionHash: digestUtf8(body),
    lifecycleStateHash: digestUtf8("lifecycle"),
    commandLedgerWatermark: 2n,
    permitEpoch: 7n,
    publicationSafetyDecisionHash: digestUtf8("safe"),
    publicationNotAfter: new Date(now.getTime() + 10_000),
  };
  const profile = {
    producerReleaseId: permit.producerReleaseId,
    protocolLimitsProfileId: "limits-1",
    limitsDigest: digestUtf8("limits"),
  };
  const plan = (maxPublicationBodyBytes = 100) =>
    planReviewPublicationOperations({
      identity: {
        publicationAttemptId,
        version: ReviewPublicationOperationIdentityVersion.AttemptScopedV2,
      },
      limits: {
        ...profile,
        maxPublicationOperations: 1,
        maxPublicationChunks: 1,
        maxPublicationBodyBytes,
        maxReconciliationDurationMs: 3_600_000,
      },
      envelope: {
        ...profile,
        envelopeVersion: publishedReviewProjectionPublicationEnvelopeVersion,
        projectionHash: permit.projectionHash,
        coverage: ReviewPublicationProjectionCoverage.Completed,
        targetCommitId: permit.reviewedHeadSha,
        reviewRevisionHash: permit.reviewRevisionHash,
        renderPolicyVersion: 1,
        publicationNotAfter: permit.publicationNotAfter,
        summary: {
          semantic: ReviewPublicationSummarySemantic.Findings,
          markerHash: digestUtf8(grant.id),
          bodyHash: digestUtf8(body),
          bodyByteCount: Buffer.byteLength(body),
        },
        inlineReviews: [],
        managedCheck: null,
        lifecycle: [],
      },
    });
  const application = createReviewPublicationV2Application({
    clock,
    decisions: allowingReviewPublicationDecisionPorts(permit, {
      authority: {
        async resolve(scope) {
          return grant.active && scope.scmRepositoryIdentityId === grant.id
            ? {
                status: CurrentMutationAuthorityStatus.Active,
                mutationEpoch: permit.permitEpoch,
              }
            : {
                status: CurrentMutationAuthorityStatus.Inactive,
                mutationEpoch: null,
              };
        },
      },
    }),
    attempts: repository,
    idempotency: repository,
    adjudicationEvidence: {
      async resolve() {
        return {
          status: ReviewPublicationAdjudicationEvidenceStatus.Unavailable,
          reason: "no_operator",
        } as const;
      },
    },
    commands: {
      requests: repository,
      claims: repository,
      claimRenewals: repository,
      operationBegins: repository,
      effects: repository,
      completions: repository,
      terminalizations: repository,
      adjudications: repository,
    },
    enabledCapabilities: new Set([
      ReviewPublicationCapability.Request,
      ReviewPublicationCapability.Claim,
      ReviewPublicationCapability.ClaimReconciliation,
      ReviewPublicationCapability.BeginOperation,
    ]),
  });
  const operations = plan();
  const request = () =>
    application.request({
      publicationAttemptId,
      permit,
      operations,
      requestIdHash: digestUtf8("request-id"),
      requestHash: digestUtf8("request"),
      createdAt: now,
      retainUntil: new Date("2027-01-26T12:00:00Z"),
    });
  const notes: ReviewPublicationGatewayObject[] = [];
  const cleanup = vi.fn(async (): Promise<never> => {
    throw new Error("unexpected_cleanup");
  });
  const client: ReviewV2ProviderPublicationClientPort = {
    async findAllByMarker({ operation }) {
      return {
        objects: notes.filter(
          (note) =>
            note.markerHash === operation.markerHash &&
            clock.now().getTime() >=
              note.observedAt.getTime() + visibilityDelayMs,
        ),
        nextCursor: null,
      };
    },
    async applyOperation({ operation }) {
      notes.push({
        externalObjectId: "note:alpha",
        effectKind: ReviewPublicationExternalEffectKind.MarkerReconciled,
        markerHash: operation.markerHash,
        bodyHash: digestUtf8(body),
        observedObjectHash: digestUtf8("note:alpha"),
        observedAt: clock.now(),
      });
      throw new ReviewV2ScmMutationError(
        "reply_timeout",
        ReviewV2ScmMutationFailureOutcome.EffectMayExist,
        true,
      );
    },
    markStaleOrDelete: cleanup,
  };
  const builtIn = vi.fn(async (): Promise<never> => {
    throw new Error("unexpected_builtin_api");
  });
  const acquireClient = vi.fn(async () => ({ client, close: async () => {} }));
  const credentials = new ProviderNeutralReviewV2ScmCredentialRouter<
    typeof provider | ReviewV2ScmProvider
  >(
    [
      { provider: ReviewV2ScmProvider.GitHub, acquireClient: builtIn },
      { provider: ReviewV2ScmProvider.GitLab, acquireClient: builtIn },
      {
        provider,
        supportedPublicationKinds: grant.supportedPublicationKinds,
        acquireClient,
      },
    ],
    {
      async verify({ permit, capability, signedCapability }) {
        if (
          !grant.active ||
          permit.scmRepositoryIdentityId !== grant.id ||
          signedCapability.capabilityId !== capability.capabilityId
        )
          throw new Error("invalid_authority");
      },
    },
  );
  const execute = (owner: string) =>
    new ExecuteReviewV2PublicationOperation<typeof provider>(
      {
        digestUtf8,
        clock,
        credentials,
        application,
        attempts: repository,
        freshness: {
          async read() {
            return {
              status: ReviewV2PublicationFreshnessReadStatus.Available,
              snapshot: {
                ...permit,
                baseSha: digestUtf8("base"),
                mergeBaseSha: digestUtf8("merge-base"),
              },
            };
          },
        },
        compensation: {
          async decide() {
            return ReviewV2PublicationCompensationDecision.ManualOnly;
          },
        },
        capabilityIdentity: {
          async activeSigningKeyId() {
            return "key-1";
          },
        },
        operationCapabilities: {
          async issue({ capability }) {
            return {
              token: "test-token",
              capabilityId: capability.capabilityId,
              signingKeyId: capability.capabilitySigningKeyId,
              expiresAt: capability.effectReportUntil,
            };
          },
        },
        effectGate: {
          async authorize() {
            return ReviewV2PublicationEffectGateDecision.Allowed;
          },
        },
      },
      { claimDurationMs: 1000, minimumMutationLeaseMs: 500, maxMarkerPages: 2 },
    ).execute({
      provider,
      publicationAttemptId,
      publicationOperationId: operations[0]!.publicationOperationId,
      ownerIdHash: digestUtf8(owner),
    });
  return {
    grant,
    plan,
    request,
    operations,
    clock,
    execute,
    notes,
    builtIn,
    acquireClient,
    cleanup,
    repository,
  };
}

describe("third SCM publication contract", () => {
  it("keeps the test source out of production parsing and requires consent", () => {
    expect(isScmProvider(provider)).toBe(false);
    const form = new FormData();
    form.set("projectKey", project);
    expect(() => connect(form)).toThrow("consent_required");
  });
  it("enforces shared release limits and current mutation authority before credentials", async () => {
    const f = fixture();
    expect(() => f.plan(1)).toThrow(
      new ReviewPublicationPlanningError(
        ReviewPublicationPlanningErrorCode.BodyLimitExceeded,
      ),
    );
    f.grant.active = false;
    await expect(f.request()).rejects.toEqual(
      new ReviewPublicationGateRejectedError(
        ReviewPublicationGateRejectionReason.MutationAuthorityNotActive,
      ),
    );
    expect(f.acquireClient).not.toHaveBeenCalled();
    expect(f.builtIn).not.toHaveBeenCalled();
  });
  it.each([0, 1000])(
    "recovers a single note after reply loss with %i ms inventory delay",
    async (delay) => {
      const f = fixture(delay);
      expect(f.operations.map((op) => op.publicationKind)).toEqual(
        f.grant.supportedPublicationKinds,
      );
      expect((await f.request()).status).toBe(
        RequestReviewPublicationStatus.Applied,
      );
      if (delay === 0) {
        await expect(f.execute("first")).resolves.toMatchObject({
          status: ReviewV2PublicationExecutionStatus.Completed,
        });
      } else {
        await expect(f.execute("first")).resolves.toMatchObject({
          status: ReviewV2PublicationExecutionStatus.Retryable,
          safeReason: "reply_timeout",
        });
        expect(f.notes).toHaveLength(1);
        f.clock.set(new Date(now.getTime() + 1001));
        await expect(f.execute("second")).resolves.toMatchObject({
          status: ReviewV2PublicationExecutionStatus.Completed,
        });
      }
      const saved = await f.repository.findById(publicationAttemptId);
      expect(saved?.attempt.permit.scmRepositoryIdentityId).toBe(project);
      expect(saved?.receipts).toMatchObject([
        { canonicalExternalObjectId: "note:alpha" },
      ]);
      expect(f.notes).toHaveLength(1);
      expect(f.builtIn).not.toHaveBeenCalled();
      expect(f.cleanup).not.toHaveBeenCalled();
    },
  );
});
