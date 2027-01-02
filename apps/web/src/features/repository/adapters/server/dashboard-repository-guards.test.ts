import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@reviewrouter/platform-db";
import {
  assertRepositoryConfigMutable,
  assertDashboardRepositoryBindingUnchanged,
  loadDashboardGitHubRepository,
  loadDashboardRepository,
} from "./dashboard-repository-guards";

function githubRepository() {
  return {
    id: "repo",
    workspaceId: "workspace",
    provider: "github",
    sourceBaseUrl: "https://github.com",
    externalRepositoryId: "42",
    githubRepositoryId: 42n,
    installationId: "github-installation",
    installation: {
      id: "github-installation",
      workspaceId: "workspace",
      status: "active",
      githubInstallationId: 12n,
    },
    gitlabInstallationId: null,
    gitlabInstallation: null,
    scmRepositoryIdentityId: null,
    updatedAt: new Date("2026-12-26T00:00:00Z"),
    owner: "team",
    name: "project",
    fullName: "team/project",
    defaultBranch: "main",
    selected: true,
    archived: false,
    visibility: "private",
  };
}

function gitlabRepository(sourceBaseUrl = "https://gitlab.com") {
  return {
    ...githubRepository(),
    provider: "gitlab",
    sourceBaseUrl,
    githubRepositoryId: null,
    installationId: null,
    installation: null,
    gitlabInstallationId: "gitlab-installation",
    gitlabInstallation: {
      id: "gitlab-installation",
      workspaceId: "workspace",
      status: "active",
      sourceBaseUrl,
      namespacePath: "team/project",
    },
  };
}

function fixture(repository: unknown, identity: unknown = null) {
  const prisma = {
    repositoryConnection: { findUnique: vi.fn().mockResolvedValue(repository) },
    scmRepositoryIdentity: { findUnique: vi.fn().mockResolvedValue(identity) },
  };
  return {
    prisma,
    input: {
      prisma: prisma as unknown as PrismaClient,
      workspaceId: "workspace",
      repositoryId: "repo",
    },
  };
}

describe("dashboard repository SCM binding", () => {
  it("scopes the detail query to the current workspace and active binding", async () => {
    const { input, prisma } = fixture(null);
    await expect(loadDashboardRepository(input)).rejects.toThrow(
      "repository_not_found",
    );
    expect(
      prisma.repositoryConnection.findUnique,
    ).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        where: { id: "repo", workspaceId: "workspace", retiredAt: null },
      }),
    );
    expect(prisma.scmRepositoryIdentity.findUnique).not.toHaveBeenCalled();
  });

  it("retains the explicit GitHub workflow and secrets boundary", async () => {
    const { input } = fixture(githubRepository());
    expect(await loadDashboardGitHubRepository(input)).toMatchObject({
      provider: "github",
      githubRepositoryId: 42n,
    });
    const gitlab = fixture(gitlabRepository());
    await expect(loadDashboardGitHubRepository(gitlab.input)).rejects.toThrow(
      "repository_not_found",
    );
  });

  it.each(["https://gitlab.com", "https://gitlab.example.com"])(
    "keeps identical project IDs scoped to %s",
    async (sourceBaseUrl) => {
      const { input } = fixture(gitlabRepository(sourceBaseUrl));
      expect(await loadDashboardRepository(input)).toMatchObject({
        provider: "gitlab",
        sourceBaseUrl,
        externalRepositoryId: "42",
        installation: { status: "active" },
      });
    },
  );

  it("accepts a renamed project only after its installation binding follows the path", async () => {
    const repository = gitlabRepository();
    repository.fullName = "new-team/renamed";
    repository.owner = "new-team";
    repository.name = "renamed";
    const { input } = fixture(repository);
    await expect(loadDashboardRepository(input)).rejects.toThrow(
      "repository_not_found",
    );
    repository.gitlabInstallation.namespacePath = repository.fullName;
    expect(await loadDashboardRepository(input)).toMatchObject({
      fullName: "new-team/renamed",
      externalRepositoryId: "42",
    });
  });

  it.each([
    "workspace",
    "installation-workspace",
    "installation-id",
    "instance",
  ])("rejects changed %s binding", async (change) => {
    const repository = gitlabRepository();
    if (change === "workspace") repository.workspaceId = "foreign";
    if (change === "installation-workspace")
      repository.gitlabInstallation.workspaceId = "foreign";
    if (change === "installation-id")
      repository.gitlabInstallationId = "replacement";
    if (change === "instance")
      repository.gitlabInstallation.sourceBaseUrl = "https://other.example.com";
    await expect(
      loadDashboardRepository(fixture(repository).input),
    ).rejects.toThrow("repository_not_found");
  });

  it("fences stale SCM identity after a workspace transfer or rebind", async () => {
    const repository = {
      ...gitlabRepository(),
      scmRepositoryIdentityId: "identity",
    };
    const identity = {
      scmRepositoryIdentityId: "identity",
      provider: "gitlab",
      normalizedSourceBaseUrl: repository.sourceBaseUrl,
      externalRepositoryId: "42",
      currentWorkspaceId: "workspace",
      currentRepositoryConnectionId: "repo",
      unboundAt: null,
      version: 3,
    };
    const { input } = fixture(repository, identity);
    expect(await loadDashboardRepository(input)).toMatchObject({
      scmRepositoryIdentityVersion: 3,
    });
    identity.currentRepositoryConnectionId = "replacement-repository";
    await expect(loadDashboardRepository(input)).rejects.toThrow(
      "repository_not_found",
    );
    identity.currentRepositoryConnectionId = "repo";
    identity.currentWorkspaceId = "foreign";
    await expect(loadDashboardRepository(input)).rejects.toThrow(
      "repository_not_found",
    );
  });

  it("requires a fresh authorization after a binding revision changes", async () => {
    const { input } = fixture(gitlabRepository());
    const original = await loadDashboardRepository(input);
    if (original.provider !== "gitlab")
      throw new Error("fixture_provider_mismatch");
    expect(() =>
      assertDashboardRepositoryBindingUnchanged(original, { ...original }),
    ).not.toThrow();
    for (const change of [
      { sourceBaseUrl: "https://other.example.com" },
      { externalRepositoryId: "43" },
      { workspaceId: "foreign" },
      { scmRepositoryIdentityVersion: 4 },
      { updatedAt: new Date("2026-12-26T00:00:01Z") },
      { installation: { ...original.installation, id: "replacement" } },
    ]) {
      expect(() =>
        assertDashboardRepositoryBindingUnchanged(original, {
          ...original,
          ...change,
        }),
      ).toThrow("repository_binding_changed");
    }
  });

  it.each([
    {
      selected: false,
      archived: false,
      status: "active",
      error: "repository_not_selected",
    },
    {
      selected: true,
      archived: true,
      status: "active",
      error: "repository_archived",
    },
    {
      selected: true,
      archived: false,
      status: "suspended",
      error: "installation_not_active",
    },
  ])(
    "rejects mutations when $error",
    ({ selected, archived, status, error }) => {
      expect(() =>
        assertRepositoryConfigMutable({
          selected,
          archived,
          installation: { status },
        }),
      ).toThrow(error);
    },
  );
});
