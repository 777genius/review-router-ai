import {
  ProviderExecutionProfile,
  ReviewProviderKind as EvidenceProviderKind,
  type ReviewObservationQueryPort,
} from "@reviewrouter/features-review-evidence";
import {
  reviewProjectionObservationAuthorityFromJson,
  ReviewProjectionAuthoritySource,
  type ReviewExecutionQueryPort,
} from "@reviewrouter/features-review-executions";
import {
  ReviewInvestigationConclusion,
  type InvestigationStorePort,
} from "@reviewrouter/features-review-investigations";
import {
  InvestigationRolloutCapability,
  InvestigationRolloutDecision,
  InvestigationRolloutProvider,
  type ResolveInvestigationRollout,
} from "@reviewrouter/features-review-investigation-operations";
import {
  ReviewPublicationKind,
  resolutionWriterProofMatchesCut,
  type ReviewPublicationPermitIdentity,
  type ResolutionHistoryActivationStatePort,
  type ResolutionWriterDrainQualificationPort,
} from "@reviewrouter/features-review-publishing/v2";
import type { ReviewRunAuthorizationQueryPort } from "@reviewrouter/features-review-run-control";
import {
  ReviewV2PublicationEffectGateDecision,
  type ReviewV2PublicationEffectGatePort,
} from "@reviewrouter/features-review-publishing/v2";
import type { createRelatedTargetPublicationVerifier } from "./review-related-target-publication-verifier";

export type ProductionReviewInvestigationPublicationEffectGateDependencies =
  Readonly<{
    executions: Pick<ReviewExecutionQueryPort, "findExecution">;
    observations: Pick<ReviewObservationQueryPort, "findById">;
    investigations: Pick<InvestigationStorePort, "findByCertificateId">;
    authorizations: Pick<
      ReviewRunAuthorizationQueryPort,
      "findReviewRunAuthorizationById"
    >;
    rollout: Pick<ResolveInvestigationRollout, "execute">;
    /** Immutable producer profile decides whether legacy publication is forbidden. */
    relatedTargetRequired?: (
      permit: ReviewPublicationPermitIdentity,
      provider: Parameters<
        ReviewV2PublicationEffectGatePort["authorize"]
      >[0]["provider"],
    ) => Promise<boolean>;
    resolutionWriters?: ResolutionWriterDrainQualificationPort;
    resolutionHistory?: Pick<
      ResolutionHistoryActivationStatePort,
      "readActivation"
    >;
    /** Optional staged seam. Production leaves this unset until the complete
     * evidence, ledger and SCM path has been independently verified. */
    relatedTargets?: Readonly<{
      readForVerification: ReviewObservationQueryPort["findById"];
      verify: ReturnType<typeof createRelatedTargetPublicationVerifier>;
    }>;
  }>;

export function createProductionReviewInvestigationPublicationEffectGate(
  dependencies: ProductionReviewInvestigationPublicationEffectGateDependencies,
): ReviewV2PublicationEffectGatePort {
  return new ProductionReviewInvestigationPublicationEffectGate(dependencies);
}

class ProductionReviewInvestigationPublicationEffectGate implements ReviewV2PublicationEffectGatePort {
  constructor(
    private readonly dependencies: ProductionReviewInvestigationPublicationEffectGateDependencies,
  ) {}

