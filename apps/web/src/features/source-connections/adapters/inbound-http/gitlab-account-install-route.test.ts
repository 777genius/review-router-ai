import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  connection: vi.fn(),
  install: vi.fn(),
  deps: vi.fn(),
}));
vi.mock("../../../workspace-access/server", () => ({
  assertDashboardWorkspaceAdminMutationAllowed: mocks.admin,
}));
vi.mock("../../../workflow-provisioning/server", () => ({
  resolveReviewRouterPublicWebUrl: () => "https://rr.example",
  resolveWorkflowPublicApiUrl: () => "https://api.example",
}));
vi.mock("@reviewrouter/features-auth/gitlab-connection", () => ({
  withGitLabConnection: mocks.connection,
}));
vi.mock("@reviewrouter/features-gitlab-integration", () => ({
  GitLabInstallationGateway: class {},
  GitLabProjectServiceAccounts: class {},
}));
vi.mock("../../../../platform/database/prisma", () => ({
  getPrisma: () => ({}),
}));
vi.mock("../server/gitlab-account-connection", () => ({
  createGitLabAccountConnectionDependencies: mocks.deps,
}));
vi.mock("../server/gitlab-account-install", () => ({
  installGitLabAccountProject: mocks.install,
}));
vi.mock("../server/gitlab-installation-inventory", () => ({
  PrismaGitLabInstallationInventory: class {},
}));
vi.mock("../server/gitlab-project-publisher-journal", () => ({
  PrismaGitLabPublisherJournal: class {},
}));
import { handleGitLabAccountInstallPost } from "./gitlab-account-install-route";
const request = (body: object, origin = "https://rr.example") =>
  new NextRequest("https://rr.example/api/connections/gitlab/install", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockResolvedValue({ userId: "owner" });
  mocks.connection.mockImplementation(async (_deps, callback) =>
    callback({ userId: "owner", accessToken: "secret" }, async () => {}),
  );
  mocks.install.mockResolvedValue({
    installationId: "id",
    result: { mode: "ci_config_path" },
  });
});
describe("GitLab installation HTTP boundary", () => {
  it("requires same-origin intent with only a project and workspace", async () => {
    for (const invalid of [
      request({ workspaceId: "w", projectId: "42" }, "https://evil.example"),
      request({ workspaceId: "w", projectId: "42", token: "attacker" }),
    ]) {
      expect((await handleGitLabAccountInstallPost(invalid)).status).not.toBe(
        200,
      );
    }
    expect(mocks.admin).not.toHaveBeenCalled();
    expect(mocks.connection).not.toHaveBeenCalled();
  });
  it("rejects a connection belonging to a different user", async () => {
    mocks.admin.mockResolvedValue({ userId: "another" });
    const response = await handleGitLabAccountInstallPost(
      request({ workspaceId: "w", projectId: "42" }),
    );
    expect(response.status).toBe(401);
    expect(mocks.install).not.toHaveBeenCalled();
  });
  it("does not disclose unexpected provider failures", async () => {
    mocks.install.mockRejectedValue(new Error("PRIVATE_TOKEN"));
    const response = await handleGitLabAccountInstallPost(
      request({ workspaceId: "w", projectId: "42" }),
    );
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain(
      "PRIVATE_TOKEN",
    );
  });
});
