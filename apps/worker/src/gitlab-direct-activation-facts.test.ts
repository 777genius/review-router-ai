import { describe, expect, it, vi } from "vitest";
import {
  ReviewMutationLaneKind,
  ScmProvider,
} from "@reviewrouter/features-review-run-control";
import { GitLabDirectActivationFacts } from "./gitlab-direct-activation-facts";

const identity = {
  scmRepositoryIdentityId: "identity",
  provider: ScmProvider.GitLab,
  normalizedSourceBaseUrl: "https://gitlab.com",
  externalRepositoryId: "123",
  currentWorkspaceId: "workspace",
  currentRepositoryConnectionId: "repository",
  version: 3,
  createdAt: new Date(),
  boundAt: new Date(),
  unboundAt: null,
};
const query = {
  scmRepositoryIdentityId: "identity",
  laneKind: ReviewMutationLaneKind.HostedReviewRouterApp,
};
function fixture() {
  const identities = {
    findScmRepositoryIdentityById: vi.fn().mockResolvedValue(identity),
    findScmRepositoryIdentityByExternalIdentity: vi.fn(),
  };
  const authorities = {
    findReviewMutationAuthority: vi.fn().mockResolvedValue(null),
  };
  const prisma = {
    reviewRunAuthorization: { count: vi.fn().mockResolvedValue(0) },
  };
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
  const release = {
    inspect: vi.fn().mockResolvedValue({ producerReleaseId: "release" }),
  };
  const safety = {
    resolveReviewSafetyPolicy: vi.fn().mockResolvedValue({
      effectAllowed: true,
      safetyDecisionHash: "b".repeat(64),
    }),
  };
  const facts = new GitLabDirectActivationFacts({
    identities,
    authorities,
    prisma: prisma as never,
    inventory,
    release: release as never,
    safety,
    completionWorkerConfigured: true,
    directInitializationEnabled: true,
  });
  return { facts, identities, authorities, prisma, inventory, release, safety };
}
describe("GitLab direct activation proof facts", () => {
  it("requires protected inventory, registered release, live binding, and safety", async () => {
    const f = fixture();
    const result = await f.facts.inspectDirectV2InitializationFacts(query);
    expect(result.facts).toMatchObject({
      freshV2OnlyProvisioningProven: true,
      noLegacyCapabilityEverIssued: true,
      workflowInventoryCompatible: true,
      registeredReleaseSelected: true,
      completionWorkerConfigured: true,
      safetyDecisionEnabled: true,
      managedWorkflowInventoryHash: "a".repeat(64),
    });
    expect(f.inventory.inspect).toHaveBeenCalledWith({
      projectId: "123",
      sourceBaseUrl: "https://gitlab.com",
      scmRepositoryIdentityId: "identity",
    });
    f.release.inspect.mockRejectedValue(new Error("untrusted"));
    await expect(
      f.facts.inspectDirectV2InitializationFacts(query),
    ).rejects.toThrow("untrusted");
  });
  it("denies fresh activation if an authority or run was already issued", async () => {
    const f = fixture();
    f.authorities.findReviewMutationAuthority.mockResolvedValue({
      mode: "v1_open",
    });
    expect(
      (await f.facts.inspectDirectV2InitializationFacts(query)).facts
        .freshV2OnlyProvisioningProven,
    ).toBe(false);
    f.authorities.findReviewMutationAuthority.mockResolvedValue(null);
    f.prisma.reviewRunAuthorization.count.mockResolvedValue(1);
    expect(
      (await f.facts.inspectDirectV2InitializationFacts(query)).facts
        .noLegacyCapabilityEverIssued,
    ).toBe(false);
  });
  it("rejects a binding changed during collection", async () => {
    const f = fixture();
    f.identities.findScmRepositoryIdentityById
      .mockResolvedValueOnce(identity)
      .mockResolvedValueOnce({ ...identity, version: 4 });
    await expect(
      f.facts.inspectDirectV2InitializationFacts(query),
    ).rejects.toThrow("gitlab_activation_identity_changed");
  });
});
