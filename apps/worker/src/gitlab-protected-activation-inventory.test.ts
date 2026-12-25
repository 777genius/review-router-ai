import { gitLabDotCom } from "@reviewrouter/shared/scm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GitLabProtectedActivationInventory } from "./gitlab-protected-activation-inventory";

const prepare = vi.hoisted(() => vi.fn());
vi.mock("@reviewrouter/features-gitlab-integration", () => ({
  GitLabInstallationGateway: class {
    prepareProtectedReviewSetup = prepare;
  },
}));

const scope = {
  projectId: "123",
  workspaceId: "workspace",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
  fullName: "group/project",
  archived: false,
  userId: "user",
  authorizationId: "grant",
  authorizationRevision: 4,
  externalUserId: "42",
  bindingVersion: 2,
};
const image = `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}`;
const previousImage = image.replace("a".repeat(64), "e".repeat(64));
const setup = {
  changed: false,
  protectedBranch: "main",
  configSha: "b".repeat(40),
  configRefUri: "gitlab.com/group/project//.gitlab-ci.yml@refs/heads/main",
};

function fixture() {
  const read = vi.fn().mockResolvedValue({ ...scope });
  const assertCurrent = vi.fn().mockResolvedValue(undefined);
  const acquireProject = vi.fn().mockResolvedValue({
    userId: scope.userId,
    authorizationId: scope.authorizationId,
    externalUserId: scope.externalUserId,
    revision: scope.authorizationRevision,
    accessToken: "server-only",
    instance: gitLabDotCom(),
    assertCurrent,
  });
  const queryRaw = vi.fn().mockResolvedValue([{ ready: true }]);
  const inventory = new GitLabProtectedActivationInventory(
    { $queryRaw: queryRaw },
    { read },
    { acquireProject },
    {
      current: image,
      supported: new Set([image, previousImage]),
      selfManaged: new Set<string>(),
    },
    () => "a".repeat(64),
  );
  return { inventory, read, acquireProject, assertCurrent, queryRaw };
}

describe("GitLab protected activation inventory", () => {
  beforeEach(() => prepare.mockReset().mockResolvedValue({ ...setup }));

  it("attests only a ready managed branch before activation", async () => {
    const f = fixture();
    const managedBranchName = `reviewrouter/managed-${"a".repeat(32)}`;
    const managedBranchCommitSha = "b".repeat(40);
    f.read.mockResolvedValue({
      ...scope,
      managedBranchName,
      managedBranchCommitSha,
      managedBranchState: "ready",
    });
    await f.inventory.inspect({
      projectId: "123",
      sourceBaseUrl: "https://gitlab.com",
      scmRepositoryIdentityId: "identity",
    });
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        managedBranch: {
          name: managedBranchName,
          commitSha: managedBranchCommitSha,
        },
      }),
    );
    f.read.mockResolvedValue({
      ...scope,
      managedBranchName,
      managedBranchCommitSha,
      managedBranchState: "protect_pending",
    });
    await expect(
      f.inventory.inspect({
        projectId: "123",
        sourceBaseUrl: "https://gitlab.com",
        scmRepositoryIdentityId: "identity",
      }),
    ).rejects.toThrow("gitlab_managed_branch_not_ready");
  });

  it("attests a managed branch on its own still-bound image", async () => {
    const f = fixture();
    const managed = {
      ...scope,
      managedBranchName: `reviewrouter/managed-${"a".repeat(32)}`,
      managedBranchCommitSha: "b".repeat(40),
      managedBranchState: "ready",
    };
    const target = {
      projectId: "123",

      sourceBaseUrl: "https://gitlab.com",
      scmRepositoryIdentityId: "identity",
    };
    f.read.mockResolvedValue({
      ...managed,
      managedBranchRuntimeImage: previousImage,
    });
    await expect(f.inventory.inspect(target)).resolves.toMatchObject({
      runtimeImage: previousImage,
    });
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({ runtimeImage: previousImage }),
    );
    f.read.mockResolvedValue({
      ...managed,
      managedBranchRuntimeImage: "retired",
    });
    await expect(f.inventory.inspect(target)).rejects.toThrow(
      "gitlab_managed_branch_update_required",
    );
  });

  it("rechecks webhook readiness before activation if setup changes", async () => {
    const { inventory, queryRaw } = fixture();
    const activation = await inventory.inspect({
      projectId: "123",
      sourceBaseUrl: "https://gitlab.com",
      scmRepositoryIdentityId: "identity",
    });
    queryRaw.mockResolvedValueOnce([{ ready: false }]);
    await expect(activation.assertCurrent()).rejects.toThrow(
      "gitlab_activation_publisher_unavailable",
    );
  });

  it("seals the scoped, live protected setup and changes its hash on a new config", async () => {
    const { inventory, acquireProject, assertCurrent } = fixture();
    const target = {
      projectId: "123",

      sourceBaseUrl: "https://gitlab.com",
      scmRepositoryIdentityId: "identity",
    };
    const first = await inventory.inspect(target);
    expect(first.inventoryHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(first).toMatchObject({
      workspaceId: "workspace",
      repositoryConnectionId: "repository",
      scmRepositoryIdentityId: "identity",
    });
    expect(acquireProject).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: "inventory", projectId: "123" }),
    );
    expect(prepare).toHaveBeenCalledWith({
      projectId: "123",
      fullName: "group/project",
      runtimeImage: image,
    });
    expect(assertCurrent).toHaveBeenCalled();
    prepare.mockResolvedValue({ ...setup, configSha: "c".repeat(40) });
    expect((await inventory.inspect(target)).inventoryHash).not.toBe(
      first.inventoryHash,
    );
  });

  it("rejects a mismatched identity or a setup that still needs merging", async () => {
    const { inventory } = fixture();
    await expect(
      inventory.inspect({
        projectId: "123",
        sourceBaseUrl: "https://gitlab.com",
        scmRepositoryIdentityId: "other",
      }),
    ).rejects.toThrow("gitlab_activation_scope_changed");
    prepare.mockResolvedValue({ ...setup, changed: true });
    await expect(
      inventory.inspect({
        projectId: "123",
        sourceBaseUrl: "https://gitlab.com",
        scmRepositoryIdentityId: "identity",
      }),
    ).rejects.toThrow("gitlab_activation_setup_not_merged");
  });

  it("rejects a changed binding or authorization after provider inspection", async () => {
    const { inventory, read } = fixture();
    read
      .mockResolvedValueOnce(scope)
      .mockResolvedValueOnce(scope)
      .mockResolvedValueOnce(scope)
      .mockResolvedValueOnce({ ...scope, bindingVersion: 3 });
    await expect(
      inventory.inspect({
        projectId: "123",
        sourceBaseUrl: "https://gitlab.com",
        scmRepositoryIdentityId: "identity",
      }),
    ).rejects.toThrow("gitlab_activation_scope_changed");
  });

  it("requires a current server-held project publisher", async () => {
    const { inventory, queryRaw } = fixture();
    queryRaw.mockResolvedValue([{ ready: false }]);
    await expect(
      inventory.inspect({
        projectId: "123",
        sourceBaseUrl: "https://gitlab.com",
        scmRepositoryIdentityId: "identity",
      }),
    ).rejects.toThrow("gitlab_activation_publisher_unavailable");
  });
});
