import { describe, expect, it } from "vitest";
import { ReviewPublicationKind } from "@reviewrouter/features-review-publishing/v2";
import { controlledRetiredWriterProof } from "../../../packages/features/review-publishing/src/v2/tests/resolution-history-fixtures";
import {
  ProviderExecutionProfile,
  ReviewProviderKind,
  ReviewTrustDomain,
} from "@reviewrouter/features-review-evidence";
import { ReviewInvestigationConclusion } from "@reviewrouter/features-review-investigations";
import {
  InvestigationRolloutCapability,
  InvestigationRolloutDecision,
  InvestigationRolloutProvider,
  type InvestigationRolloutTarget,
} from "@reviewrouter/features-review-investigation-operations";
import type {
  ReviewPublicationOperation,
  ReviewPublicationPermitIdentity,
} from "@reviewrouter/features-review-publishing/v2";
import {
  createProductionReviewInvestigationPublicationEffectGate,
  type ProductionReviewInvestigationPublicationEffectGateDependencies,
} from "./review-v2-production-publication-effect-gate";
import { composeProductionRelatedTargetPublication } from "./review-related-target-production-composition";
import {
  ReviewV2PublicationEffectGateDecision,
  ReviewV2ScmProvider,
} from "@reviewrouter/features-review-publishing/v2";

