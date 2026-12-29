import { describe, expect, it, vi } from "vitest";
import { createDashboardWorkspaceSummaryLoader } from "./dashboard-workspace-summaries";
import { selectDashboardWorkspace } from "../../../source-connections/public";

const baseAccess = {
  status: "ready" as const,
  workspaceIds: [] as string[],
  repositoryIds: new Set<string>(),
  directConfigRepositoryIds: new Set<string>(),
  checkedAt: null,
};
const mainWorkspace = {
  id: "ws_1",
  name: "Example",
  slug: "example",
  installations: [
    {
      accountLogin: "acme",
      accountType: "Organization",
      accountAvatarUrl: null,
      githubInstallationId: 100n,
      status: "active",
      repositorySelection: "selected",
    },
    {
      accountLogin: "other",
      accountType: "Organization",
      accountAvatarUrl: null,
      githubInstallationId: 200n,
      status: "active",
      repositorySelection: "selected",
    },
  ],
  gitLabInstallations: [
    {
      id: "gitlab_1",
      sourceBaseUrl: "https://gitlab.com",
      namespacePath: "private",
      sourceKind: "gitlab",
      status: "active",
      selectedProjects: 1,
      lastInstalledAt: null,
    },
  ],
  repositories: [{ owner: "acme" }],
  _count: { repositories: 1 },
};
function harness(workspaces: readonly unknown[] = [mainWorkspace]) {
  const findMany = vi.fn().mockResolvedValue(workspaces);
  const load = createDashboardWorkspaceSummaryLoader({
    getPrisma: (() => ({ workspace: { findMany } })) as unknown as Parameters<
      typeof createDashboardWorkspaceSummaryLoader
    >[0]["getPrisma"],
  });
  return { findMany, load };
}

