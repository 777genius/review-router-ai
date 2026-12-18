import { parseGitLabRuntimeReleaseBindings } from "@reviewrouter/features-gitlab-integration";
import {
  resolveBoundProducerRelease,
  type ProducerRelease,
  type ProducerReleaseAttestationPort,
} from "@reviewrouter/features-review-run-control";
import {
  reviewActionV2PublishedSchemaDigest,
  reviewActionV2SupportedContracts,
} from "@reviewrouter/protocol-review-action-v2";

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
    return resolveBoundProducerRelease({
      binding,
      schemaDigest: reviewActionV2PublishedSchemaDigest,
      contracts: reviewActionV2SupportedContracts(),
      attestations: this.attestations,
      materializer: this.materializer,
      unavailableIssue: "gitlab_runtime_release_unavailable",
    });
  }
}