describe("production review investigation publication effect gate", () => {
  it("keeps a registered legacy release working through actual production related-target DI", async () => {
    const legacy = createFixture(null, { useProductionComposition: true });
    await expect(legacy.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Allowed,
    );
    const revoked = createFixture(null, {
      useProductionComposition: true,
      productionReleaseRevoked: true,
    });
    await expect(revoked.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Unavailable,
    );
  });
  it("scopes a registered related-target profile to GitLab at the production effect boundary", async () => {
    const github = createFixture(null, {
      useProductionComposition: true,
      productionRelatedTargetProfile: true,
    });
    await expect(github.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Allowed,
    );
    const gitlab = createFixture(null, {
      useProductionComposition: true,
      productionRelatedTargetProfile: true,
      productionProvider: ReviewV2ScmProvider.GitLab,
    });
    await expect(gitlab.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Unavailable,
    );
  });
  it("rechecks the current writer qualification before a fresh resolve even for an existing captured execution", async () => {
    const proof = controlledRetiredWriterProof();
    let qualified = true;
    const fixture = createFixture(null, {
      resolutionWriters: {
        qualify: async () =>
          qualified
            ? { status: "qualified", proof }
            : { status: "unqualified", reasonCode: "revoked" },
      },
      resolutionHistory: {
        readActivation: async () => ({
          activatedAt: proof.retiredAt,
          activationVersion: 1,
          writerDigest: proof.writerDigest,
          bootstrap: {
            qualificationSource: proof.qualificationSource,
            proofHash: proof.proofHash,
            executorSetHash: proof.executorSetHash,
            retiredAt: proof.retiredAt,
            activationCut: proof.retiredAt,
          },
        }),
      },
    });
    await expect(
      fixture.authorize(ReviewPublicationKind.ThreadLifecycle),
    ).resolves.toBe(ReviewV2PublicationEffectGateDecision.Allowed);
    qualified = false;
    await expect(
      fixture.authorize(ReviewPublicationKind.ThreadLifecycle),
    ).resolves.toBe(ReviewV2PublicationEffectGateDecision.Unavailable);
    await expect(
      fixture.authorize(ReviewPublicationKind.Summary),
    ).resolves.toBe(ReviewV2PublicationEffectGateDecision.Allowed);
  });
  it("rejects V2 before an empty explicit observation list can authorize an effect", async () => {
    const fixture = createFixture(null, {
      projectionVersion: 2,
      emptyAuthoritativeIds: true,
    });
    await expect(fixture.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Unavailable,
    );
  });

  it.each([true, false])(
    "rejects an attached V2 observation when the legacy reader hides it: %s",
    async (hidden) => {
      const fixture = createFixture(null, {
        emptyAuthoritativeIds: true,
        attachedV2: true,
        hideAttachedV2: hidden,
      });
      await expect(fixture.authorize()).resolves.toBe(
        ReviewV2PublicationEffectGateDecision.Unavailable,
      );
    },
  );
  it("keeps Codex V3 closed until an attested verifier is supplied", async () => {
    const fixture = createFixture(null, {
      attachedV3: true,
      hideAttachedV2: true,
      relatedTargetRequired: true,
    });
    await expect(fixture.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Unavailable,
    );
  });
  it.each([
    { attachedV2: true, providerKind: ReviewProviderKind.Codex },
    { attachedV3: true, providerKind: ReviewProviderKind.Ocr },
  ])(
    "rejects a mismatched provider and related-target version",
    async (options) => {
      const fixture = createFixture(null, {
        ...options,
        hideAttachedV2: true,
        relatedTargetRequired: true,
        verifyRelatedTargets: async () => true,
      });
      await expect(fixture.authorize()).resolves.toBe(
        ReviewV2PublicationEffectGateDecision.Unavailable,
      );
    },
  );

  it("calls the staged V2 verifier for every publication effect and fails closed on rejection", async () => {
    let live = true;
    let calls = 0;
    const fixture = createFixture(null, {
      attachedV2: true,
      hideAttachedV2: true,
      relatedTargetRequired: true,
      verifyRelatedTargets: async () => {
        calls++;
        return live;
      },
    });
    await expect(fixture.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Allowed,
    );
    live = false;
    await expect(fixture.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Unavailable,
    );
    expect(calls).toBe(2);
  });

  it("uses the immutable release requirement to reject legacy fallback while preserving old releases", async () => {
    const old = createFixture(null, { relatedTargetRequired: false });
    await expect(old.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Allowed,
    );
    const requiredWithoutEvidence = createFixture(null, {
      relatedTargetRequired: true,
      verifyRelatedTargets: async () => true,
    });
    await expect(requiredWithoutEvidence.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Unavailable,
    );
    const unprofiledV2 = createFixture(null, {
      relatedTargetRequired: false,
      attachedV2: true,
      verifyRelatedTargets: async () => true,
    });
    await expect(unprofiledV2.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Unavailable,
    );
  });

  it("leaves legacy publication outside investigation rollout", async () => {
    const fixture = createFixture(null);
    fixture.rollout.decisions = [InvestigationRolloutDecision.Unavailable];

    await expect(fixture.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Allowed,
    );

    expect(fixture.authorizationReads()).toBe(0);
    expect(fixture.investigationReads()).toBe(0);
    expect(fixture.rollout.calls).toEqual([]);
  });

  it("does not let an unused attached shadow observation gate legacy publication", async () => {
    const fixture = createFixture(null, { attachUnusedShadow: true });
    fixture.rollout.decisions = [InvestigationRolloutDecision.Unavailable];

    await expect(fixture.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Allowed,
    );
    expect(fixture.rollout.calls).toEqual([]);
  });

  it("preserves a legacy zero-lineage clean projection with only legacy observations", async () => {
    const fixture = createFixture(null, { legacyZeroLineage: true });

    await expect(fixture.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Allowed,
    );
    expect(fixture.investigationReads()).toBe(0);
    expect(fixture.rollout.calls).toEqual([]);
  });

  it("fails closed when legacy zero-lineage clean has attached investigation evidence", async () => {
    const fixture = createFixture(null, {
      legacyZeroLineage: true,
      attachUnusedShadow: true,
    });

    await expect(fixture.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Unavailable,
    );
    expect(fixture.investigationReads()).toBe(0);
    expect(fixture.rollout.calls).toEqual([]);
  });

  it("re-reads production effects policy for every investigation effect", async () => {
    const fixture = createFixture(ReviewInvestigationConclusion.Findings);
    fixture.rollout.decisions = [
      InvestigationRolloutDecision.Allowed,
      InvestigationRolloutDecision.EmergencyDisabled,
    ];

    await expect(fixture.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Allowed,
    );
    await expect(fixture.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Disabled,
    );

    expect(fixture.rollout.calls).toEqual([
      {
        capability: InvestigationRolloutCapability.ProductionEffects,
        target: rolloutTarget(),
      },
      {
        capability: InvestigationRolloutCapability.ProductionEffects,
        target: rolloutTarget(),
      },
    ]);
  });

  it("requires verified clean rollout in addition to production effects", async () => {
    const fixture = createFixture(ReviewInvestigationConclusion.VerifiedClean);
    fixture.rollout.decisions = [
      InvestigationRolloutDecision.Allowed,
      InvestigationRolloutDecision.OutsideCohort,
    ];

    await expect(fixture.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Disabled,
    );

    expect(fixture.rollout.calls.map((call) => call.capability)).toEqual([
      InvestigationRolloutCapability.ProductionEffects,
      InvestigationRolloutCapability.VerifiedClean,
    ]);
  });

  it("fails closed when rollout or immutable investigation evidence is unavailable", async () => {
    const unavailable = createFixture(ReviewInvestigationConclusion.Findings);
    unavailable.rollout.decisions = [InvestigationRolloutDecision.Unavailable];
    await expect(unavailable.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Unavailable,
    );

    const mismatched = createFixture(ReviewInvestigationConclusion.Findings, {
      certificateHash: digest("9"),
    });
    await expect(mismatched.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Unavailable,
    );
    expect(mismatched.rollout.calls).toEqual([]);
  });

  it("fails closed on malformed investigation and legacy observation shapes", async () => {
    const investigationWithoutCertificate = createFixture(null, {
      executionProfile: ProviderExecutionProfile.InvestigationGatewayV1,
    });
    await expect(investigationWithoutCertificate.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Unavailable,
    );

    const legacyWithCertificate = createFixture(
      ReviewInvestigationConclusion.Findings,
      {
        executionProfile: ProviderExecutionProfile.PromptOnlyEnvelopeV1,
      },
    );
    await expect(legacyWithCertificate.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Unavailable,
    );

    expect(investigationWithoutCertificate.rollout.calls).toEqual([]);
    expect(legacyWithCertificate.rollout.calls).toEqual([]);
  });

  it.each([ReviewProviderKind.OpenRouter, ReviewProviderKind.Unknown])(
    "rejects unsupported investigation provider %s before rollout policy",
    async (providerKind) => {
      const fixture = createFixture(ReviewInvestigationConclusion.Findings, {
        providerKind,
      });

      await expect(fixture.authorize()).resolves.toBe(
        ReviewV2PublicationEffectGateDecision.Disabled,
      );
      expect(fixture.rollout.calls).toEqual([]);
    },
  );

  it("fails closed when the execution no longer matches the publication permit", async () => {
    const fixture = createFixture(ReviewInvestigationConclusion.Findings, {
      executionId: "execution-mismatch",
    });

    await expect(fixture.authorize()).resolves.toBe(
      ReviewV2PublicationEffectGateDecision.Unavailable,
    );

    expect(fixture.authorizationReads()).toBe(0);
    expect(fixture.rollout.calls).toEqual([]);
  });
});