describe("dashboard workspace read model visibility", () => {
  it("passes the stored namespace avatar through the authorized workspace projection", async () => {
    const h = harness([
      {
        ...mainWorkspace,
        gitLabNamespaceAvatarUrl: "https://gitlab.com/team.png",
      },
    ]);
    const result = await h.load(
      { kind: "all", reason: "local_admin_override" },
      baseAccess,
    );
    expect(h.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ gitLabNamespaceAvatarUrl: true }),
      }),
    );
    expect(result[0]?.workspace.gitLabNamespaceAvatarUrl).toBe(
      "https://gitlab.com/team.png",
    );
  });

  it("skips DB queries when no workspace or repository has been authorized", async () => {
    const h = harness();
    expect(
      await h.load({ kind: "none", reason: "signed_out" }, baseAccess),
    ).toEqual([]);
    expect(
      await h.load({ kind: "workspace_ids", workspaceIds: [] }, baseAccess),
    ).toEqual([]);
    expect(h.findMany).not.toHaveBeenCalled();
  });

  it("restricts repository-only actors to visible repository IDs and owners", async () => {
    const h = harness();
    const result = await h.load(
      { kind: "none", reason: "signed_out" },
      {
        ...baseAccess,
        workspaceIds: ["ws_1"],
        repositoryIds: new Set(["repo_1"]),
      },
    );
    expect(h.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ["ws_1"] } },
        select: expect.objectContaining({
          repositories: expect.objectContaining({
            where: {
              OR: [{ workspaceId: { in: [] } }, { id: { in: ["repo_1"] } }],
            },
          }),
          gitLabInstallations: expect.objectContaining({
            where: {
              OR: [
                { workspaceId: { in: [] } },
                { repositories: { some: { id: { in: ["repo_1"] } } } },
              ],
            },
          }),
        }),
      }),
    );
    expect(result).toHaveLength(1);
    expect(result[0]?.hasWorkspaceWideAccess).toBe(false);
    expect(
      result[0]?.workspace.installations.map((value) => value.accountLogin),
    ).toEqual(["acme"]);
    expect(result[0]?.workspace.installations[0]?.githubInstallationId).toBe(
      "100",
    );
  });

  it("exposes all workspace installations only for authorized workspace-wide access", async () => {
    const h = harness();
    const result = await h.load(
      { kind: "workspace_ids", workspaceIds: ["ws_1"] },
      baseAccess,
    );
    expect(result[0]?.hasWorkspaceWideAccess).toBe(true);
    expect(result[0]?.workspace.installations).toHaveLength(2);
    expect(result[0]?.workspace.gitLabInstallations).toHaveLength(1);
    expect(h.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ["ws_1"] } } }),
    );
  });

  it("uses a distinct unscoped query only for globally authorized workspace access", async () => {
    const h = harness();
    const result = await h.load(
      { kind: "all", reason: "local_admin_override" },
      baseAccess,
    );
    expect(result).toHaveLength(1);
    expect(h.findMany).toHaveBeenCalledWith(
      expect.not.objectContaining({ where: expect.anything() }),
    );
    expect(result[0]?.hasWorkspaceWideAccess).toBe(true);
  });

  it("sorts by active and usable repositories without mutating the database result", async () => {
    const secondary = {
      ...mainWorkspace,
      id: "ws_2",
      name: "Alpha",
      installations: [],
      gitLabInstallations: [],
      _count: { repositories: 2 },
    };
    const h = harness([mainWorkspace, secondary]);
    const result = await h.load(
      { kind: "all", reason: "local_admin_override" },
      baseAccess,
    );
    expect(result.map((entry) => entry.workspace.id)).toEqual(["ws_2", "ws_1"]);
  });

  it("retains the empty-access workspace fallback without inventing rights", async () => {
    const empty = {
      ...mainWorkspace,
      installations: [],
      gitLabInstallations: [],
      _count: { repositories: 0 },
    };
    const h = harness([empty]);
    const result = await h.load(
      { kind: "all", reason: "local_admin_override" },
      baseAccess,
    );
    expect(result.map((entry) => entry.workspace.id)).toEqual(["ws_1"]);
    expect(result[0]?.repositoryCount).toBe(0);
  });

  it("resolves an explicit workspace beyond the limit independently of the limited switcher", async () => {
    const all = Array.from({ length: 41 }, (_, index) => ({
      ...mainWorkspace,
      id: `ws_${index}`,
      slug: `workspace-${index}`,
    }));
    const scope = {
      kind: "workspace_ids" as const,
      workspaceIds: all.map((workspace) => workspace.id),
    };
    const h = harness();
    h.findMany
      .mockResolvedValueOnce(all.slice(0, 40))
      .mockResolvedValueOnce([all[40]]);
    const recent = await h.load(scope, baseAccess);
    const requested = await h.load(scope, baseAccess, {
      workspaceKey: "ws_40",
    });
    expect(recent).toHaveLength(40);
    expect(
      selectDashboardWorkspace([...recent, ...requested], "ws_40")?.workspace
        .id,
    ).toBe("ws_40");
    expect(h.findMany.mock.calls[1]?.[0]).toMatchObject({
      take: 2,
      where: {
        AND: [
          { id: { in: scope.workspaceIds } },
          { id: { equals: "ws_40", mode: "insensitive" } },
        ],
      },
    });
    expect(selectDashboardWorkspace(recent, "foreign-workspace")).toBeNull();
    expect(selectDashboardWorkspace(recent, "", "999999")).toBeNull();
    expect(selectDashboardWorkspace(recent, "")?.workspace.id).toBe("ws_0");
  });

  it("keeps an older installation link without unbounding the compact installation projection", async () => {
    const h = harness();
    const older = {
      ...mainWorkspace.installations[0]!,
      githubInstallationId: 50n,
      accountLogin: "legacy",
    };
    h.findMany
      .mockResolvedValueOnce([mainWorkspace])
      .mockResolvedValueOnce([
        { id: mainWorkspace.id, installations: [older] },
      ]);
    const result = await h.load(
      { kind: "workspace_ids", workspaceIds: ["ws_1"] },
      baseAccess,
      { installationId: "50" },
    );
    expect(selectDashboardWorkspace(result, "", "50")?.workspace.id).toBe(
      "ws_1",
    );
    expect(h.findMany.mock.calls[1]?.[0]).toMatchObject({
      take: 2,
      where: { id: { in: ["ws_1"] } },
      select: {
        installations: { take: 1, where: { githubInstallationId: 50n } },
      },
    });
  });

  it("rejects ambiguous legacy aliases while preferring exact workspace IDs", async () => {
    const h = harness([
      mainWorkspace,
      { ...mainWorkspace, id: "ws_2", slug: "another" },
    ]);
    const result = await h.load(
      { kind: "all", reason: "local_admin_override" },
      baseAccess,
    );
    expect(selectDashboardWorkspace(result, "acme")).toBeNull();
    expect(selectDashboardWorkspace(result, "example")).toBe(result[0]);
    expect(selectDashboardWorkspace(result, "ws_2")?.workspace.id).toBe("ws_2");
  });
});
