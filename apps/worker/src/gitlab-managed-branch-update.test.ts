import { describe, expect, it, vi } from "vitest";

const provider = vi.hoisted(() => ({
  updateRuntimeImage: vi.fn(),
  prepareProtectedReviewSetup: vi.fn(),
}));
vi.mock("@reviewrouter/features-gitlab-integration", () => ({
  GitLabProtectedBranchPolicyGateway: class {
    inspect = async () => ({});
  },
  GitLabManagedReviewBranchGateway: class {
    static readonly rejected = "gitlab_managed_branch_rejected";
    updateRuntimeImage = provider.updateRuntimeImage;
  },
  GitLabInstallationGateway: class {
    prepareProtectedReviewSetup = provider.prepareProtectedReviewSetup;
  },
}));

import { GitLabManagedBranchUpdateSweep } from "./gitlab-managed-branch-update";

describe("managed branch image update", () => {
  it("passes the recorded runner tag to the commit and its attestation", async () => {
    const sourceBaseUrl = "https://gitlab.example.com";
    const scope = {
      projectId: "42",
      sourceBaseUrl,
      repositoryConnectionId: "repository",
      fullName: "team/project",
      userId: "user",
      authorizationId: "auth",
      authorizationRevision: 1,
      externalUserId: "7",
      managedBranchName: `reviewrouter/managed-${"a".repeat(32)}`,
      managedBranchCommitSha: "b".repeat(40),
      managedBranchState: "ready",
      managedBranchRunnerTag: "reviewrouter",
    };
    const commitSha = "c".repeat(40);
    provider.updateRuntimeImage.mockResolvedValue({ commitSha });
    provider.prepareProtectedReviewSetup.mockResolvedValue({
      changed: false,
      configSha: commitSha,
    });
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([
        { id: "repository", projectId: "42", sourceBaseUrl },
      ])
      .mockResolvedValue([{ changed: true }]);
    const sweep = new GitLabManagedBranchUpdateSweep({
      prisma: { $queryRaw: queryRaw },
      scopes: { read: async () => scope },
      leases: {
        acquireProject: async () => ({
          userId: "user",
          authorizationId: "auth",
          externalUserId: "7",
          revision: 1,
          accessToken: "token",
          accessTokenExpiresAt: new Date(3_600_000),
          assertCurrent: async () => {},
          instance: { fetch },
        }),
      },
      release: { inspect: async () => ({}) },
      instances: { baseUrls: async () => [sourceBaseUrl] },
      currentImage: "image",
      selfManagedImages: new Set(["image"]),
      projects: "all",
      now: () => new Date(0),
    } as never);
    await expect(sweep.run(1)).resolves.toMatchObject({ updated: 1 });
    expect(provider.updateRuntimeImage).toHaveBeenCalledWith(
      expect.objectContaining({ runnerTag: "reviewrouter" }),
    );
    expect(provider.prepareProtectedReviewSetup).toHaveBeenCalledWith(
      expect.objectContaining({
        managedBranch: expect.objectContaining({
          commitSha,
          runnerTag: "reviewrouter",
        }),
      }),
    );
  });
});