function createFixture(
  conclusion: ReviewInvestigationConclusion | null,
  input: {
    readonly projectionVersion?: number;
    readonly emptyAuthoritativeIds?: boolean;
    readonly certificateHash?: string;
    readonly executionId?: string;
    readonly executionProfile?: ProviderExecutionProfile;
    readonly attachUnusedShadow?: boolean;
    readonly providerKind?: ReviewProviderKind;
    readonly legacyZeroLineage?: boolean;
    readonly attachedV2?: boolean;
    readonly attachedV3?: boolean;
    readonly hideAttachedV2?: boolean;
    readonly verifyRelatedTargets?: () => Promise<boolean>;
    readonly relatedTargetRequired?: boolean;
    readonly useProductionComposition?: boolean;
    readonly productionReleaseRevoked?: boolean;
    readonly productionRelatedTargetProfile?: boolean;
    readonly productionProvider?: ReviewV2ScmProvider;
    readonly resolutionWriters?: ProductionReviewInvestigationPublicationEffectGateDependencies["resolutionWriters"];
    readonly resolutionHistory?: ProductionReviewInvestigationPublicationEffectGateDependencies["resolutionHistory"];
  } = {},
) {
  const permit = permitIdentity();
  const certificateId = conclusion === null ? null : "certificate-1";
  const certificateHash =
    conclusion === null ? null : (input.certificateHash ?? digest("7"));
  const observation = {
    observationId: "observation-1",
    manifestVersion: input.attachedV3 ? 3 : input.attachedV2 ? 2 : 1,
    scope: {
      workspaceId: permit.workspaceId,
      repositoryConnectionId: permit.repositoryConnectionId,
      scmRepositoryIdentityId: permit.scmRepositoryIdentityId,
      pullRequestNumber: permit.pullRequestNumber,
      authorizationScopeHash: digest("6"),
    },
    sourceRevision: {
      baseSha: commit("a"),
      mergeBaseSha: commit("b"),
      headSha: permit.reviewedHeadSha,
      reviewRevisionHash: permit.reviewRevisionHash,
    },
    providerKind:
      input.providerKind ??
      (input.attachedV2 ? ReviewProviderKind.Ocr : ReviewProviderKind.Codex),
    producerReleaseId: permit.producerReleaseId,
    executionProfile:
      input.executionProfile ??
      (conclusion === null
        ? ProviderExecutionProfile.PromptOnlyEnvelopeV1
        : ProviderExecutionProfile.InvestigationGatewayV1),
    investigationCertificateId: certificateId,
    investigationCertificateHash: certificateHash,
    trustDomain: ReviewTrustDomain.TrustedManaged,
  };
  const investigation =
    conclusion === null
      ? null
      : {
          scope: {
            ...observation.scope,
            trustDomain: observation.trustDomain,
          },
          revision: observation.sourceRevision,
          certificate: {
            certificateId,
            certificateHash: digest("7"),
            producerReleaseId: permit.producerReleaseId,
            reviewRevisionHash: permit.reviewRevisionHash,
            conclusion,
          },
        };
  const shadowObservation = {
    ...observation,
    observationId: "shadow-observation-unused",
    executionProfile: ProviderExecutionProfile.InvestigationGatewayV1,
    investigationCertificateId: "shadow-certificate-unused",
    investigationCertificateHash: digest("8"),
  };
  const observations = new Map([
    [observation.observationId, observation],
    ["shadow-observation-unused", shadowObservation],
  ]);
  const rollout = new MutableRollout();
  let authorizationReadCount = 0;
  let investigationReadCount = 0;
  const dependencies = {
    ...(input.relatedTargetRequired === undefined
      ? {}
      : {
          relatedTargetRequired: async () => input.relatedTargetRequired,
        }),
    ...(input.verifyRelatedTargets
      ? {
          relatedTargets: {
            readForVerification: async (id: string) =>
              observations.get(id) ?? null,
            verify: input.verifyRelatedTargets,
          },
        }
      : {}),
    ...(input.resolutionWriters
      ? { resolutionWriters: input.resolutionWriters }
      : {}),
    ...(input.resolutionHistory
      ? { resolutionHistory: input.resolutionHistory }
      : {}),
    executions: {
      async findExecution() {
        return {
          execution: {
            executionId: input.executionId ?? permit.executionId,
            generation: permit.generation,
            authorizationId: permit.authorizationId,
            producerReleaseId: permit.producerReleaseId,
            workspaceId: permit.workspaceId,
            repositoryConnectionId: permit.repositoryConnectionId,
            scmRepositoryIdentityId: permit.scmRepositoryIdentityId,
            pullRequestNumber: permit.pullRequestNumber,
            revision: {
              headSha: permit.reviewedHeadSha,
              reviewRevisionHash: permit.reviewRevisionHash,
            },
          },
          observationRefs: [
            {
              observationId: observation.observationId,
            },
            ...(input.attachUnusedShadow
              ? [{ observationId: "shadow-observation-unused" }]
              : []),
          ],
          artifact: {
            projectionEnvelopeVersion: input.projectionVersion ?? 1,
            projectionHash: permit.projectionHash,
            projectionEnvelopeJson: JSON.stringify(
              input.emptyAuthoritativeIds
                ? { authoritativeObservationIds: [], occurrences: [] }
                : input.legacyZeroLineage
                  ? { occurrences: [] }
                  : {
                      authoritativeObservationIds: [observation.observationId],
                      occurrences: [],
                    },
            ),
          },
        };
      },
    },
    observations: {
      async findById(observationId: string) {
        const observation = observations.get(observationId) ?? null;
        return input.hideAttachedV2 &&
          (observation?.manifestVersion === 2 ||
            observation?.manifestVersion === 3)
          ? null
          : observation;
      },
    },
    investigations: {
      async findByCertificateId() {
        investigationReadCount += 1;
        return investigation;
      },
    },
    authorizations: {
      async findReviewRunAuthorizationById() {
        authorizationReadCount += 1;
        return {
          authorizationId: permit.authorizationId,
          workspaceId: permit.workspaceId,
          repositoryConnectionId: permit.repositoryConnectionId,
          scmRepositoryIdentityId: permit.scmRepositoryIdentityId,
          pullRequestNumber: permit.pullRequestNumber,
          producerReleaseId: permit.producerReleaseId,
          headSha: permit.reviewedHeadSha,
          reviewRevisionHash: permit.reviewRevisionHash,
          schemaDigest: "test-schema",
          trustDomain: ReviewTrustDomain.TrustedManaged,
        };
      },
    },
    rollout,
  } as unknown as ProductionReviewInvestigationPublicationEffectGateDependencies;
  const production = input.useProductionComposition
    ? composeProductionRelatedTargetPublication({
        authorizations: dependencies.authorizations,
        identities: {
          findScmRepositoryIdentityById: async () =>
            ({
              scmRepositoryIdentityId: permit.scmRepositoryIdentityId,
              currentWorkspaceId: permit.workspaceId,
              currentRepositoryConnectionId: permit.repositoryConnectionId,
              provider: input.productionProvider ?? "github",
            }) as never,
        },
        releases: {
          findProducerReleaseById: async () =>
            ({
              producerReleaseId: permit.producerReleaseId,
              state: input.productionReleaseRevoked ? "revoked" : "registered",
              schemaDigest: "test-schema",
              relatedTargetProfile: input.productionRelatedTargetProfile
                ? {}
                : null,
            }) as never,
        },
        observations: {
          ...dependencies.observations,
          findRelatedTargetForVerification: async () => null,
        },
        executions: { findLease: async () => null },
        history: { read: async () => [] },
        gitlabSource: null,
      })
    : {};
  const gate = createProductionReviewInvestigationPublicationEffectGate({
    ...dependencies,
    ...production,
  });
  return {
    authorizationReads: () => authorizationReadCount,
    investigationReads: () => investigationReadCount,
    rollout,
    authorize: (publicationKind?: ReviewPublicationKind) =>
      gate.authorize({
        provider: input.productionProvider ?? ReviewV2ScmProvider.GitHub,
        permit,
        operation: { publicationKind } as ReviewPublicationOperation,
      }),
  };
}

