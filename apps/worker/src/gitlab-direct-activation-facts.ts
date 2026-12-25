import type { PrismaClient } from "@reviewrouter/platform-db";
import {
  ReviewMutationExecutionAuthorityMode,
  ReviewMutationLaneKind,
  ReviewSafetyDecisionKind,
  ScmProvider,
  type ReviewMutationAuthorityQueryPort,
  type ReviewMutationDirectV2InitializationProofFactsQueryPort,
  type ReviewSafetyDecisionResolverPort,
  type ScmRepositoryIdentityQueryPort,
} from "@reviewrouter/features-review-run-control";
import type { GitLabProtectedActivationInventory } from "./gitlab-protected-activation-inventory";
import type { GitLabActivationRelease } from "./gitlab-activation-release";

/** Collect live facts for a newly protected project; legacy cutover is separate. */
export class GitLabDirectActivationFacts implements ReviewMutationDirectV2InitializationProofFactsQueryPort {
  constructor(
    private readonly dependencies: {
      readonly identities: ScmRepositoryIdentityQueryPort;
      readonly authorities: ReviewMutationAuthorityQueryPort;
      readonly prisma: Pick<PrismaClient, "reviewRunAuthorization">;
      readonly inventory: Pick<GitLabProtectedActivationInventory, "inspect">;
      readonly release: Pick<GitLabActivationRelease, "inspect">;
      readonly safety: ReviewSafetyDecisionResolverPort;
      readonly completionWorkerConfigured: boolean;
      readonly directInitializationEnabled: boolean;
    },
  ) {}

  async inspectDirectV2InitializationFacts(input: {
    readonly scmRepositoryIdentityId: string;
    readonly laneKind: ReviewMutationLaneKind;
  }) {
    const d = this.dependencies;
    if (input.laneKind !== ReviewMutationLaneKind.HostedReviewRouterApp)
      throw new Error("gitlab_activation_lane_invalid");
    const identity = await d.identities.findScmRepositoryIdentityById(
      input.scmRepositoryIdentityId,
    );
    if (
      !identity ||
      identity.provider !== ScmProvider.GitLab ||
      identity.normalizedSourceBaseUrl !== "https://gitlab.com" ||
      !identity.currentWorkspaceId ||
      !identity.currentRepositoryConnectionId ||
      !identity.boundAt ||
      identity.unboundAt
    )
      throw new Error("gitlab_activation_identity_unavailable");
    const inventory = await d.inventory.inspect({
      projectId: identity.externalRepositoryId,
      scmRepositoryIdentityId: identity.scmRepositoryIdentityId,
    });
    if (
      inventory.workspaceId !== identity.currentWorkspaceId ||
      inventory.repositoryConnectionId !==
        identity.currentRepositoryConnectionId ||
      inventory.scmRepositoryIdentityId !== identity.scmRepositoryIdentityId
    )
      throw new Error("gitlab_activation_identity_changed");
    const target = {
      workspaceId: inventory.workspaceId,
      repositoryConnectionId: inventory.repositoryConnectionId,
      scmRepositoryIdentityId: inventory.scmRepositoryIdentityId,
    };
    const [authority, authorizationCount, release, safety, finalIdentity] =
      await Promise.all([
        d.authorities.findReviewMutationAuthority(input),
        d.prisma.reviewRunAuthorization.count({
          where: { scmRepositoryIdentityId: input.scmRepositoryIdentityId },
        }),
        d.release.inspect(inventory.runtimeImage),
        d.safety.resolveReviewSafetyPolicy({
          decisionKind: ReviewSafetyDecisionKind.MutationEpochActivation,
          target,
        }),
        d.identities.findScmRepositoryIdentityById(
          input.scmRepositoryIdentityId,
        ),
      ]);
    if (
      !finalIdentity ||
      finalIdentity.version !== identity.version ||
      finalIdentity.currentWorkspaceId !== identity.currentWorkspaceId ||
      finalIdentity.currentRepositoryConnectionId !==
        identity.currentRepositoryConnectionId ||
      finalIdentity.unboundAt
    )
      throw new Error("gitlab_activation_identity_changed");
    const fresh = authority === null && authorizationCount === 0;
    return {
      factsVersion: "gitlab-protected-direct-activation-v1",
      facts: {
        freshV2OnlyProvisioningProven: d.directInitializationEnabled && fresh,
        noLegacyCapabilityEverIssued: fresh,
        workflowInventoryCompatible: true,
        registeredReleaseSelected: Boolean(release),
        completionWorkerConfigured: d.completionWorkerConfigured,
        executionAuthorityMode:
          ReviewMutationExecutionAuthorityMode.ManagedDispatch,
        managedWorkflowInventoryHash: inventory.inventoryHash,
        safetyDecisionEnabled: safety.effectAllowed,
        activationSafetyDecisionHash: safety.safetyDecisionHash,
      },
    } as const;
  }
}
