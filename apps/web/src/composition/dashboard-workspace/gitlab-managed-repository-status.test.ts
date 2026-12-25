import { describe, expect, it, vi } from "vitest";
import { projectGitLabManagedRepositoryStatus } from "./gitlab-managed-repository-status";

type Repository = Parameters<
  typeof projectGitLabManagedRepositoryStatus
>[2][number];

describe("GitLab managed publisher status", () => {
  it("projects blocked receipts onto the project of the same instance only", async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        sourceBaseUrl: "https://gitlab.com",
        projectId: "1",
        phase: "suspended",
        managedBranchState: null,
        managedBranchRuntimeImage: null,
      },
      {
        sourceBaseUrl: "https://gitlab.com",
        projectId: "2",
        phase: "completed",
        managedBranchState: "ready",
        managedBranchRuntimeImage: "old",
      },
      {
        sourceBaseUrl: "https://gitlab.com",
        projectId: "3",
        phase: "completed",
        managedBranchState: "ready",
        managedBranchRuntimeImage: "retired",
      },
    ]);
    const prisma = {
      gitLabProjectProvisioning: { findMany },
    } as unknown as Parameters<typeof projectGitLabManagedRepositoryStatus>[0];
    const repo = (
      id: string,
      provider: "gitlab" | "github" = "gitlab",
      sourceBaseUrl = "https://gitlab.com",
    ) =>
      ({
        id,
        provider,
        sourceBaseUrl,
        externalRepositoryId: id,
        setupStatus: "configured",
      }) as Repository;
    const repositories = [
      repo("1"),
      repo("2"),
      repo("3"),
      repo("1", "github"),
      repo("1", "gitlab", "https://gitlab.example"),
    ];
    const result = await projectGitLabManagedRepositoryStatus(
      prisma,
      "workspace",
      repositories,
      new Set(["new", "old"]),
    );
    expect(findMany).toHaveBeenCalledWith({
      where: {
        workspaceId: "workspace",
        sourceBaseUrl: {
          in: ["https://gitlab.com", "https://gitlab.example"],
        },
        projectId: { in: ["1", "2", "3", "1"] },
      },
      select: {
        sourceBaseUrl: true,
        projectId: true,
        phase: true,
        managedBranchState: true,
        managedBranchRuntimeImage: true,
        userId: true,
      },
    });
    expect(result.map((item) => item.setupStatus)).toEqual([
      "needs_attention",
      "configured",
      "needs_attention",
      "configured",
      "configured",
    ]);
  });

  it("does not query managed receipts without visible GitLab.com projects", async () => {
    const findMany = vi.fn();
    const prisma = {
      gitLabProjectProvisioning: { findMany },
    } as unknown as Parameters<typeof projectGitLabManagedRepositoryStatus>[0];
    const result = await projectGitLabManagedRepositoryStatus(
      prisma,
      "workspace",
      [],
      null,
    );
    expect(result).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});
