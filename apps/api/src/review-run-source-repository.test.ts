import { describe, expect, it, vi } from "vitest";
import { createReviewRunSourceRepositoryResolver } from "./review-run-source-repository";

const authorization = {
  workspaceId: "workspace",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
};
const github = {
  githubInstallationId: "1",
  githubRepositoryId: "2",
  repositoryFullName: "owner/repo",
};
const gitlab = {
  projectId: "123",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
};

describe("run source repository gate", () => {
  it("keeps the GitHub binding authoritative without consulting GitLab", async () => {
    const readGitLab = vi.fn(async () => gitlab);
    const resolve = createReviewRunSourceRepositoryResolver({
      github: async () => github,
      gitlab: readGitLab,
    });
    await expect(resolve(authorization)).resolves.toEqual({
      provider: "github",
      target: github,
    });
    expect(readGitLab).not.toHaveBeenCalled();
  });

  it("accepts the trusted current GitLab binding", async () => {
    const resolve = createReviewRunSourceRepositoryResolver({
      github: async () => null,
      gitlab: async () => gitlab,
    });
    await expect(resolve(authorization)).resolves.toEqual({
      provider: "gitlab",
      target: gitlab,
    });
  });

  it("propagates a GitHub reader failure without consulting GitLab", async () => {
    const failure = new Error("database_unavailable");
    const readGitLab = vi.fn(async () => gitlab);
    const resolve = createReviewRunSourceRepositoryResolver({
      github: async () => {
        throw failure;
      },
      gitlab: readGitLab,
    });
    await expect(resolve(authorization)).rejects.toBe(failure);
    expect(readGitLab).not.toHaveBeenCalled();
  });

  it("denies without a binding or with a GitLab row for another repository", async () => {
    for (const row of [
      null,
      { ...gitlab, repositoryConnectionId: "other-repository" },
      { ...gitlab, scmRepositoryIdentityId: "other-identity" },
    ]) {
      const resolve = createReviewRunSourceRepositoryResolver({
        github: async () => null,
        gitlab: async () => row,
      });
      await expect(resolve(authorization)).resolves.toBeNull();
    }
  });
});
