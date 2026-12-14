import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  ReviewMutationAuthorityPreflightStatus,
  ReviewMutationAuthorityProofKind,
  ReviewMutationAuthorityProofVersion,
  ReviewMutationAuthorityWriteStatus,
  ReviewMutationExecutionAuthorityMode,
  ReviewMutationLaneKind,
  ReviewSafetyControlWriteStatus,
  sealReviewMutationAuthorityProof,
} from "@reviewrouter/features-review-run-control";
import { GitLabDirectActivation } from "./gitlab-direct-activation";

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
    inspect: vi
      .fn()
      .mockResolvedValue({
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
    preflight: vi
      .fn()
      .mockResolvedValue({
        status: ReviewMutationAuthorityPreflightStatus.Ready,
        proof,
      }),
    initializeDirectV2: vi
      .fn()
      .mockResolvedValue({
        status: ReviewMutationAuthorityWriteStatus.Created,
      }),
  };
  const safetyQueries = {
    findApplicableReviewSafetyPolicies: vi.fn().mockResolvedValue([]),
    findApplicableReviewSafetyEmergencyControls: vi.fn().mockResolvedValue([]),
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
const target = { projectId: "123", scmRepositoryIdentityId: "identity" };
describe("GitLab direct activation", () => {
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
