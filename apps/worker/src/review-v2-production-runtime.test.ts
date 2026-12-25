import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  CurrentMutationAuthorityStatus,
  CurrentPublicationLifecycleStatus,
  CurrentPublicationPermitStatus,
  CurrentReviewRevisionStatus,
  CurrentReviewSafetyDecisionStatus,
  ReviewPublicationAdjudicationEvidenceStatus,
  ReviewPublicationCapability,
  ReviewPublicationRunControlStatus,
  ReviewPublicationTerminalOutcome,
  type ReviewPublicationDecisionPorts,
  type ReviewPublicationPermitIdentity,
} from "@reviewrouter/features-review-publishing/v2";
import type { createPrismaClient } from "@reviewrouter/platform-db";
import { SystemClock } from "@reviewrouter/shared";
import {
  mapPersistedContextReuseExecutionProfile,
  mapPersistedContextReuseProviderKind,
  mapPersistedContextReuseTaskKind,
  createProductionReviewV2WorkerRuntime,
  ProductionReviewV2Freshness,
  productionReviewV2AdjudicationEvidence,
  productionReviewV2PublicationCapabilities,
  createProductionPublicationRunControl,
  progressOutcome,
  publicationWorkProvider,
  reviewV2CapabilityActiveKeyIdEnv,
  reviewV2CapabilityKeysEnv,
} from "./review-v2-production-runtime";
import {
  ProviderExecutionProfile,
  ReviewProviderKind as EvidenceProviderKind,
  ReviewTaskKind as EvidenceTaskKind,
} from "@reviewrouter/features-review-evidence";
import {
  createReviewV2WorkerFeature,
  reviewV2WorkerEnabledEnv,
} from "./review-v2-worker-runtime";
import {
  ReviewV2ContextReusePublicationStatus,
  type ReviewV2ContextReusePublicationGuardPort,
} from "./review-v2-context-reuse-publication-guard";
import {
  ReviewV2PublicationExecutionStatus,
  ReviewV2PublicationFreshnessReadStatus,
  ReviewV2ScmProvider,
} from "@reviewrouter/features-review-publishing/v2";

function enabledWorkerEnv(): Record<string, string> {
  return {
    [reviewV2WorkerEnabledEnv]: "1",
    [reviewV2CapabilityActiveKeyIdEnv]: "review-v2-key-1",
    [reviewV2CapabilityKeysEnv]: JSON.stringify([
      {
        keyId: "review-v2-key-1",
        secretBase64: Buffer.alloc(32, 7).toString("base64"),
        verifyUntil: null,
      },
    ]),
    REVIEW_ROUTER_REVIEW_RUN_AUTHORIZATION_ACTIVE_KEY_ID: "review-run-key-1",
    REVIEW_ROUTER_REVIEW_RUN_AUTHORIZATION_KEYS_JSON: JSON.stringify([
      {
        keyId: "review-run-key-1",
        secretBase64: Buffer.alloc(32, 8).toString("base64"),
        verifyUntil: null,
      },
    ]),
    REVIEW_ROUTER_REVIEW_V2_PRODUCER_RELEASE_ATTESTATIONS_JSON: JSON.stringify([
      {
        producerReleaseId: "producer-release-1",
        distributionKind: "public_reusable",
        actionCommitSha: "a".repeat(40),
        runtimeCommitSha: "b".repeat(40),
        wrapperEntrypointDigest: null,
        runtimeEntrypointDigest: "c".repeat(64),
        schemaDigest: "d".repeat(64),
        canonicalizerDigest: "e".repeat(64),
        capabilityProfile: "exact_revision_v2",
        protocolLimitsProfileId: "limits-1",
        operationalSloProfileId: "slo-1",
      },
    ]),
  };
}

