import {
  ProducerReleaseAttestationStatus,
  type ProducerReleaseAttestationPort,
  type ProducerReleaseAttestationResult,
} from "../ports/producer-release-attestation-ports";
import { ProducerReleaseState } from "../../domain/review-run-control-types";
import type { ProducerRelease } from "../../domain/producer-release";

/** Check only contracts compiled into the caller and preserve registry denials. */
export async function attestCompiledProducerContract<
  T extends {
    readonly schemaDigest: string;
    readonly canonicalizerDigest: string;
  },
>(
  attestations: ProducerReleaseAttestationPort,
  contracts: readonly T[],
  actionCommitSha: string,
  schemaDigest: string,
): Promise<
  | (Extract<
      ProducerReleaseAttestationResult,
      { status: ProducerReleaseAttestationStatus.Attested }
    > & { readonly contract: T })
  | Exclude<
      ProducerReleaseAttestationResult,
      { status: ProducerReleaseAttestationStatus.Attested }
    >
> {
  for (const contract of contracts) {
    if (contract.schemaDigest !== schemaDigest) continue;
    const attested = await attestations.attest({
      actionCommitSha,
      expectedSchemaDigest: schemaDigest,
      expectedCanonicalizerDigest: contract.canonicalizerDigest,
    });
    if (attested.status === ProducerReleaseAttestationStatus.Attested) {
      if (
        attested.release.schemaDigest !== schemaDigest ||
        attested.release.actionCommitSha !== actionCommitSha.toLowerCase()
      )
        return { status: ProducerReleaseAttestationStatus.Mismatch };
      return { ...attested, contract };
    }
    if (attested.status !== ProducerReleaseAttestationStatus.Mismatch)
      return attested;
  }
  return { status: ProducerReleaseAttestationStatus.Mismatch };
}

/** Bind an immutable runtime image receipt to the same registered producer as the API. */
export async function resolveBoundProducerRelease<
  T extends {
    readonly schemaDigest: string;
    readonly canonicalizerDigest: string;
  },
>(input: {
  readonly binding: {
    readonly producerActionCommitSha: string;
    readonly producerRuntimeCommitSha: string;
    readonly producerReleaseId: string;
  };
  readonly schemaDigest: string;
  readonly contracts: readonly T[];
  readonly attestations: ProducerReleaseAttestationPort;
  readonly materializer: {
    ensureRegistered(release: ProducerRelease): Promise<void>;
  };
  readonly unavailableIssue: string;
}): Promise<ProducerRelease> {
  const attested = await attestCompiledProducerContract(
    input.attestations,
    input.contracts,
    input.binding.producerActionCommitSha,
    input.schemaDigest,
  );
  if (
    attested.status !== ProducerReleaseAttestationStatus.Attested ||
    attested.release.producerReleaseId !== input.binding.producerReleaseId ||
    attested.release.state !== ProducerReleaseState.Registered ||
    attested.release.runtimeCommitSha !== input.binding.producerRuntimeCommitSha
  )
    throw new Error(input.unavailableIssue);
  await input.materializer.ensureRegistered(attested.release);
  return attested.release;
}
