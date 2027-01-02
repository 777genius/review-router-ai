import {
  parseReviewRunRuntimeSnapshot,
  relatedTargetAttestedReviewerVotes,
  type ProducerReleaseQueryPort,
  type ReviewRunAuthorizationQueryPort,
} from "@reviewrouter/features-review-run-control";
import {
  relatedTargetContextExtensionV1,
  relatedTargetCodexContextExtensionV1,
  relatedTargetAgentCapabilityDigestsV1,
  reviewActionV2PublishedSchemaDigest,
} from "@reviewrouter/protocol-review-action-v2";
import type { ReviewPublicationPermitIdentity } from "@reviewrouter/features-review-publishing/v2";

/** Read reviewer identities and quorum only from the immutable run snapshot. */
export function createRelatedTargetVotePolicyReader(
  input: Readonly<{
    authorizations: Pick<
      ReviewRunAuthorizationQueryPort,
      "findReviewRunAuthorizationById"
    >;
    releases: Pick<ProducerReleaseQueryPort, "findProducerReleaseById">;
    /** Supply a digest only after that producer qualification is verified. */
    qualifiedCapabilityDigests?: Readonly<{ ocr?: string; codex?: string }>;
  }>,
) {
  return async (
    permit: ReviewPublicationPermitIdentity,
  ): Promise<Readonly<{
    voteIds: readonly string[];
    inlineMinAgreement: number;
  }> | null> => {
    try {
      const authorization =
        await input.authorizations.findReviewRunAuthorizationById(
          permit.authorizationId,
        );
      if (
        !authorization ||
        authorization.authorizationId !== permit.authorizationId ||
        authorization.producerReleaseId !== permit.producerReleaseId ||
        authorization.workspaceId !== permit.workspaceId ||
        authorization.repositoryConnectionId !==
          permit.repositoryConnectionId ||
        authorization.scmRepositoryIdentityId !==
          permit.scmRepositoryIdentityId ||
        authorization.pullRequestNumber !== permit.pullRequestNumber ||
        authorization.headSha !== permit.reviewedHeadSha ||
        authorization.reviewRevisionHash !== permit.reviewRevisionHash
      )
        return null;
      const snapshot = parseReviewRunRuntimeSnapshot(
        authorization.runtimeSnapshotCanonicalJson,
      );
      if (
        !snapshot ||
        snapshot.snapshotVersion !== 4 ||
        snapshot.producer.producerReleaseId !== permit.producerReleaseId
      )
        return null;
      const qualification = input.qualifiedCapabilityDigests;
      if (
        qualification &&
        ((qualification.ocr !== undefined &&
          qualification.ocr !== relatedTargetAgentCapabilityDigestsV1.ocr) ||
          (qualification.codex !== undefined &&
            qualification.codex !==
              relatedTargetAgentCapabilityDigestsV1.codex))
      )
        return null;
      const release = await input.releases.findProducerReleaseById(
        permit.producerReleaseId,
      );
      const voteIds = release
        ? relatedTargetAttestedReviewerVotes(authorization, snapshot, release, {
            schemaDigest: reviewActionV2PublishedSchemaDigest,
            extensionId: relatedTargetContextExtensionV1.extensionId,
            canonicalizerDigest:
              relatedTargetContextExtensionV1.canonicalizerDigest,
            ...(qualification?.ocr
              ? {
                  ocrCapabilityDigest: qualification.ocr,
                  ocrManifestCanonicalizerDigest:
                    relatedTargetContextExtensionV1.canonicalizerDigest,
                }
              : {}),
            ...(qualification?.codex
              ? {
                  codexCapabilityDigest: qualification.codex,
                  codexManifestCanonicalizerDigest:
                    relatedTargetCodexContextExtensionV1.canonicalizerDigest,
                }
              : {}),
          })
        : undefined;
      if (
        !voteIds ||
        new Set(voteIds).size !== voteIds.length ||
        !voteIds.length ||
        !Number.isSafeInteger(snapshot.inlineMinAgreement) ||
        snapshot.inlineMinAgreement < 1 ||
        snapshot.inlineMinAgreement > voteIds.length
      )
        return null;
      return { voteIds, inlineMinAgreement: snapshot.inlineMinAgreement };
    } catch {
      return null;
    }
  };
}