class MutableRollout {
  decisions: InvestigationRolloutDecision[] = [];
  readonly calls: Array<{
    readonly capability: InvestigationRolloutCapability;
    readonly target: InvestigationRolloutTarget;
  }> = [];

  async execute(input: {
    readonly capability: InvestigationRolloutCapability;
    readonly target: InvestigationRolloutTarget;
  }): Promise<InvestigationRolloutDecision> {
    this.calls.push(input);
    return this.decisions.shift() ?? InvestigationRolloutDecision.Allowed;
  }
}

function permitIdentity(): ReviewPublicationPermitIdentity {
  return {
    workspaceId: "workspace-1",
    repositoryConnectionId: "repository-1",
    scmRepositoryIdentityId: "scm-repository-1",
    pullRequestNumber: 42,
    executionId: "execution-1",
    generation: 1n,
    authorizationId: "authorization-1",
    producerReleaseId: "producer-release-1",
    reviewedHeadSha: commit("c"),
    reviewRevisionHash: digest("1"),
    projectionHash: digest("2"),
    lifecycleStateHash: digest("3"),
    commandLedgerWatermark: 1n,
    permitEpoch: 1n,
    publicationSafetyDecisionHash: digest("4"),
    publicationNotAfter: new Date("2026-08-03T12:00:00.000Z"),
  };
}

function rolloutTarget(): InvestigationRolloutTarget {
  return {
    workspaceId: "workspace-1",
    repositoryConnectionId: "repository-1",
    scmRepositoryIdentityId: "scm-repository-1",
    provider: InvestigationRolloutProvider.Codex,
    trustDomain: ReviewTrustDomain.TrustedManaged,
    producerReleaseId: "producer-release-1",
  };
}

function commit(character: string): string {
  return character.repeat(40);
}

function digest(character: string): string {
  return character.repeat(64);
}
