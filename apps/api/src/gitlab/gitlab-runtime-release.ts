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

type Binding = Readonly<{
  image: string;
  imageSourceCommitSha: string;
  producerActionCommitSha: string;
  producerRuntimeCommitSha: string;
  producerReleaseId: string;
}>;

export class GitLabRuntimeReleaseResolver {
  private readonly bindings: ReadonlyMap<string, Binding>;

  constructor(
    raw: string,
    private readonly attestations: ProducerReleaseAttestationPort,
    private readonly materializer: {
      ensureRegistered(release: ProducerRelease): Promise<void>;
    },
  ) {
    let rows: unknown;
    try {
      if (Buffer.byteLength(raw, "utf8") > 65_536) throw new Error();
      rows = JSON.parse(raw);
    } catch {
      throw new Error("gitlab_runtime_release_bindings_invalid");
    }
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 32)
      throw new Error("gitlab_runtime_release_bindings_invalid");
    const bindings = new Map<string, Binding>();
    for (const value of rows) {
      if (
        !value ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        Object.keys(value).sort().join(",") !==
          "image,imageSourceCommitSha,producerActionCommitSha,producerReleaseId,producerRuntimeCommitSha" ||
        typeof value.image !== "string" ||
        !/^ghcr\.io\/777genius\/review-router-gitlab-runtime@sha256:[a-f0-9]{64}$/u.test(
          value.image,
        ) ||
        typeof value.imageSourceCommitSha !== "string" ||
        !/^[a-f0-9]{40}$/u.test(value.imageSourceCommitSha) ||
        typeof value.producerActionCommitSha !== "string" ||
        !/^[a-f0-9]{40}$/u.test(value.producerActionCommitSha) ||
        typeof value.producerRuntimeCommitSha !== "string" ||
        !/^[a-f0-9]{40}$/u.test(value.producerRuntimeCommitSha) ||
        typeof value.producerReleaseId !== "string" ||
        !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value.producerReleaseId) ||
        bindings.has(value.image)
      )
        throw new Error("gitlab_runtime_release_bindings_invalid");
      bindings.set(
        value.image,
        Object.freeze({
          image: value.image,
          imageSourceCommitSha: value.imageSourceCommitSha,
          producerActionCommitSha: value.producerActionCommitSha,
          producerRuntimeCommitSha: value.producerRuntimeCommitSha,
          producerReleaseId: value.producerReleaseId,
        }),
      );
    }
    this.bindings = bindings;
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
