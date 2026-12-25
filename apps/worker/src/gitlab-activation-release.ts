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
    private readonly attestations: ProducerReleaseAttestationPort,
    private readonly materializer: {
      ensureRegistered(release: ProducerRelease): Promise<void>;
    },
  ) {
    this.bindings = parseGitLabRuntimeReleaseBindings(rawBindings);
  }

  /** Image must be the one attested on the project's protected branch. */
  async inspect(image: string): Promise<ProducerRelease> {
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
