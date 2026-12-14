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

/** Resolve the same deployment receipt and compiled producer contract as run authorization. */
export class GitLabActivationRelease {
  private readonly bindings: ReturnType<
    typeof parseGitLabRuntimeReleaseBindings
  >;

  constructor(
    rawBindings: string,
    private readonly image: string,
    private readonly attestations: ProducerReleaseAttestationPort,
    private readonly materializer: {
      ensureRegistered(release: ProducerRelease): Promise<void>;
    },
  ) {
    this.bindings = parseGitLabRuntimeReleaseBindings(rawBindings);
  }

  async inspect(): Promise<ProducerRelease> {
    const binding = this.bindings.get(this.image);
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
