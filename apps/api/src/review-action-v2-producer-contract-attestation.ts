import {
  ProducerReleaseAttestationStatus,
  attestCompiledProducerContract,
  type ProducerReleaseAttestationPort,
  type ProducerReleaseAttestationResult,
} from "@reviewrouter/features-review-run-control";
import {
  reviewActionV2SupportedContracts,
  type ReviewActionV2ContractDescriptor,
} from "@reviewrouter/protocol-review-action-v2";

type CompiledProducerContractAttestation =
  | (Extract<
      ProducerReleaseAttestationResult,
      { status: ProducerReleaseAttestationStatus.Attested }
    > & {
      readonly contract: ReviewActionV2ContractDescriptor;
    })
  | Exclude<
      ProducerReleaseAttestationResult,
      { status: ProducerReleaseAttestationStatus.Attested }
    >;

/** The Action SHA must already come from verified SCM identity, never the wire body. */
export async function attestCompiledReviewActionV2ProducerContract(
  attestations: ProducerReleaseAttestationPort,
  actionCommitSha: string,
  schemaDigest: string,
): Promise<CompiledProducerContractAttestation> {
  return attestCompiledProducerContract(
    attestations,
    reviewActionV2SupportedContracts(),
    actionCommitSha,
    schemaDigest,
  );
}
