import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { PrismaRepositoryConnectionRepository } from "../infrastructure/prisma/prisma-repository-connection-repository";

function repository(provider: "github" | "gitlab", sourceBaseUrl: string) {
  return {
    id: `${provider}:${sourceBaseUrl}`,
    workspaceId: "workspace",
    provider,
    installationId: provider === "github" ? "github-installation" : null,
    gitlabInstallationId: provider === "gitlab" ? "gitlab-installation" : null,
    externalRepositoryId: "42",
    githubRepositoryId: provider === "github" ? 42n : null,
    sourceBaseUrl,
    owner: "team",
    name: "project",
    fullName: "team/project",
    defaultBranch: "main",
    visibility: "private",
    archived: false,
    stargazersCount: 0,
    selected: true,
    setupStatus: "configured",
    lastSyncedAt: null,
    reviewSchedulingPause: { paused: true, revision: 3n },
  };
}

describe("workspace repository read summary", () => {
  it("does not fabricate GitHub IDs for GitLab or collapse equal IDs across instances", async () => {
    const rows = [
      repository("github", "https://github.com"),
      repository("gitlab", "https://gitlab.com"),
      repository("gitlab", "https://gitlab.example.com"),
    ];
    const findMany = vi.fn().mockResolvedValue(rows);
    const adapter = new PrismaRepositoryConnectionRepository({
      repositoryConnection: { findMany },
    } as unknown as PrismaClient);
    const summaries = await adapter.listWorkspaceRepositories("workspace");
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: "workspace" } }),
    );
    expect(summaries[0]).toMatchObject({
      provider: "github",
      githubRepositoryId: "42",
      reviewsPaused: true,
      reviewPauseRevision: "3",
    });
    expect(
      summaries
        .slice(1)
        .map((item) => [item.sourceBaseUrl, item.externalRepositoryId]),
    ).toEqual([
      ["https://gitlab.com", "42"],
      ["https://gitlab.example.com", "42"],
    ]);
    for (const summary of summaries.slice(1))
      expect(summary).not.toHaveProperty("githubRepositoryId");
  });

  it("rejects a malformed GitHub record instead of substituting an external ID", async () => {
    const row = {
      ...repository("github", "https://github.com"),
      githubRepositoryId: null,
    };
    const adapter = new PrismaRepositoryConnectionRepository({
      repositoryConnection: { findMany: vi.fn().mockResolvedValue([row]) },
    } as unknown as PrismaClient);
    await expect(
      adapter.listWorkspaceRepositories("workspace"),
    ).rejects.toThrow("github_repository_identity_missing");
  });
});
