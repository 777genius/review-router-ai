import {
  ResolveReviewSafetyPolicy,
  ReviewMutationAuthorityCommandKind,
  ReviewMutationAuthorityPreflightStatus,
  ReviewMutationAuthorityWriteStatus,
  ReviewMutationLaneKind,
  ReviewSafetyCapability,
  ReviewSafetyControlWriteStatus,
  ReviewSafetyDecisionKind,
  ReviewSafetyPolicyScope,
  ReviewSafetyRolloutMode,
  createReviewSafetyPolicy,
  reviewMutationAuthorityProofReference,
  type ClockPort,
  type ManageReviewMutationAuthority,
  type ManageReviewSafetyControls,
  type ReviewMutationAuthorityQueryPort,
  type ReviewSafetyEmergencyControlQueryPort,
  type ReviewSafetyPolicyQueryPort,
  type Sha256DigestPort,
} from "@reviewrouter/features-review-run-control";
import type { GitLabProtectedActivationInventory } from "./gitlab-protected-activation-inventory";
import type { GitLabActivationRelease } from "./gitlab-activation-release";
import type { GitLabDirectActivationFacts } from "./gitlab-direct-activation-facts";

const capabilities = [
  ReviewSafetyCapability.MutationEpochV2,
  ReviewSafetyCapability.RunAuthorizationV2,
  ReviewSafetyCapability.EvidenceWritesV2,
  ReviewSafetyCapability.EvidenceReuseV2,
  ReviewSafetyCapability.PublicationOperationsV2,
] as const;
const decisions = [
  ReviewSafetyDecisionKind.MutationEpochActivation,
  ReviewSafetyDecisionKind.RunAuthorization,
  ReviewSafetyDecisionKind.ObservationAcceptance,
  ReviewSafetyDecisionKind.ExactRevisionCrossExecutionReuse,
  ReviewSafetyDecisionKind.PublicationMutation,
] as const;

/** Initialize only a fresh protected GitLab identity, preserving parent safety restrictions. */
export class GitLabDirectActivation {
  constructor(
    private readonly d: {
      readonly inventory: Pick<GitLabProtectedActivationInventory, "inspect">;
      readonly release: Pick<GitLabActivationRelease, "inspect">;
      readonly authorities: ReviewMutationAuthorityQueryPort;
      readonly mutation: Pick<
        ManageReviewMutationAuthority,
        "preflight" | "initializeDirectV2"
      >;
      readonly facts: Pick<
        GitLabDirectActivationFacts,
        "inspectDirectV2InitializationFacts"
      >;
      readonly safetyQueries: ReviewSafetyPolicyQueryPort &
        ReviewSafetyEmergencyControlQueryPort;
      readonly safetyControls: Pick<
        ManageReviewSafetyControls,
        "updateReviewSafetyPolicy"
      >;
      readonly clock: ClockPort;
      readonly digest: Sha256DigestPort;
    },
  ) {}

  async activate(input: {
    readonly projectId: string;
    readonly sourceBaseUrl: string;
    readonly scmRepositoryIdentityId: string;
  }): Promise<"created" | "existing" | "blocked"> {
    const d = this.d;
    const authorityKey = {
      scmRepositoryIdentityId: input.scmRepositoryIdentityId,
      laneKind: ReviewMutationLaneKind.HostedReviewRouterApp,
    };
    if (await d.authorities.findReviewMutationAuthority(authorityKey))
      return "existing";
    const initialFacts =
      await d.facts.inspectDirectV2InitializationFacts(authorityKey);
    if (
      !initialFacts.facts.freshV2OnlyProvisioningProven ||
      !initialFacts.facts.noLegacyCapabilityEverIssued ||
      !initialFacts.facts.completionWorkerConfigured
    )
      return "blocked";
    const inventory = await d.inventory.inspect(input);
    if (
      inventory.inventoryHash !==
      initialFacts.facts.managedWorkflowInventoryHash
    )
      return "blocked";
    await d.release.inspect(inventory.runtimeImage);
    const target = {
      workspaceId: inventory.workspaceId,
      repositoryConnectionId: inventory.repositoryConnectionId,
      scmRepositoryIdentityId: inventory.scmRepositoryIdentityId,
    };
    const scope = {
      scope: ReviewSafetyPolicyScope.Repository,
      ...target,
    } as const;
    const [policies, controls] = await Promise.all([
      d.safetyQueries.findApplicableReviewSafetyPolicies({
        target,
        capabilities,
      }),
      d.safetyQueries.findApplicableReviewSafetyEmergencyControls(target),
    ]);
    const local = policies.filter(
      (policy) => policy.scope.scope === ReviewSafetyPolicyScope.Repository,
    );
    if (
      local.some(
        (policy) => policy.rolloutMode !== ReviewSafetyRolloutMode.Enabled,
      )
    )
      return "blocked";
    const missing = capabilities.filter(
      (capability) => !local.some((policy) => policy.capability === capability),
    );
    const previewPolicies = [
      ...policies,
      ...missing.map((capability) =>
        createReviewSafetyPolicy({
          policyId: `gitlab-preview:${capability}`,
          scope,
          capability,
          rolloutMode: ReviewSafetyRolloutMode.Enabled,
          updatedBy: inventory.userId,
          updatedAt: d.clock.now(),
        }),
      ),
    ];
    const preview = new ResolveReviewSafetyPolicy({
      clock: d.clock,
      digest: d.digest,
      policyQueries: {
        findApplicableReviewSafetyPolicies: async () => previewPolicies,
      },
      emergencyQueries: {
        findApplicableReviewSafetyEmergencyControls: async () => controls,
      },
    });
    const allowed = await Promise.all(
      decisions.map((decisionKind) =>
        preview.resolveReviewSafetyPolicy({ decisionKind, target }),
      ),
    );
    if (allowed.some((decision) => !decision.effectAllowed)) return "blocked";
    for (const capability of missing) {
      await inventory.assertCurrent();
      if (await d.authorities.findReviewMutationAuthority(authorityKey))
        return "existing";
      const write = await d.safetyControls.updateReviewSafetyPolicy({
        expectedVersion: 0,
        scope,
        capability,
        rolloutMode: ReviewSafetyRolloutMode.Enabled,
        updatedBy: inventory.userId,
      });
      if (write.status === ReviewSafetyControlWriteStatus.Conflict)
        return "blocked";
    }
    await inventory.assertCurrent();
    const preflight = await d.mutation.preflight({
      scmRepositoryIdentityId: input.scmRepositoryIdentityId,
      operation: ReviewMutationAuthorityCommandKind.DirectV2Initialize,
    });
    if (
      preflight.status !== ReviewMutationAuthorityPreflightStatus.Ready ||
      !preflight.proof
    )
      return "blocked";
    const result = await d.mutation.initializeDirectV2({
      scmRepositoryIdentityId: input.scmRepositoryIdentityId,
      proof: reviewMutationAuthorityProofReference(preflight.proof),
    });
    if (result.status === ReviewMutationAuthorityWriteStatus.Created)
      return "created";
    if (result.status === ReviewMutationAuthorityWriteStatus.Restored)
      return "existing";
    return "blocked";
  }
}
