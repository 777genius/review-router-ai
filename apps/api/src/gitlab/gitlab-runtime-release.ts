import { parseGitLabRuntimeReleaseBindings } from "@reviewrouter/features-gitlab-integration";
import {
  ProducerReleaseAttestationStatus,
  ProducerReleaseState,
  type ProducerRelease,
  type ProducerReleaseAttestationPort,
} from "@reviewrouter/features-review-run-control";
import { reviewActionV2PublishedSchemaDigest } from "@reviewrouter/protocol-review-action-v2";
import { attestCompiledReviewActionV2ProducerContract } from "../review-action-v2-producer-contract-attestation";

/** Operator-owned image-to-source receipts, created only after release verification.
 * The configured mapping is trusted deployment input, not a provenance verifier. */
export const gitLabRuntimeReleaseBindingsEnv =
  "REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON";

export class GitLabRuntimeReleaseResolver {
  private readonly bindings: ReturnType<
    typeof parseGitLabRuntimeReleaseBindings
  >;

  constructor(
    raw: string,
    private readonly attestations: ProducerReleaseAttestationPort,
    private readonly materializer: {
      ensureRegistered(release: ProducerRelease): Promise<void>;
    },
  ) {
    this.bindings = parseGitLabRuntimeReleaseBindings(raw);
  }

  /** Image must come from the protected dispatch receipt, never the job body. */
  async resolve(image: string): Promise<ProducerRelease> {
    const binding = this.bindings.get(image);
    if (!binding) throw new Error("gitlab_runtime_release_unavailable");
    const attested = await attestCompiledReviewActionV2ProducerContract(
      this.attestations,
      binding.producerActionCommitSha,
      reviewActionV2PublishedSchemaDigest,
    );
    if (
      attested.status !== ProducerReleaseAttestationStatus.Attested ||
      attested.release.producerReleaseId !== binding.producerReleaseId ||
      attested.release.state !== ProducerReleaseState.Registered ||
      attested.release.runtimeCommitSha !== binding.producerRuntimeCommitSha
    )
      throw new Error("gitlab_runtime_release_unavailable");
    await this.materializer.ensureRegistered(attested.release);
    return attested.release;
  }
}
