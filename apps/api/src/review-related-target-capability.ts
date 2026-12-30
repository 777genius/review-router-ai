import {
  relatedTargetContextExtensionV1,
  relatedTargetCodexContextExtensionV1,
  reviewActionV2PublishedSchemaDigest,
} from "@reviewrouter/protocol-review-action-v2";
import {
  ProducerReleaseState,
  relatedTargetAttestedReviewerVotes as attestReviewerVotes,
  type RelatedTargetAttestationRelease,
  type RelatedTargetAuthorization,
  type ProducerReleaseQueryPort,
  type ReviewRunAuthorization,
  type ReviewRunRuntimeSnapshot,
  type ReviewRunRuntimeSnapshotV4,
} from "@reviewrouter/features-review-run-control";

export const relatedTargetCapabilityRuntimeEnvKey =
  "REVIEW_ROUTER_RELATED_TARGET_CONTEXT_CAPABILITY_JSON";
/** Set only by an authorized checkout when recurrence handling is mandatory. */
export const relatedTargetRequiredRuntimeEnvKey =
  "REVIEW_ROUTER_RELATED_TARGET_CONTEXT_REQUIRED";

export type { RelatedTargetAuthorization } from "@reviewrouter/features-review-run-control";

/** Values must come from independently qualified generated sources, never
 * from the release row itself. Omit until the corresponding producer is ready. */
export type QualifiedRelatedTargetCapabilitiesV2 = Readonly<{
  ocrCapabilityDigest?: string;
  codexCapabilityDigest?: string;
}>;

/** Use the published contract as the attestation expectation at this boundary. */
export function relatedTargetAttestedReviewerVotes(
  authorization: RelatedTargetAuthorization,
  snapshot: ReviewRunRuntimeSnapshotV4,
  release: RelatedTargetAttestationRelease,
  qualifiedV2?: QualifiedRelatedTargetCapabilitiesV2,
): readonly string[] | undefined {
  return attestReviewerVotes(authorization, snapshot, release, {
    schemaDigest: reviewActionV2PublishedSchemaDigest,
    extensionId: relatedTargetContextExtensionV1.extensionId,
    canonicalizerDigest: relatedTargetContextExtensionV1.canonicalizerDigest,
    ocrManifestCanonicalizerDigest:
      relatedTargetContextExtensionV1.canonicalizerDigest,
    codexManifestCanonicalizerDigest:
      relatedTargetCodexContextExtensionV1.canonicalizerDigest,
    ...(qualifiedV2 ?? {}),
  });
}

/** A release's registered profile is immutable for the lifetime of a run. */
export function createRelatedTargetRequirementReader(
  input: Readonly<{
    releases: Pick<ProducerReleaseQueryPort, "findProducerReleaseById">;
  }>,
) {
  return async (
    authorization: Pick<
      ReviewRunAuthorization,
      "producerReleaseId" | "schemaDigest"
    >,
  ): Promise<boolean> => {
    const producerReleaseId = authorization.producerReleaseId;
    const schemaDigest = authorization.schemaDigest;
    const release =
      await input.releases.findProducerReleaseById(producerReleaseId);
    if (
      !release ||
      release.state !== ProducerReleaseState.Registered ||
      release.producerReleaseId !== producerReleaseId ||
      release.schemaDigest !== schemaDigest
    )
      throw new Error("related_target_release_unavailable");
    return release.relatedTargetProfile != null;
  };
}
export function createRelatedTargetCapabilityReader(
  input: Readonly<{
    releases: Pick<ProducerReleaseQueryPort, "findProducerReleaseById">;
    qualifiedV2?: QualifiedRelatedTargetCapabilitiesV2;
  }>,
) {
  const supplied = input.qualifiedV2;
  const ocrCapabilityDigest = supplied?.ocrCapabilityDigest;
  const codexCapabilityDigest = supplied?.codexCapabilityDigest;
  const qualifiedV2 = supplied
    ? Object.freeze({
        ...(ocrCapabilityDigest === undefined ? {} : { ocrCapabilityDigest }),
        ...(codexCapabilityDigest === undefined
          ? {}
          : { codexCapabilityDigest }),
      })
    : undefined;
  if (
    qualifiedV2 &&
    Object.values(qualifiedV2).some((value) => !/^[a-f0-9]{64}$/.test(value))
  )
    throw new Error("related_target_qualification_invalid");
  return async (
    authorization: RelatedTargetAuthorization,
    snapshot: ReviewRunRuntimeSnapshot,
  ) => {
    if (snapshot.snapshotVersion !== 4) return undefined;
    // Freeze the admission facts before awaiting the release store. A caller
    // must not be able to alter the selected vote or binary during that read.
    const capturedAuthorization: RelatedTargetAuthorization = {
      producerReleaseId: authorization.producerReleaseId,
      schemaDigest: authorization.schemaDigest,
      providerVoteLanes: authorization.providerVoteLanes.map((lane) => ({
        providerKind: lane.providerKind,
        providerVoteIdentityHash: lane.providerVoteIdentityHash,
      })),
    };
    const capturedSnapshot = structuredClone(snapshot);
    const release = await input.releases.findProducerReleaseById(
      capturedAuthorization.producerReleaseId,
    );
    const profile = release?.relatedTargetProfile;
    if (!release || !profile) return undefined;
    const votes = relatedTargetAttestedReviewerVotes(
      capturedAuthorization,
      capturedSnapshot,
      release,
      qualifiedV2,
    );
    if (!votes) return undefined;
    if ("version" in profile) {
      return Object.freeze({
        version: 3 as const,
        schemaDigest: release.schemaDigest,
        producerReleaseId: release.producerReleaseId,
        lanes: Object.freeze(
          votes.map((providerVoteIdentityHash) => {
            const reviewer = capturedSnapshot.reviewers.find(
              (row) =>
                row.providerVoteIdentityHash === providerVoteIdentityHash,
            )!;
            const agent = reviewer.agentProfile;
            const qualified = profile.agents.find(
              (entry) =>
                entry.agentKind === agent.agentKind &&
                entry.profileRef === agent.profileRef,
            )!;
            return Object.freeze({
              providerVoteIdentityHash,
              agentKind: agent.agentKind,
              profileRef: agent.profileRef,
              packageVersion: agent.packageVersion,
              binarySha256: agent.binarySha256,
              capabilityContract: qualified.capabilityContract,
              capabilityDigest: qualified.capabilityDigest,
              manifestVersion: qualified.manifestVersion,
              manifestExtensionId: qualified.manifestExtensionId,
              manifestCanonicalizerDigest:
                qualified.manifestCanonicalizerDigest,
            });
          }),
        ),
      });
    }
    const capability = Object.freeze({
      extensionId: profile.extensionId,
      canonicalizerDigest: profile.canonicalizerDigest,
      schemaDigest: release.schemaDigest,
      producerReleaseId: release.producerReleaseId,
    });
    if (votes.length === 1)
      return Object.freeze({
        ...capability,
        binarySha256: capturedSnapshot.reviewers[0]!.agentProfile.binarySha256,
      });
    return Object.freeze({
      version: 2 as const,
      lanes: Object.freeze(
        votes.map((providerVoteIdentityHash) =>
          Object.freeze({
            providerVoteIdentityHash,
            ...capability,
            binarySha256: capturedSnapshot.reviewers.find(
              (row) =>
                row.providerVoteIdentityHash === providerVoteIdentityHash,
            )!.agentProfile.binarySha256,
          }),
        ),
      ),
    });
  };
}