  async authorize(
    input: Parameters<ReviewV2PublicationEffectGatePort["authorize"]>[0],
  ): Promise<ReviewV2PublicationEffectGateDecision> {
    try {
      if (
        input.operation.publicationKind ===
          ReviewPublicationKind.ThreadLifecycle &&
        this.dependencies.resolutionWriters
      ) {
        const cut = await this.dependencies.resolutionHistory?.readActivation(
          input.permit,
        );
        const current = await this.dependencies.resolutionWriters.qualify(
          input.permit,
        );
        if (
          !cut ||
          current.status !== "qualified" ||
          !resolutionWriterProofMatchesCut(current.proof, cut)
        )
          return ReviewV2PublicationEffectGateDecision.Unavailable;
      }
      const snapshot = await this.dependencies.executions.findExecution(
        input.permit.executionId,
      );
      if (
        !snapshot ||
        !publicationExecutionMatchesPermit(snapshot, input.permit) ||
        !snapshot.artifact ||
        // V2 requires an authoritative source/context recheck at this effect
        // boundary; do not infer permission from an empty observation list.
        snapshot.artifact.projectionEnvelopeVersion !== 1 ||
        snapshot.artifact.projectionHash !== input.permit.projectionHash
      ) {
        return ReviewV2PublicationEffectGateDecision.Unavailable;
      }
      const relatedTargetRequired = this.dependencies.relatedTargetRequired
        ? await this.dependencies.relatedTargetRequired(
            input.permit,
            input.provider,
          )
        : undefined;
      if (
        relatedTargetRequired !== undefined &&
        typeof relatedTargetRequired !== "boolean"
      )
        return ReviewV2PublicationEffectGateDecision.Unavailable;
      if (relatedTargetRequired && !this.dependencies.relatedTargets)
        return ReviewV2PublicationEffectGateDecision.Unavailable;
      const authority = reviewProjectionObservationAuthorityFromJson(
        snapshot.artifact.projectionEnvelopeJson,
      );
      const attachedObservationIds = new Set(
        snapshot.observationRefs.map((reference) => reference.observationId),
      );
      if (
        authority.observationIds.some(
          (observationId) => !attachedObservationIds.has(observationId),
        )
      ) {
        return ReviewV2PublicationEffectGateDecision.Unavailable;
      }
      const inspectLegacyCleanAttachments =
        authority.source ===
          ReviewProjectionAuthoritySource.LegacyOccurrenceLineage &&
        authority.observationIds.length === 0;
      const observationIds = inspectLegacyCleanAttachments
        ? [...attachedObservationIds]
        : authority.observationIds;
      // The legacy reader hides related-target versions. Only a verifier may
      // read it, and the complete execution must be checked on every effect.
      const attachedObservations = await Promise.all(
        [...attachedObservationIds].map(async (observationId) => {
          const legacy =
            await this.dependencies.observations.findById(observationId);
          if (legacy) return legacy;
          const staged =
            await this.dependencies.relatedTargets?.readForVerification(
              observationId,
            );
          return (staged?.manifestVersion === 2 &&
            staged.providerKind === "ocr") ||
            (staged?.manifestVersion === 3 && staged.providerKind === "codex")
            ? staged
            : null;
        }),
      );
      if (attachedObservations.some((observation) => observation === null)) {
        return ReviewV2PublicationEffectGateDecision.Unavailable;
      }
      const hasRelatedTargets = attachedObservations.some(
        (observation) =>
          observation?.manifestVersion === 2 ||
          observation?.manifestVersion === 3,
      );
      if (relatedTargetRequired === true && !hasRelatedTargets)
        return ReviewV2PublicationEffectGateDecision.Unavailable;
      if (relatedTargetRequired === false && hasRelatedTargets)
        return ReviewV2PublicationEffectGateDecision.Unavailable;
      if (hasRelatedTargets) {
        const verifier = this.dependencies.relatedTargets?.verify;
        if (
          !verifier ||
          !(await verifier({
            provider: input.provider,
            permit: input.permit,
            snapshot,
          }))
        )
          return ReviewV2PublicationEffectGateDecision.Unavailable;
      }
      const observationsById = new Map(
        attachedObservations
          .filter(
            (observation): observation is NonNullable<typeof observation> =>
              observation !== null,
          )
          .map((observation) => [observation.observationId, observation]),
      );
      const availableObservations = observationIds
        .map((observationId) => observationsById.get(observationId))
        .filter(
          (observation): observation is NonNullable<typeof observation> =>
            observation !== undefined,
        );
      if (availableObservations.length !== observationIds.length)
        return ReviewV2PublicationEffectGateDecision.Unavailable;
      const investigationObservations: typeof availableObservations = [];
      for (const observation of availableObservations) {
        const hasCertificateId =
          observation.investigationCertificateId !== null;
        const hasCertificateHash =
          observation.investigationCertificateHash !== null;
        const isInvestigation =
          observation.executionProfile ===
          ProviderExecutionProfile.InvestigationGatewayV1;
        if (
          hasCertificateId !== hasCertificateHash ||
          isInvestigation !== hasCertificateId
        ) {
          return ReviewV2PublicationEffectGateDecision.Unavailable;
        }
        if (inspectLegacyCleanAttachments) {
          if (isInvestigation) {
            return ReviewV2PublicationEffectGateDecision.Unavailable;
          }
          continue;
        }
        if (isInvestigation) investigationObservations.push(observation);
      }
      if (investigationObservations.length === 0) {
        return ReviewV2PublicationEffectGateDecision.Allowed;
      }
      const authorization =
        await this.dependencies.authorizations.findReviewRunAuthorizationById(
          input.permit.authorizationId,
        );
      if (
        !authorization ||
        !authorizationMatchesPermit(authorization, input.permit)
      ) {
        return ReviewV2PublicationEffectGateDecision.Unavailable;
      }
      for (const observation of investigationObservations) {
        if (!observation.investigationCertificateId) {
          return ReviewV2PublicationEffectGateDecision.Unavailable;
        }
        const investigation =
          await this.dependencies.investigations.findByCertificateId(
            observation.investigationCertificateId,
          );
        if (
          !investigation?.certificate ||
          investigation.certificate.certificateId !==
            observation.investigationCertificateId ||
          investigation.certificate.certificateHash !==
            observation.investigationCertificateHash ||
          !investigationMatchesObservation(investigation, observation) ||
          investigation.scope.trustDomain !== authorization.trustDomain ||
          observation.producerReleaseId !== authorization.producerReleaseId
        ) {
          return ReviewV2PublicationEffectGateDecision.Unavailable;
        }
        const provider = supportedInvestigationProvider(
          observation.providerKind,
        );
        if (provider === null) {
          return ReviewV2PublicationEffectGateDecision.Disabled;
        }
        const target = {
          workspaceId: authorization.workspaceId,
          repositoryConnectionId: authorization.repositoryConnectionId,
          scmRepositoryIdentityId: authorization.scmRepositoryIdentityId,
          provider,
          trustDomain: authorization.trustDomain,
          producerReleaseId: authorization.producerReleaseId,
        } as const;
        const production = await this.dependencies.rollout.execute({
          capability: InvestigationRolloutCapability.ProductionEffects,
          target,
        });
        if (production !== InvestigationRolloutDecision.Allowed) {
          return rolloutEffectDecision(production);
        }
        if (
          investigation.certificate.conclusion ===
          ReviewInvestigationConclusion.VerifiedClean
        ) {
          const verifiedClean = await this.dependencies.rollout.execute({
            capability: InvestigationRolloutCapability.VerifiedClean,
            target,
          });
          if (verifiedClean !== InvestigationRolloutDecision.Allowed) {
            return rolloutEffectDecision(verifiedClean);
          }
        }
      }
      return ReviewV2PublicationEffectGateDecision.Allowed;
    } catch {
      return ReviewV2PublicationEffectGateDecision.Unavailable;
    }
  }
}

