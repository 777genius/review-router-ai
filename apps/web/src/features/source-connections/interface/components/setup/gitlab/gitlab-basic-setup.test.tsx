import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GitLabBasicSetup } from "./gitlab-basic-setup";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  canAdmin: vi.fn(),
}));

vi.mock("../../../../../workspace-access/server", () => ({
  canDashboardActorAdminWorkspace: mocks.canAdmin,
  getDashboardMutationStatus: async () => ({ enabled: true }),
  getDashboardSignedInActor: async () => ({ userId: "u" }),
  getDashboardWorkspaceScope: async () => ({
    kind: "workspace_ids",
    workspaceIds: ["a", "b"],
  }),
}));
vi.mock("../../../../../../platform/database/prisma", () => ({
  getPrisma: () => ({ workspace: { findMany: mocks.findMany } }),
}));
vi.mock("./gitlab-connect-wizard", () => ({
  GitLabConnectWizard: ({ workspaceId }: { workspaceId: string }) => (
    <p>wizard:{workspaceId}</p>
  ),
}));

const render = async (workspaceId: string) =>
  renderToStaticMarkup(
    await GitLabBasicSetup({
      baseUrl: "https://gitlab.example.com",
      workspaceId,
    }),
  );

describe("GitLab Basic setup workspace", () => {
  beforeEach(() => {
    mocks.findMany.mockResolvedValue([
      { id: "a", name: "A", slug: "a" },
      { id: "b", name: "B", slug: "b" },
    ]);
    mocks.canAdmin.mockResolvedValue(true);
  });

  it("asks instead of picking between several workspaces", async () => {
    const html = await render("");
    expect(html).not.toContain("wizard:");
    expect(html).toContain("workspaceId=a");
    expect(html).toContain("workspaceId=b");
  });

  it("uses the only workspace the user manages", async () => {
    mocks.canAdmin.mockImplementation(
      async ({ workspaceId }) => workspaceId === "b",
    );
    expect(await render("")).toContain("wizard:b");
  });

  it("does not replace a requested workspace with another one", async () => {
    mocks.canAdmin.mockImplementation(
      async ({ workspaceId }) => workspaceId === "b",
    );
    expect(await render("a")).not.toContain("wizard:");
  });
});
