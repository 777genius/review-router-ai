import { scmProviderCapability } from "@reviewrouter/shared/scm";
import { relatedTargetAgentCapabilityDigestsV1 } from "@reviewrouter/protocol-review-action-v2";
import { createRelatedTargetPublicationVerifier } from "./review-related-target-publication-verifier";
import { createRelatedTargetPublicationRequirementReader } from "./review-related-target-publication-requirement";
import { createRelatedTargetVotePolicyReader } from "./review-related-target-vote-policy";

type VerifierDependencies = Parameters<
  typeof createRelatedTargetPublicationVerifier
>[0];
type RegistryDependencies = Parameters<
  typeof createRelatedTargetVotePolicyReader
>[0];
type GitLabSource = Extract<
  NonNullable<ReturnType<VerifierDependencies["sourceForProvider"]>>,
  { provider: "gitlab" }
>;

/** Assemble release-bound verification for each publication effect. */
export function composeProductionRelatedTargetPublication(
  input: Readonly<{
    observations: VerifierDependencies["observations"];
    executions: VerifierDependencies["executions"];
    history: VerifierDependencies["history"];
    authorizations: RegistryDependencies["authorizations"];
    releases: RegistryDependencies["releases"];
    identities: Parameters<
      typeof createRelatedTargetPublicationRequirementReader
    >[0]["identities"];
    gitlabSource: GitLabSource | null;
  }>,
) {
  return {
    relatedTargetRequired:
      createRelatedTargetPublicationRequirementReader(input),
    relatedTargets: {
      readForVerification: (id: string) =>
        input.observations.findRelatedTargetForVerification(id),
      verify: createRelatedTargetPublicationVerifier({
        observations: input.observations,
        executions: input.executions,
        history: input.history,
        readVotePolicy: createRelatedTargetVotePolicyReader({
          authorizations: input.authorizations,
          releases: input.releases,
          qualifiedCapabilityDigests: relatedTargetAgentCapabilityDigestsV1,
        }),
        sourceForProvider: (provider) =>
          scmProviderCapability(provider, "relatedTargetRuntimeSource")
            ? input.gitlabSource
            : null,
      }),
    },
  };
}