function publicationExecutionMatchesPermit(
  snapshot: NonNullable<
    Awaited<ReturnType<ReviewExecutionQueryPort["findExecution"]>>
  >,
  permit: ReviewPublicationPermitIdentity,
): boolean {
  const execution = snapshot.execution;
  return (
    execution.executionId === permit.executionId &&
    execution.generation === permit.generation &&
    execution.authorizationId === permit.authorizationId &&
    execution.producerReleaseId === permit.producerReleaseId &&
    execution.workspaceId === permit.workspaceId &&
    execution.repositoryConnectionId === permit.repositoryConnectionId &&
    execution.scmRepositoryIdentityId === permit.scmRepositoryIdentityId &&
    execution.pullRequestNumber === permit.pullRequestNumber &&
    execution.revision.headSha === permit.reviewedHeadSha &&
    execution.revision.reviewRevisionHash === permit.reviewRevisionHash
  );
}

function authorizationMatchesPermit(
  authorization: NonNullable<
    Awaited<
      ReturnType<
        ReviewRunAuthorizationQueryPort["findReviewRunAuthorizationById"]
      >
    >
  >,
  permit: ReviewPublicationPermitIdentity,
): boolean {
  return (
    authorization.authorizationId === permit.authorizationId &&
    authorization.workspaceId === permit.workspaceId &&
    authorization.repositoryConnectionId === permit.repositoryConnectionId &&
    authorization.scmRepositoryIdentityId === permit.scmRepositoryIdentityId &&
    authorization.pullRequestNumber === permit.pullRequestNumber &&
    authorization.producerReleaseId === permit.producerReleaseId
  );
}

function investigationMatchesObservation(
  investigation: NonNullable<
    Awaited<ReturnType<InvestigationStorePort["findByCertificateId"]>>
  >,
  observation: NonNullable<
    Awaited<ReturnType<ReviewObservationQueryPort["findById"]>>
  >,
): boolean {
  return (
    investigation.scope.workspaceId === observation.scope.workspaceId &&
    investigation.scope.repositoryConnectionId ===
      observation.scope.repositoryConnectionId &&
    investigation.scope.scmRepositoryIdentityId ===
      observation.scope.scmRepositoryIdentityId &&
    investigation.scope.pullRequestNumber ===
      observation.scope.pullRequestNumber &&
    investigation.scope.authorizationScopeHash ===
      observation.scope.authorizationScopeHash &&
    investigation.scope.trustDomain === observation.trustDomain &&
    investigation.revision.baseSha === observation.sourceRevision.baseSha &&
    investigation.revision.mergeBaseSha ===
      observation.sourceRevision.mergeBaseSha &&
    investigation.revision.headSha === observation.sourceRevision.headSha &&
    investigation.revision.reviewRevisionHash ===
      observation.sourceRevision.reviewRevisionHash &&
    investigation.certificate?.producerReleaseId ===
      observation.producerReleaseId &&
    investigation.certificate.reviewRevisionHash ===
      observation.sourceRevision.reviewRevisionHash
  );
}

function rolloutEffectDecision(
  decision: InvestigationRolloutDecision,
): ReviewV2PublicationEffectGateDecision {
  return decision === InvestigationRolloutDecision.Unavailable
    ? ReviewV2PublicationEffectGateDecision.Unavailable
    : ReviewV2PublicationEffectGateDecision.Disabled;
}

function supportedInvestigationProvider(
  provider: EvidenceProviderKind,
): InvestigationRolloutProvider | null {
  switch (provider) {
    case EvidenceProviderKind.Codex:
      return InvestigationRolloutProvider.Codex;
    case EvidenceProviderKind.ClaudeCode:
      return InvestigationRolloutProvider.Claude;
    case EvidenceProviderKind.OpenRouter:
    case EvidenceProviderKind.Ocr:
    case EvidenceProviderKind.Unknown:
      return null;
  }
}
