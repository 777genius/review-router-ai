import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gitLabWebhookConfigurationDigest } from "@reviewrouter/features-auth/gitlab-connection";
import { gitLabWebhookInstanceId } from "@reviewrouter/features-gitlab-integration";
import { projectGitLabManagedRepositoryStatus } from "./gitlab-managed-repository-status";

type Repository = Parameters<
  typeof projectGitLabManagedRepositoryStatus
>[2][number];
beforeEach(() =>
  vi.stubEnv("REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY", "a".repeat(64)),
);
afterEach(() => vi.unstubAllEnvs());
const apiBaseUrl = "https://api.example";
const images = {
  current: "new",
  supported: new Set(["new", "old"]),
  selfManaged: new Set(["old"]),
};
const repo = (id: string, sourceBaseUrl = "https://gitlab.com") =>
  ({
    id,
    provider: "gitlab",
    sourceBaseUrl,
    externalRepositoryId: id,
    setupStatus: "configured",
  }) as Repository;
const ready = (repository: Repository) => ({
  repositoryId: repository.id,
  userId: "owner",
  authorizationId: "grant",
  phase: "completed",
  selected: true,
  archived: false,
  installationActive: true,
  authorizationActive: true,
  publisherReady: true,
  webhookReady: true,
  managedBranchReady: true,
  managedBranchRuntimeImage: "old",
  sentinel: true,
  paused: false,
  mode: "v2_active",
  webhookConfigDigest: gitLabWebhookConfigurationDigest({
    projectId: repository.externalRepositoryId,
    instanceId: gitLabWebhookInstanceId(repository.sourceBaseUrl),
    apiBaseUrl,
    workspaceId: "workspace",
    userId: "owner",
    authorizationId: "grant",
  }),
});
describe("GitLab managed publisher status", () => {
  it.each([
    [{ authorizationActive: false }, "gitlab_access_unavailable", /Reconnect/],
    [
      { installationActive: false },
      "gitlab_installation_inactive",
      /restore the GitLab installation/,
    ],
    [
      { managedBranchRuntimeImage: "retired" },
      "gitlab_runtime_unsupported",
      /supported image/,
    ],
  ] as const)(
    "identifies %s and clears the repair after recovery",
    async (override, reason, detail) => {
      const repository = repo("1");
      const $queryRaw = vi
        .fn()
        .mockResolvedValueOnce([
          { ...ready(repository), ...override, paused: true },
        ])
        .mockResolvedValueOnce([ready(repository)]);
      const project = () =>
        projectGitLabManagedRepositoryStatus(
          { $queryRaw },
          "workspace",
          [repository],
          images,
          "owner",
          apiBaseUrl,
        );
      const [blocked] = await project();
      expect(blocked?.gitLabReviewSetupStatus).toBe("needs_attention");
      expect(blocked?.gitLabReviewPresentation).toMatchObject({
        reason,
        action: "repair",
        detail: expect.stringMatching(detail),
      });
      const [restored] = await project();
      expect(restored?.gitLabReviewSetupStatus).toBe("active");
      expect(restored?.gitLabReviewPresentation?.setupIssue).toBeUndefined();
    },
  );
  it("keeps eligible old branches but refuses self-managed images without qualification", async () => {
    const repositories = [
      repo("1"),
      repo("2", "https://gitlab.example"),
      repo("3", "https://gitlab.example"),
    ];
    const $queryRaw = vi
      .fn()
      .mockResolvedValue([
        ready(repositories[0]!),
        ready(repositories[1]!),
        { ...ready(repositories[2]!), managedBranchRuntimeImage: "new" },
      ]);
    const result = await projectGitLabManagedRepositoryStatus(
      { $queryRaw },
      "workspace",
      repositories,
      images,
      "owner",
      apiBaseUrl,
    );
    expect(result.map((item) => item.gitLabReviewSetupStatus)).toEqual([
      "active",
      "active",
      "needs_attention",
    ]);
    expect(result.map((item) => item.setupStatus)).toEqual([
      "configured",
      "configured",
      "needs_attention",
    ]);
    expect(result[1]?.gitLabConnectedByViewer).toBe(true);
    expect(result[1]?.gitLabReviewPresentation?.reason).toBe(
      "configuration_status_unavailable",
    );
    expect($queryRaw).toHaveBeenCalledOnce();
  });
  it("distinguishes user pause, broken integration and read failure", async () => {
    const repository = repo("1");
    const $queryRaw = vi
      .fn()
      .mockResolvedValue([{ ...ready(repository), paused: true }]);
    const project = () =>
      projectGitLabManagedRepositoryStatus(
        { $queryRaw },
        "workspace",
        [repository],
        images,
        "owner",
        apiBaseUrl,
      );
    expect((await project())[0]?.gitLabReviewSetupStatus).toBe("paused");
    $queryRaw.mockResolvedValue([
      { ...ready(repository), paused: true, publisherReady: false },
    ]);
    expect((await project())[0]?.gitLabReviewSetupStatus).toBe(
      "needs_attention",
    );
    $queryRaw.mockRejectedValue(new Error("unavailable"));
    expect((await project())[0]?.gitLabReviewSetupStatus).toBe("unknown");
    expect((await project())[0]?.setupStatus).toBe("configured");
  });
  it("uses one batch for one or fifty authorized repositories and skips other SCMs", async () => {
    const $queryRaw = vi.fn().mockResolvedValue([]);
    for (const count of [1, 50]) {
      $queryRaw.mockClear();
      const repositories = Array.from({ length: count }, (_, index) =>
        repo(String(index + 1)),
      );
      expect(
        await projectGitLabManagedRepositoryStatus(
          { $queryRaw },
          "workspace",
          repositories,
          images,
        ),
      ).toEqual(repositories);
      expect($queryRaw).toHaveBeenCalledOnce();
      expect($queryRaw.mock.calls[0]?.[2]).toEqual(
        repositories.map((item) => item.id),
      );
    }
    $queryRaw.mockClear();
    expect(
      await projectGitLabManagedRepositoryStatus(
        { $queryRaw },
        "workspace",
        [],
        null,
      ),
    ).toEqual([]);
    expect($queryRaw).not.toHaveBeenCalled();
  });
});
