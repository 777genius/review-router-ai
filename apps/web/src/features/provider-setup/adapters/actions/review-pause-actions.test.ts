import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  repository: vi.fn(),
  find: vi.fn(),
  save: vi.fn(),
  mutable: vi.fn(),
  unchanged: vi.fn(),
}));
vi.mock("../../../../platform/database/prisma", () => ({
  getPrisma: () => ({ repositoryConnection: { findFirst: mocks.find } }),
}));
vi.mock("../../../repository/server", () => ({
  loadDashboardRepository: mocks.find,
  assertDashboardScmRepositoryConfigMutationAllowed: mocks.repository,
  assertRepositoryConfigMutable: mocks.mutable,
  assertDashboardRepositoryBindingUnchanged: vi.fn(),
  assertGatewayReviewActorUnchanged: mocks.unchanged,
}));
vi.mock("../../../workspace-access/server", () => ({
  assertDashboardMutationAllowed: mocks.workspace,
  assertDashboardRepositoryConfigMutationAllowed: mocks.repository,
  dashboardMutationAccessAuditMetadata: () => ({ source: "dashboard" }),
}));
vi.mock("@reviewrouter/features-review-config/composition", () => ({
  PrismaReviewSchedulingSettings: class {
    save = mocks.save;
  },
}));
import { saveReviewPauseClientAction } from "./review-pause-actions";
function form(repository = false) {
  const data = new FormData();
  data.set("workspaceId", "workspace-a");
  if (repository) data.set("repositoryId", "repository-a");
  data.set("reviewsPaused", "on");
  return data;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.workspace.mockResolvedValue({ actor: "github:owner" });
  mocks.repository.mockResolvedValue({ actor: "github:owner" });
  mocks.find.mockResolvedValue({
    id: "repository-a",
    workspaceId: "workspace-a",
    githubRepositoryId: 1n,
    installation: { id: "installation-a" },
  });
  mocks.save.mockResolvedValue(undefined);
});
describe("review pause server action", () => {
  it("requires workspace mutation authority before persisting", async () => {
    mocks.workspace.mockRejectedValue(new Error("workspace_access_denied"));
    const result = await saveReviewPauseClientAction(form());
    expect(result.params).toHaveProperty("error");
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("requires repository configuration authority before persisting", async () => {
    mocks.repository.mockRejectedValue(new Error("repository_access_denied"));
    const result = await saveReviewPauseClientAction(form(true));
    expect(result.params).toHaveProperty("error");
    expect(mocks.find).toHaveBeenCalledWith({
      prisma: expect.anything(),
      workspaceId: "workspace-a",
      repositoryId: "repository-a",
    });
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("does not accept a foreign repository outside the requested workspace", async () => {
    mocks.find.mockRejectedValue(new Error("repository_not_found"));
    const result = await saveReviewPauseClientAction(form(true));
    expect(result.params.error).toBe("repository_not_found");
    expect(mocks.repository).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it.each(["duplicate", "wrong-value", "file"])(
    "rejects %s pause inputs without writes",
    async (input) => {
      const data = form();
      if (input === "duplicate") data.append("reviewsPaused", "on");
      if (input === "wrong-value") data.set("reviewsPaused", "false");
      if (input === "file")
        data.set("reviewsPaused", new File(["on"], "pause"));
      const result = await saveReviewPauseClientAction(data);
      expect(result.params).toHaveProperty("error");
      expect(mocks.save).not.toHaveBeenCalled();
    },
  );
  it.each(["duplicate", "blank", "file"])(
    "rejects malformed %s repository IDs without falling back to a workspace write",
    async (input) => {
      const data = form(true);
      if (input === "duplicate") data.append("repositoryId", "repository-b");
      if (input === "blank") data.set("repositoryId", "  ");
      if (input === "file")
        data.set("repositoryId", new File(["repository-a"], "repository"));
      const result = await saveReviewPauseClientAction(data);
      expect(result.params.error).toBe("invalid_form");
      expect(mocks.workspace).not.toHaveBeenCalled();
      expect(mocks.save).not.toHaveBeenCalled();
    },
  );
  it.each([true, false])(
    "persists explicit workspace pause=%s with the authenticated actor",
    async (paused) => {
      const data = form();
      if (!paused) data.delete("reviewsPaused");
      expect((await saveReviewPauseClientAction(data)).params.notice).toBe(
        "review_pause_saved",
      );
      expect(mocks.save).toHaveBeenCalledWith({
        workspaceId: "workspace-a",
        paused,
        actor: "github:owner",
        auditMetadata: { source: "dashboard" },
      });
    },
  );
  it("pauses GitLab through the same config gate and returns its saved revision", async () => {
    const updatedAt = new Date("2026-12-26");
    mocks.find.mockResolvedValue({
      id: "repository-a",
      provider: "gitlab",
      updatedAt,
      gitlabInstallationId: "installation-a",
    });
    mocks.save.mockResolvedValue(4n);
    const data = form(true);
    data.set("expectedVersion", "3");
    expect((await saveReviewPauseClientAction(data)).params).toMatchObject({
      notice: "review_pause_saved",
      version: "4",
    });
    expect(mocks.repository).toHaveBeenCalledTimes(2);
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        repositoryId: "repository-a",
        expectedVersion: 3,
        expectedRepositoryUpdatedAt: updatedAt,
        paused: true,
      }),
    );
  });
  it("does not write after the live authority is revoked during the action", async () => {
    mocks.repository
      .mockResolvedValueOnce({ actor: "gitlab:owner" })
      .mockRejectedValueOnce(new Error("repository_mutation_forbidden"));
    expect((await saveReviewPauseClientAction(form(true))).params.error).toBe(
      "repository_mutation_forbidden",
    );
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("returns an optimistic conflict without claiming pause was saved", async () => {
    mocks.save.mockRejectedValue(new Error("dashboard_action_stale"));
    expect((await saveReviewPauseClientAction(form())).params).toHaveProperty(
      "error",
      "dashboard_action_stale",
    );
  });
});