describe("review v2 production worker composition", () => {
  it.each([
    ["github", ReviewV2ScmProvider.GitHub],
    ["gitlab", ReviewV2ScmProvider.GitLab],
  ] as const)(
    "maps publication work provider %s at the worker boundary",
    (provider, expected) => {
      expect(publicationWorkProvider(provider)).toBe(expected);
    },
  );
  it("does not turn TerminalUnknown publication into failed progress", () => {
    expect(
      progressOutcome({
        status: ReviewV2PublicationExecutionStatus.TerminalUnknown,
      } as never),
    ).toBeNull();
  });
  it("boots the enabled factory with Prisma, GitHub App, publication, and schedulers", () => {
    const env = enabledWorkerEnv();
    const prisma = {} as ReturnType<typeof createPrismaClient>;
    const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString();

    const feature = createReviewV2WorkerFeature({
      env,
      createEnabledRuntime: () =>
        createProductionReviewV2WorkerRuntime({
          prisma,
          clock: new SystemClock(),
          env,
          githubAppId: "1",
          githubPrivateKey: privateKey,
          settlementHook: async () => {},
        }),
    });

    expect(feature.enabled).toBe(true);
    expect(feature.handlers.map((handler) => handler.type)).toEqual([
      "review.execution.finalized",
      "review.requested_dispatch_cleanup",
      "review.requested_start_notice",
      "github.pull_request.review_request_ingress",
      "review.request.ingress",
    ]);
  });

  it("composes GitLab dispatch only with the existing protected-review configuration", () => {
    const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString();
    const build = (overrides: Record<string, string>) =>
      createProductionReviewV2WorkerRuntime({
        prisma: {} as ReturnType<typeof createPrismaClient>,
        clock: new SystemClock(),
        env: { ...enabledWorkerEnv(), ...overrides },
        githubAppId: "1",
        githubPrivateKey: privateKey,
        settlementHook: async () => {},
      });
    expect(() =>
      build({ REVIEW_ROUTER_GITLAB_PROTECTED_REVIEW_ENABLED: "true" }),
    ).toThrow("gitlab_review_dispatch_config_invalid");
    expect(() =>
      build({ REVIEW_ROUTER_GITLAB_PROTECTED_REVIEW_ENABLED: "yes" }),
    ).toThrow("gitlab_protected_review_config_invalid");
    const gitlab = build({
      REVIEW_ROUTER_GITLAB_PROTECTED_REVIEW_ENABLED: "true",
      GITLAB_CONNECTION_CLIENT_ID: "client",
      GITLAB_CONNECTION_CLIENT_SECRET: "synthetic-secret",
      REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "x".repeat(32),
      REVIEW_ROUTER_WEB_URL: "https://reviewrouter.example",
      REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}`,
    });
    expect(gitlab.intents).toBeDefined();
    expect(gitlab.ingressHandlers.map((handler) => handler.type)).toContain(
      "gitlab.merge_request.review_request_ingress",
    );
  });

  it("runs the live progress comment by default and stops it with the kill switch", () => {
    const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString();
    const build = (
      overrides: Record<string, string>,
      logger = { info: vi.fn(), warn: vi.fn() },
    ) =>
      createProductionReviewV2WorkerRuntime({
        prisma: {} as ReturnType<typeof createPrismaClient>,
        clock: new SystemClock(),
        env: { ...enabledWorkerEnv(), ...overrides },
        githubAppId: "1",
        githubPrivateKey: privateKey,
        settlementHook: async () => {},
        logger,
      });

    expect(build({}).progress).toBeDefined();
    expect(
      build({ REVIEW_ROUTER_PROGRESS_REPOSITORIES: "acme/rocket" }).progress,
    ).toBeDefined();
    expect(
      build({ REVIEW_ROUTER_HOSTED_PROGRESS_COMMENT_WRITES: "0" }).progress,
    ).toBeUndefined();

    const logger = { info: vi.fn(), warn: vi.fn() };
    expect(
      build({ REVIEW_ROUTER_HOSTED_PROGRESS_COMMENT_WRITES: "yes" }, logger)
        .progress,
    ).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("Review progress settings are invalid"),
      { invalidKeys: ["REVIEW_ROUTER_HOSTED_PROGRESS_COMMENT_WRITES"] },
    );
  });

  it("sweeps for lost terminal promotions even without settlement hints", async () => {
    const findMany = vi.fn(async () => []);
    const progress = createProductionReviewV2WorkerRuntime({
      prisma: {
        reviewProgressPublicationV1: { findMany },
      } as unknown as ReturnType<typeof createPrismaClient>,
      clock: new SystemClock(),
      env: enabledWorkerEnv(),
      githubAppId: "1",
      githubPrivateKey: generateKeyPairSync("rsa", { modulusLength: 2048 })
        .privateKey.export({ type: "pkcs8", format: "pem" })
        .toString(),
      settlementHook: async () => {},
    }).progress;

    await expect(
      progress?.promoteSettledExecutions({ settlements: [] }),
    ).resolves.toBe(0);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 100 }),
    );
  });

  it("reports the missing enabled-only key explicitly", () => {
    expect(() =>
      createProductionReviewV2WorkerRuntime({
        prisma: {} as ReturnType<typeof createPrismaClient>,
        clock: new SystemClock(),
        env: {},
        githubAppId: "1",
        githubPrivateKey: "unused",
        settlementHook: async () => {},
      }),
    ).toThrow(
      `review_v2_worker_config_missing:${reviewV2CapabilityActiveKeyIdEnv}`,
    );
  });

  it("maps a persisted OCR provider kind to its real enum value", () => {
    // Discriminating pair: before the explicit Ocr case the persisted "ocr"
    // string collapsed to EvidenceProviderKind.Unknown, erasing the OCR
    // identity that downstream safety mapping needs to answer fail-closed
    // non-participation explicitly.
    expect(mapPersistedContextReuseProviderKind("ocr")).toBe(
      EvidenceProviderKind.Ocr,
    );
  });

  it("maps every persisted context-reuse discriminator without throwing", () => {
    expect(mapPersistedContextReuseProviderKind("future_provider")).toBe(
      EvidenceProviderKind.Unknown,
    );
    expect(
      ["code_review", "finding_revalidation", "conflict_review"].map(
        mapPersistedContextReuseTaskKind,
      ),
    ).toEqual([
      EvidenceTaskKind.Unknown,
      EvidenceTaskKind.Unknown,
      EvidenceTaskKind.Unknown,
    ]);
    expect(
      mapPersistedContextReuseExecutionProfile("investigation_gateway_v1"),
    ).toBe(ProviderExecutionProfile.InvestigationGatewayV1);
    expect(mapPersistedContextReuseExecutionProfile("future_profile")).toBe(
      ProviderExecutionProfile.Unknown,
    );
  });

  it("enables every declared publication capability in production", () => {
    expect([...productionReviewV2PublicationCapabilities()].sort()).toEqual(
      [...Object.values(ReviewPublicationCapability)].sort(),
    );
  });

  it("deliberately gates operator adjudication without verified live inventory", async () => {
    await expect(
      productionReviewV2AdjudicationEvidence.resolve({
        publicationAttemptId: "publication-1",
        correctedOutcome: ReviewPublicationTerminalOutcome.Succeeded,
        evidenceHash: "e".repeat(64),
      }),
    ).resolves.toEqual({
      status: ReviewPublicationAdjudicationEvidenceStatus.Unavailable,
      reason: "operator_adjudication_requires_live_inventory",
    });
  });

  it.each([
    "permit",
    "run-control",
    "authority",
    "lifecycle",
    "safety",
    "context-reuse",
  ] as const)(
    "keeps an unavailable %s fact retryable in the production freshness path",
    async (unavailableFact) => {
      const freshness = productionFreshness(unavailableFact);

      await expect(
        freshness.read(ReviewV2ScmProvider.GitHub, publicationPermit()),
      ).resolves.toEqual({
        status: ReviewV2PublicationFreshnessReadStatus.Unavailable,
        safeReason: "publication_live_tuple_unavailable",
      });
    },
  );

  it("keeps thrown live dependencies retryable in the production freshness path", async () => {
    const freshness = productionFreshness("dependency-throw");

    await expect(
      freshness.read(ReviewV2ScmProvider.GitHub, publicationPermit()),
    ).resolves.toEqual({
      status: ReviewV2PublicationFreshnessReadStatus.Unavailable,
      safeReason: "publication_live_tuple_unavailable",
    });
  });

  it("classifies a proven non-current fact as missing rather than unavailable", async () => {
    const freshness = productionFreshness("permit-stale");

    await expect(
      freshness.read(ReviewV2ScmProvider.GitHub, publicationPermit()),
    ).resolves.toEqual({
      status: ReviewV2PublicationFreshnessReadStatus.Missing,
      safeReason: "publication_live_tuple_not_current",
    });
  });

  it("reports a revoked run separately when every other fact is current", async () => {
    await expect(
      productionFreshness("all-current", revokedRunControl("active")).read(
        ReviewV2ScmProvider.GitHub,
        publicationPermit(),
      ),
    ).resolves.toMatchObject({
      status: ReviewV2PublicationFreshnessReadStatus.AuthorizationRevoked,
    });
  });

  it("never hides a revoked producer release behind a revoked run", async () => {
    await expect(
      revokedRunControl("revoked").resolve(publicationPermit()),
    ).resolves.toMatchObject({
      status: ReviewPublicationRunControlStatus.ProducerReleaseRevoked,
    });
    await expect(
      productionFreshness("all-current", revokedRunControl("revoked")).read(
        ReviewV2ScmProvider.GitHub,
        publicationPermit(),
      ),
    ).resolves.toEqual({
      status: ReviewV2PublicationFreshnessReadStatus.Missing,
      safeReason: "publication_live_tuple_not_current",
    });
  });

  it.each([
    ["permit-stale", ReviewV2PublicationFreshnessReadStatus.Missing],
    ["authority-inactive", ReviewV2PublicationFreshnessReadStatus.Missing],
    ["lifecycle-changed", ReviewV2PublicationFreshnessReadStatus.Missing],
    ["safety-disabled", ReviewV2PublicationFreshnessReadStatus.Missing],
    ["context-reuse-stale", ReviewV2PublicationFreshnessReadStatus.Missing],
    // A deselected or disconnected project makes the live read throw.
    ["dependency-throw", ReviewV2PublicationFreshnessReadStatus.Unavailable],
    ["authority", ReviewV2PublicationFreshnessReadStatus.Unavailable],
  ] as const)("keeps %s stronger than a revoked run", async (fact, status) => {
    await expect(
      productionFreshness(fact, revokedRunControl("active")).read(
        ReviewV2ScmProvider.GitHub,
        publicationPermit(),
      ),
    ).resolves.toMatchObject({ status });
  });

  it("returns the complete freshness snapshot when every fact is current", async () => {
    const permit = publicationPermit();

    await expect(
      productionFreshness("all-current").read(
        ReviewV2ScmProvider.GitHub,
        permit,
      ),
    ).resolves.toEqual({
      status: ReviewV2PublicationFreshnessReadStatus.Available,
      snapshot: {
        baseSha: "b".repeat(40),
        mergeBaseSha: "c".repeat(40),
        reviewedHeadSha: permit.reviewedHeadSha,
        reviewRevisionHash: permit.reviewRevisionHash,
        lifecycleStateHash: permit.lifecycleStateHash,
        commandLedgerWatermark: permit.commandLedgerWatermark,
        authorizationId: permit.authorizationId,
        producerReleaseId: permit.producerReleaseId,
        permitEpoch: permit.permitEpoch,
        publicationSafetyDecisionHash: permit.publicationSafetyDecisionHash,
        publicationNotAfter: permit.publicationNotAfter,
      },
    });
  });
});

type FreshnessFact =
  | "all-current"
  | "permit"
  | "run-control"
  | "authority"
  | "lifecycle"
  | "safety"
  | "context-reuse"
  | "dependency-throw"
  | "permit-stale"
  | "authority-inactive"
  | "lifecycle-changed"
  | "safety-disabled"
  | "context-reuse-stale";

function revokedRunControl(release: "active" | "revoked") {
  return createProductionPublicationRunControl({
    authorizations: {
      findReviewRunAuthorizationById: async () =>
        ({
          state: "revoked",
          producerReleaseId: publicationPermit().producerReleaseId,
        }) as never,
    },
    releases: {
      findProducerReleaseById: async () => ({ state: release }) as never,
    },
  });
}

function productionFreshness(
  fact: FreshnessFact,
  runControl?: ReviewPublicationDecisionPorts["runControl"],
): ProductionReviewV2Freshness {
  const permit = publicationPermit();
  const decisions: ReviewPublicationDecisionPorts = {
    permits: {
      async resolve() {
        if (fact === "dependency-throw")
          throw new Error("provider_unavailable");
        if (fact === "permit") {
          return {
            status: CurrentPublicationPermitStatus.Unavailable,
            reason: "permit_unavailable",
          };
        }
        if (fact === "permit-stale") {
          return {
            status: CurrentPublicationPermitStatus.Stale,
            reason: "permit_stale",
          };
        }
        return { status: CurrentPublicationPermitStatus.Current, permit };
      },
    },
    runControl: runControl ?? {
      async resolve() {
        return {
          status:
            fact === "run-control"
              ? ReviewPublicationRunControlStatus.Unavailable
              : ReviewPublicationRunControlStatus.Allowed,
          authorizationId: permit.authorizationId,
          producerReleaseId: permit.producerReleaseId,
        };
      },
    },
    authority: {
      async resolve() {
        return {
          status:
            fact === "authority"
              ? CurrentMutationAuthorityStatus.Unavailable
              : fact === "authority-inactive"
                ? CurrentMutationAuthorityStatus.Inactive
                : CurrentMutationAuthorityStatus.Active,
          mutationEpoch: fact === "authority" ? null : permit.permitEpoch,
        };
      },
    },
    revision: {
      async resolve() {
        return {
          status: CurrentReviewRevisionStatus.Current,
          reviewedHeadSha: permit.reviewedHeadSha,
          reviewRevisionHash: permit.reviewRevisionHash,
        };
      },
    },
    lifecycle: {
      async resolve() {
        return {
          status:
            fact === "lifecycle"
              ? CurrentPublicationLifecycleStatus.Unavailable
              : fact === "lifecycle-changed"
                ? CurrentPublicationLifecycleStatus.Changed
                : CurrentPublicationLifecycleStatus.Current,
          lifecycleStateHash:
            fact === "lifecycle" ? null : permit.lifecycleStateHash,
          commandLedgerWatermark:
            fact === "lifecycle" ? null : permit.commandLedgerWatermark,
        };
      },
    },
    safety: {
      async resolve() {
        return {
          status:
            fact === "safety"
              ? CurrentReviewSafetyDecisionStatus.Unavailable
              : fact === "safety-disabled"
                ? CurrentReviewSafetyDecisionStatus.Disabled
                : CurrentReviewSafetyDecisionStatus.Allowed,
          decisionHash:
            fact === "safety" ? null : permit.publicationSafetyDecisionHash,
        };
      },
    },
  };
  const contextReuse: ReviewV2ContextReusePublicationGuardPort = {
    async resolve() {
      return {
        status:
          fact === "context-reuse"
            ? ReviewV2ContextReusePublicationStatus.Unavailable
            : fact === "context-reuse-stale"
              ? ReviewV2ContextReusePublicationStatus.Stale
              : ReviewV2ContextReusePublicationStatus.Current,
      };
    },
  };
  return new ProductionReviewV2Freshness(
    decisions,
    [
      {
        provider: ReviewV2ScmProvider.GitHub,
        async readLiveRevision() {
          return {
            baseSha: "b".repeat(40),
            mergeBaseSha: "c".repeat(40),
            headSha: permit.reviewedHeadSha,
            reviewRevisionHash: permit.reviewRevisionHash,
          };
        },
      },
    ],
    contextReuse,
  );
}

function publicationPermit(): ReviewPublicationPermitIdentity {
  return {
    workspaceId: "workspace-1",
    repositoryConnectionId: "repository-connection-1",
    scmRepositoryIdentityId: "scm-repository-1",
    pullRequestNumber: 42,
    executionId: "execution-1",
    generation: 1n,
    authorizationId: "authorization-1",
    producerReleaseId: "release-1",
    reviewedHeadSha: "a".repeat(40),
    reviewRevisionHash: "b".repeat(64),
    projectionHash: "c".repeat(64),
    lifecycleStateHash: "d".repeat(64),
    commandLedgerWatermark: 2n,
    permitEpoch: 7n,
    publicationSafetyDecisionHash: "f".repeat(64),
    publicationNotAfter: new Date("2026-08-05T12:00:00.000Z"),
  };
}
