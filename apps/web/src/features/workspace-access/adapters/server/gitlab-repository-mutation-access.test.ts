import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  dashboardErrorText,
  safeDashboardErrorCode,
} from "../../../dashboard-mutations/public";
const mocks = vi.hoisted(() => ({
  actorCurrent: vi.fn(),
  leaseCurrent: vi.fn(),
  permission: vi.fn(),
  context: vi.fn(),
  load: vi.fn(),
  mutable: vi.fn(),
  lease: {
    userId: "user-1",
    scope: "read_api",
    accessToken: "test",
    externalUserId: "7",
    authorizationId: "grant-1",
    revision: 1,
  },
}));
vi.mock("@reviewrouter/features-auth/gitlab-connection", () => ({
  withGitLabConnection: async (
    _: unknown,
    work: (
      lease: typeof mocks.lease,
      assertCurrent: typeof mocks.leaseCurrent,
    ) => Promise<unknown>,
  ) => work(mocks.lease, mocks.leaseCurrent),
}));
vi.mock("@reviewrouter/features-gitlab-integration", () => ({
  readGitLabProjectMutationPermission: mocks.permission,
}));
vi.mock("../../../auth/server", () => ({
  assertDashboardActorCurrent: mocks.actorCurrent,
  repositoryPermissionAllowsCapability: (
    proof: { permission: string },
    capability: string,
  ) => capability === "repo_manager" || proof.permission === "maintain",
}));
vi.mock("../../../source-connections/server", () => ({
  createGitLabMutationContext: mocks.context,
}));
vi.mock("../../../repository/server", () => ({
  loadDashboardRepository: mocks.load,
  assertRepositoryConfigMutable: mocks.mutable,
}));
vi.mock("../../../../platform/database/prisma", () => ({
  getPrisma: () => ({}),
}));
import { assertGitLabRepositoryMutationAccess } from "./gitlab-repository-mutation-access";
import type { DashboardRepository } from "../../../repository/server";
import type { DashboardMutationActor } from "../../../auth/server";
const repository = {
  id: "repo-1",
  workspaceId: "workspace-1",
  provider: "gitlab",
  sourceBaseUrl: "https://gitlab.example.com",
  externalRepositoryId: "42",
  fullName: "team/project",
  gitlabInstallationId: "install-1",
  scmRepositoryIdentityId: "identity-1",
  scmRepositoryIdentityVersion: 1,
  updatedAt: new Date("2026-12-26"),
} as Extract<DashboardRepository, { provider: "gitlab" }>;
const actor = { userId: "user-1" } as DashboardMutationActor;
const dependencies = { createContext: mocks.context, reload: mocks.load };
const input = {
  workspaceId: "workspace-1",
  actor,
  repository,
  capability: "direct_config" as const,
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.context.mockResolvedValue({ connection: {}, instance: {} });
  mocks.permission.mockResolvedValue("maintain");
  mocks.load.mockResolvedValue(repository);
});
describe("GitLab dashboard mutation authority", () => {
  it("uses the current user's grant on the repository instance and rechecks the binding", async () => {
    await expect(
      assertGitLabRepositoryMutationAccess(input, dependencies),
    ).resolves.toEqual({
      source: "repo_manager",
      scmProvider: "gitlab",
      gitlabGrant: { id: "grant-1", revision: 1 },
      capability: "direct_config",
      permission: "maintain",
      roleName: null,
    });
    expect(mocks.context).toHaveBeenCalledWith(repository.sourceBaseUrl);
    expect(mocks.permission).toHaveBeenCalledWith(
      expect.objectContaining({
        externalUserId: "7",
        projectId: "42",
        fullName: "team/project",
      }),
    );
    expect(mocks.actorCurrent).toHaveBeenCalledTimes(2);
    expect(mocks.leaseCurrent).toHaveBeenCalledTimes(2);
  });
  it("keeps Developer repo management separate from direct config", async () => {
    mocks.permission.mockResolvedValue("write");
    await expect(
      assertGitLabRepositoryMutationAccess(input, dependencies),
    ).rejects.toThrow("repository_config_mutation_forbidden");
    await expect(
      assertGitLabRepositoryMutationAccess(
        { ...input, capability: "repo_manager" },
        dependencies,
      ),
    ).resolves.toHaveProperty("permission", "write");
  });
  it.each([
    { externalRepositoryId: "43" },
    { sourceBaseUrl: "https://other.example.com" },
    { gitlabInstallationId: "install-2" },
    { scmRepositoryIdentityVersion: 2 },
    { updatedAt: new Date("2026-12-27") },
    { provider: "github" },
  ])("rejects changed binding %j", async (change) => {
    mocks.load.mockResolvedValue({ ...repository, ...change });
    await expect(
      assertGitLabRepositoryMutationAccess(input, dependencies),
    ).rejects.toThrow("dashboard_action_stale");
  });
  it("denies a foreign workspace before requesting a token", async () => {
    await expect(
      assertGitLabRepositoryMutationAccess(
        { ...input, workspaceId: "foreign" },
        dependencies,
      ),
    ).rejects.toThrow("repository_not_found");
    expect(mocks.context).not.toHaveBeenCalled();
  });
  it.each([
    "gitlab_api_error_403",
    "gitlab_api_error_404",
    "repository_mutation_forbidden",
  ])(
    "refuses lost project access (%s) without falling back to a GitHub error",
    async (code) => {
      mocks.permission.mockRejectedValue(new Error(code));
      await expect(
        assertGitLabRepositoryMutationAccess(input, dependencies),
      ).rejects.toMatchObject({
        name: "DashboardMutationRefusedError",
        message: "repository_config_mutation_forbidden",
      });
      expect(mocks.load).not.toHaveBeenCalled();
    },
  );
  it.each(["gitlab_api_error_503", "gitlab_api_error_429", "fetch failed"])(
    "reports unverified access (%s) separately from a denial",
    async (code) => {
      mocks.permission.mockRejectedValue(new Error(code));
      const result = await assertGitLabRepositoryMutationAccess(
        input,
        dependencies,
      ).catch(safeDashboardErrorCode);
      expect(result).toBe("gitlab_project_permission_unavailable");
      expect(dashboardErrorText(String(result))).toMatch(
        /verify your GitLab project access/,
      );
      expect(mocks.load).not.toHaveBeenCalled();
    },
  );
  it("preserves a GitLab 401 for connection lease invalidation", async () => {
    mocks.permission.mockRejectedValue(new Error("gitlab_api_error_401"));
    await expect(
      assertGitLabRepositoryMutationAccess(input, dependencies),
    ).rejects.toThrow("gitlab_api_error_401");
    expect(mocks.load).not.toHaveBeenCalled();
  });
  it("denies a revoked grant after network IO", async () => {
    mocks.leaseCurrent.mockRejectedValueOnce(
      new Error("gitlab_connection_changed"),
    );
    await expect(
      assertGitLabRepositoryMutationAccess(input, dependencies),
    ).rejects.toThrow("gitlab_connection_changed");
    expect(mocks.load).not.toHaveBeenCalled();
  });
});
