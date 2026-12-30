import { describe, expect, it, vi } from "vitest";
import { readGitLabProjectReviewStatus } from "./gitlab-project-review-status";

vi.mock("@reviewrouter/features-auth/gitlab-connection", () => ({
  gitLabWebhookConfigurationDigest: () => "digest",
}));
vi.mock("@reviewrouter/features-gitlab-integration", () => ({
  gitLabWebhookInstanceId: () => "instance",
  resolveGitLabRuntimeImages: () => null,
  supportedGitLabRuntimeImagesForSource: () => new Set(),
  gitLabReviewConfigurationState: () => undefined,
  isGitLabReviewConfigurationCompatible: () => false,
}));
vi.mock("./gitlab-review-setup-status", () => ({
  readGitLabReviewSetup: vi.fn(async () => ({ status: "active" })),
}));
vi.mock("./gitlab-review-evidence", () => ({
  readGitLabReviewEvidence: vi.fn(async () => new Map()),
}));
vi.mock("@reviewrouter/features-review-config", () => ({
  resolveEffectiveReviewConfigurations: vi.fn(async () => ({
    repositories: new Map(),
  })),
}));
vi.mock("@reviewrouter/features-review-config/composition", () => ({
  PrismaReviewPolicyHeadReader: class {},
}));
vi.mock("../../../workflow-provisioning/server", () => ({
  resolveWorkflowPublicApiUrl: () => "https://reviewrouter.example",
}));

describe("GitLab project review status identity", () => {
  const scope = {
    workspaceId: "workspace-1",
    projectId: "42",
    sourceBaseUrl: "https://gitlab.example",
    userId: "user-1",
    authorizationId: "grant-1",
  };
  it("returns only the uniquely scoped repository identifier", async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([
        {
          id: "repo-42",
          provider: "gitlab",
          sourceBaseUrl: scope.sourceBaseUrl,
          fullName: "team/project",
        },
      ]);
    const result = await readGitLabProjectReviewStatus(
      { repositoryConnection: { findMany } } as never,
      scope,
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          retiredAt: null,
          workspaceId: scope.workspaceId,
          provider: "gitlab",
          sourceBaseUrl: scope.sourceBaseUrl,
          externalRepositoryId: scope.projectId,
        },
      }),
    );
    expect(result).toMatchObject({ repositoryId: "repo-42" });
  });
  it("does not select an identifier from an ambiguous scoped result", async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: "a",
        provider: "gitlab",
        sourceBaseUrl: scope.sourceBaseUrl,
        fullName: "team/project",
      },
      {
        id: "b",
        provider: "gitlab",
        sourceBaseUrl: scope.sourceBaseUrl,
        fullName: "team/project",
      },
    ]);
    const result = await readGitLabProjectReviewStatus(
      { repositoryConnection: { findMany } } as never,
      scope,
    );
    expect(result).not.toHaveProperty("repositoryId");
  });
});
