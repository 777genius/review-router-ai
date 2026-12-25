import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  ReviewMutationAuthorityPreflightStatus,
  ManageReviewMutationAuthority,
  ReviewMutationAuthorityInitializationMode,
  ReviewMutationAuthorityProofCollector,
  ReviewMutationAuthorityProofKind,
  ReviewMutationAuthorityProofVersion,
  ReviewMutationAuthorityWriteStatus,
  ReviewMutationExecutionAuthorityMode,
  ReviewMutationLaneKind,
  ReviewSafetyControlWriteStatus,
  ReviewSafetyCapability,
  ReviewSafetyPolicyScope,
  ReviewSafetyRolloutMode,
  createReviewSafetyPolicy,
  createReviewSafetyEmergencyControl,
  ReviewMutationMode,
  ScmProvider,
  sealReviewMutationAuthorityProof,
} from "@reviewrouter/features-review-run-control";
import { GitLabDirectActivation } from "./gitlab-direct-activation";
import { GitLabDirectActivationFacts } from "./gitlab-direct-activation-facts";
import { createReviewRunControlTestKit } from "@reviewrouter/features-review-run-control/testing";

const facts = {
  freshV2OnlyProvisioningProven: true,
  noLegacyCapabilityEverIssued: true,
  workflowInventoryCompatible: true,
  registeredReleaseSelected: true,
  completionWorkerConfigured: true,
  executionAuthorityMode: ReviewMutationExecutionAuthorityMode.ManagedDispatch,
  managedWorkflowInventoryHash: "a".repeat(64),
  safetyDecisionEnabled: true,
  activationSafetyDecisionHash: "b".repeat(64),
};
const requiredCapabilities = [
  ReviewSafetyCapability.MutationEpochV2,
  ReviewSafetyCapability.RunAuthorizationV2,
  ReviewSafetyCapability.EvidenceWritesV2,
  ReviewSafetyCapability.EvidenceReuseV2,
  ReviewSafetyCapability.PublicationOperationsV2,
];
const proof = sealReviewMutationAuthorityProof(
  {
    proofVersion: ReviewMutationAuthorityProofVersion.V1,
    kind: ReviewMutationAuthorityProofKind.DirectV2Initialize,
    scmRepositoryIdentityId: "identity",
    laneKind: ReviewMutationLaneKind.HostedReviewRouterApp,
    authorityVersion: 0,
    factsVersion: "gitlab-protected-direct-activation-v1",
    observedAt: "2026-12-14T00:00:00.000Z",
    expiresAt: "2026-12-14T00:01:00.000Z",
    facts,
  },
  "c".repeat(64),
);
function fixture() {
  const inventory = {
    inspect: vi.fn().mockResolvedValue({
      inventoryHash: "a".repeat(64),
      workspaceId: "workspace",
      repositoryConnectionId: "repository",
      scmRepositoryIdentityId: "identity",
      userId: "user",
      assertCurrent: vi.fn(),
    }),
  };
  const release = { inspect: vi.fn().mockResolvedValue({}) };
  const authorities = {
    findReviewMutationAuthority: vi.fn().mockResolvedValue(null),
  };
  const directFacts = {
    inspectDirectV2InitializationFacts: vi.fn().mockResolvedValue({ facts }),
  };
  const mutation = {
    preflight: vi.fn().mockResolvedValue({
      status: ReviewMutationAuthorityPreflightStatus.Ready,
      proof,
    }),
    initializeDirectV2: vi.fn().mockResolvedValue({
      status: ReviewMutationAuthorityWriteStatus.Created,
    }),
  };
  const safetyQueries = {
    findApplicableReviewSafetyPolicies: vi.fn().mockResolvedValue(
      requiredCapabilities.map((capability) =>
        createReviewSafetyPolicy({
          policyId: `global:${capability}`,
          scope: { scope: ReviewSafetyPolicyScope.Global },
          capability,
          rolloutMode: ReviewSafetyRolloutMode.Enabled,
          updatedBy: "operator",
          updatedAt: new Date("2026-12-14T00:00:00.000Z"),
        }),
      ),
    ),
    findApplicableReviewSafetyEmergencyControls: vi.fn().mockResolvedValue([
      createReviewSafetyEmergencyControl({
        emergencyControlId: "global",
        scope: { scope: ReviewSafetyPolicyScope.Global },
        stopped: false,
        reason: "enabled",
        updatedBy: "operator",
        updatedAt: new Date("2026-12-14T00:00:00.000Z"),
      }),
    ]),
  };
  const safetyControls = {
    updateReviewSafetyPolicy: vi
      .fn()
      .mockResolvedValue({ status: ReviewSafetyControlWriteStatus.Created }),
  };
  const clock = { now: () => new Date("2026-12-14T00:00:00.000Z") };
  const digest = {
    digestUtf8: async (value: string) =>
      createHash("sha256").update(value).digest("hex"),
  };
  const activation = new GitLabDirectActivation({
    inventory,
    release,
    authorities,
    facts: directFacts,
    mutation,
    safetyQueries,
    safetyControls,
    clock,
    digest,
  } as never);
  return {
    activation,
    inventory,
    release,
    authorities,
    directFacts,
    mutation,
    safetyQueries,
    safetyControls,
  };
}
const target = {
  projectId: "123",

  sourceBaseUrl: "https://gitlab.com",
  scmRepositoryIdentityId: "identity",
};
describe("GitLab direct activation", () => {
  it("initializes the actual mutation authority after the real proof is recollected", async () => {
    const kit = createReviewRunControlTestKit();
    for (const capability of requiredCapabilities)
      await kit.control.safetyControls.updateReviewSafetyPolicy({
        expectedVersion: 0,
        scope: { scope: ReviewSafetyPolicyScope.Global },
        capability,
        rolloutMode: ReviewSafetyRolloutMode.Enabled,
        updatedBy: "operator",
      });
    await kit.control.safetyControls.setReviewSafetyEmergencyStop({
      expectedVersion: 0,
      scope: { scope: ReviewSafetyPolicyScope.Global },
      stopped: false,
      reason: "enabled",
      updatedBy: "operator",
    });
    const registered =
      await kit.control.repositoryIdentities.resolveOrRegisterScmRepositoryIdentity(
        {
          provider: ScmProvider.GitLab,
          sourceBaseUrl: "https://gitlab.com",
          externalRepositoryId: "123",
        },
      );
    const id = registered.identity.scmRepositoryIdentityId;
    await kit.control.repositoryIdentities.bindScmRepositoryIdentity({
      scmRepositoryIdentityId: id,
      expectedVersion: registered.identity.version,
      workspaceId: "workspace",
      repositoryConnectionId: "repository",
    });
    const inventory = {
      inspect: vi.fn().mockResolvedValue({
        inventoryHash: "a".repeat(64),
        workspaceId: "workspace",
        repositoryConnectionId: "repository",
        scmRepositoryIdentityId: id,
        userId: "user",
        assertCurrent: vi.fn(),
      }),
    };
    const release = {
      inspect: vi.fn().mockResolvedValue({ producerReleaseId: "release" }),
    };
    const actualFacts = new GitLabDirectActivationFacts({
      identities: kit.store,
      authorities: kit.store,
      prisma: {
        reviewRunAuthorization: { count: vi.fn().mockResolvedValue(0) },
      } as never,
      inventory,
      release: release as never,
      safety: kit.control.safetyResolver,
      completionWorkerConfigured: true,
      directInitializationEnabled: true,
    });
    const unavailable = async (): Promise<never> => {
      throw new Error("unsupported");
    };
    const mutation = new ManageReviewMutationAuthority({
      clock: kit.clock,
      queries: kit.store,
      commands: kit.store,
      proofs: new ReviewMutationAuthorityProofCollector({
        digest: kit.digest,
        facts: {
          inspectDirectV2InitializationFacts: (query) =>
            actualFacts.inspectDirectV2InitializationFacts(query),
          inspectAbortDrainFacts: unavailable,
          inspectActivationFacts: unavailable,
          inspectResumeFacts: unavailable,
        },
      }),
      initializationPolicy: {
        selectInitializationMode: async () =>
          ReviewMutationAuthorityInitializationMode.V1,
      },
    });
    const activation = new GitLabDirectActivation({
      inventory,
      release: release as never,
      authorities: kit.store,
      facts: actualFacts,
      mutation,
      safetyQueries: kit.store,
      safetyControls: kit.control.safetyControls,
      clock: kit.clock,
      digest: kit.digest,
    });
    await expect(
      activation.activate({
        projectId: "123",
        sourceBaseUrl: "https://gitlab.com",
        scmRepositoryIdentityId: id,
      }),
    ).resolves.toBe("created");
    const authority = await kit.store.findReviewMutationAuthority({
      scmRepositoryIdentityId: id,
      laneKind: ReviewMutationLaneKind.HostedReviewRouterApp,
    });
    expect(authority).toMatchObject({
      mode: ReviewMutationMode.V2Active,
      managedWorkflowInventoryHash: "a".repeat(64),
    });
    expect(inventory.inspect.mock.calls.length).toBeGreaterThanOrEqual(3);
  });
  it("enrolls missing safety capabilities and initializes only with a ready proof", async () => {
    const f = fixture();
    await expect(f.activation.activate(target)).resolves.toBe("created");
    expect(f.safetyControls.updateReviewSafetyPolicy).toHaveBeenCalledTimes(5);
    expect(f.mutation.initializeDirectV2).toHaveBeenCalledWith(
      expect.objectContaining({
        scmRepositoryIdentityId: "identity",
        proof: expect.objectContaining({ proofDigest: "c".repeat(64) }),
      }),
    );
  });
  it("does not enroll if freshness or the active image evidence changed", async () => {
    const f = fixture();
    f.directFacts.inspectDirectV2InitializationFacts.mockResolvedValue({
      facts: { ...facts, noLegacyCapabilityEverIssued: false },
    });
    await expect(f.activation.activate(target)).resolves.toBe("blocked");
    expect(f.safetyControls.updateReviewSafetyPolicy).not.toHaveBeenCalled();
    f.directFacts.inspectDirectV2InitializationFacts.mockResolvedValue({
      facts,
    });
    f.inventory.inspect.mockResolvedValue({ inventoryHash: "d".repeat(64) });
    await expect(f.activation.activate(target)).resolves.toBe("blocked");
  });
  it("does not override missing or stopped global safety controls", async () => {
    const f = fixture();
    f.safetyQueries.findApplicableReviewSafetyEmergencyControls.mockResolvedValue(
      [],
    );
    await expect(f.activation.activate(target)).resolves.toBe("blocked");
    expect(f.safetyControls.updateReviewSafetyPolicy).not.toHaveBeenCalled();
    expect(f.mutation.initializeDirectV2).not.toHaveBeenCalled();
  });
  it("does not replace an existing authority or proceed past a blocked proof", async () => {
    const f = fixture();
    f.authorities.findReviewMutationAuthority.mockResolvedValue({
      mode: "paused",
    });
    await expect(f.activation.activate(target)).resolves.toBe("existing");
    expect(f.safetyControls.updateReviewSafetyPolicy).not.toHaveBeenCalled();
    f.authorities.findReviewMutationAuthority.mockResolvedValue(null);
    f.mutation.preflight.mockResolvedValue({
      status: ReviewMutationAuthorityPreflightStatus.Blocked,
      proof: null,
    });
    await expect(f.activation.activate(target)).resolves.toBe("blocked");
    expect(f.mutation.initializeDirectV2).not.toHaveBeenCalled();
  });
});
