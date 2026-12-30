import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  connection: vi.fn(),
  install: vi.fn(),
  check: vi.fn(),
  deps: vi.fn(),
  selected: vi.fn(),
  status: vi.fn(),
  workspace: vi.fn(),
  target: vi.fn(),
  receipt: vi.fn(),
}));
vi.mock("../../../workspace-access/server", () => ({
  assertDashboardSignedInMutationActor: mocks.admin,
}));
vi.mock("../../../workflow-provisioning/server", () => ({
  resolveReviewRouterPublicWebUrl: () => "https://rr.example",
  resolveWorkflowPublicApiUrl: () => "https://api.example",
}));
vi.mock("@reviewrouter/features-auth/gitlab-connection", () => ({
  withGitLabConnection: mocks.connection,
  gitLabWebhookConfigurationDigest: () => "synthetic-digest",
}));
vi.mock(
  "@reviewrouter/features-gitlab-integration",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@reviewrouter/features-gitlab-integration")
    >()),
    defaultReviewRouterRemoteCiConfig:
      "https://raw.githubusercontent.com/777genius/review-router-ai/main/deploy/gitlab/reviewrouter.yml",
    GitLabInstallationGateway: class {
      resolveSelectedAccountProject = mocks.selected;
    },
    GitLabManagedReviewBranchGateway: class {},
    GitLabProjectServiceAccounts: class {},
    GitLabProjectReviewWebhook: class {},
    gitLabWebhookInstanceId: () => undefined,
    gitLabInstanceId: () => "",
    createUserGitLabFetch: () => fetch,
    parseGitLabRuntimeReleaseBindings: (raw: string) =>
      new Map(
        (JSON.parse(raw) as Array<{ image: string }>).map((row) => [
          row.image,
          row,
        ]),
      ),
    resolveGitLabRuntimeImages: (input: {
      current: string;
      rawBindings?: string;
    }) => ({
      current: input.current,
      supported: new Set([
        input.current,
        ...(
          JSON.parse(input.rawBindings || "[]") as Array<{ image: string }>
        ).map((row) => row.image),
      ]),
      selfManaged: new Set(),
    }),
  }),
);
vi.mock("../../../../platform/database/prisma", () => ({
  getPrisma: () => ({
    gitLabProjectProvisioning: { findUnique: mocks.receipt },
  }),
}));
vi.mock("../server/gitlab-instance-connection", () => ({
  createGitLabInstanceConnectionDependencies: vi.fn(),
}));
vi.mock("../server/gitlab-instance-registry", () => ({
  gitLabInstancesConfiguration: () => null,
}));
vi.mock("../server/gitlab-account-connection", () => ({
  createGitLabAccountConnectionDependencies: mocks.deps,
}));
vi.mock("../server/gitlab-namespace-workspace", () => ({
  ensureGitLabNamespaceWorkspace: mocks.workspace,
  readGitLabConnectionTarget: mocks.target,
}));
vi.mock("../server/gitlab-project-access", () => ({
  checkGitLabAccountProjectAccess: mocks.check,
}));
vi.mock("../server/gitlab-project-review-status", () => ({
  readGitLabProjectReviewStatus: mocks.status,
}));
vi.mock("../server/gitlab-protected-account-install", () => ({
  installProtectedGitLabAccountProject: mocks.install,
}));
vi.mock("../server/gitlab-protected-publisher-credential", () => ({
  PrismaGitLabProtectedPublisherCredentialWriter: class {
    assertConfigured() {}
  },
}));
vi.mock("../server/gitlab-installation-inventory", () => ({
  PrismaGitLabInstallationInventory: class {},
}));
vi.mock("../server/gitlab-project-publisher-journal", () => ({
  PrismaGitLabPublisherJournal: class {},
}));
import {
  handleGitLabAccountInstallPost,
  handleGitLabAccountSelectedProjectGet,
} from "./gitlab-account-install-route";
const request = (body: object, origin = "https://rr.example") =>
  new NextRequest("https://rr.example/api/connections/gitlab/install", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_PATH", "");
  vi.stubEnv("REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_CONFIG_PATH", "");
  vi.stubEnv("REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_REF", "");
  vi.stubEnv("REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON", "");
  vi.stubEnv(
    "REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE",
    `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}`,
  );
  mocks.admin.mockResolvedValue({ userId: "owner" });
  mocks.selected.mockResolvedValue({
    projectId: "42",
    fullName: "team/project",
    privateField: "PRIVATE_PROVIDER_DETAIL",
  });
  mocks.connection.mockImplementation(async (_deps, callback) =>
    callback(
      {
        userId: "owner",
        accessToken: "secret",
        scope: "api",
        externalUserId: "7",
        authorizationId: "grant",
      },
      async () => {},
    ),
  );
  mocks.install.mockResolvedValue({
    installationId: "id",
    result: { mode: "ci_config_path" },
  });
  mocks.check.mockResolvedValue({ projectId: "42", fullName: "team/project" });
  mocks.status.mockResolvedValue({
    mode: "review_status",
    status: "active",
    presentation: { status: "ready" },
  });
  mocks.workspace.mockResolvedValue({ workspaceId: "w" });
  mocks.target.mockResolvedValue({ workspaceName: "team" });
  mocks.receipt.mockResolvedValue({ workspaceId: "w", userId: "owner" });
});
afterEach(() => vi.unstubAllEnvs());
describe("self-managed runtime image", () => {
  it("refuses an image whose binding does not support the instance", async () => {
    const { trustedGitLabRuntimeImages } =
      await import("./gitlab-account-install-route");
    const images = {
      current: "old",
      supported: new Set(["old", "new"]),
      selfManaged: new Set(["new"]),
    };
    expect(() =>
      trustedGitLabRuntimeImages(images, "https://gitlab.example.test"),
    ).toThrow("gitlab_protected_runtime_unavailable");
    expect(
      trustedGitLabRuntimeImages(
        { ...images, current: "new" },
        "https://gitlab.example.test",
      ),
    ).toEqual(["new"]);
  });
});

describe("GitLab installation HTTP boundary", () => {
  it("exposes an archived project as a distinct, actionable state", async () => {
    mocks.selected.mockRejectedValueOnce(new Error("gitlab_project_archived"));
    const response = await handleGitLabAccountSelectedProjectGet(
      new NextRequest(
        "https://rr.example/api/connections/gitlab/install?projectId=42",
      ),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: { code: "archived" } });
  });
  it("resolves only the explicit selected project under the connected account", async () => {
    for (const query of [
      "projectId=42&projectId=43",
      "projectId=42&token=other",
      "projectId=nope",
      "projectId=9999999999999999",
    ]) {
      const response = await handleGitLabAccountSelectedProjectGet(
        new NextRequest(
          `https://rr.example/api/connections/gitlab/install?${query}`,
        ),
      );
      expect(response.status).toBe(400);
    }
    expect(mocks.connection).not.toHaveBeenCalled();
    const response = await handleGitLabAccountSelectedProjectGet(
      new NextRequest(
        "https://rr.example/api/connections/gitlab/install?projectId=42",
      ),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      projectId: "42",
      fullName: "team/project",
      target: { workspaceName: "team" },
      reviewStatus: {
        mode: "review_status",
        status: "active",
        presentation: { status: "ready" },
      },
    });
    expect(mocks.selected).toHaveBeenCalledWith({
      projectId: "42",
      externalUserId: "7",
    });
  });
  it("does not expose provider errors while resolving the selected project", async () => {
    mocks.selected.mockRejectedValueOnce(new Error("PRIVATE_TOKEN"));
    const response = await handleGitLabAccountSelectedProjectGet(
      new NextRequest(
        "https://rr.example/api/connections/gitlab/install?projectId=42",
      ),
    );
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain(
      "PRIVATE_TOKEN",
    );
  });
  it("requires same-origin intent and never accepts a client workspace", async () => {
    for (const invalid of [
      request({ projectId: "42" }, "https://evil.example"),
      request({ projectId: "42", workspaceId: "attacker" }),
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
      request({ projectId: "42" }),
    );
    expect(response.status).toBe(401);
    expect(mocks.install).not.toHaveBeenCalled();
  });
  it("creates nothing when Maintainer access is refused", async () => {
    mocks.check.mockRejectedValueOnce(
      new Error("gitlab_project_permission_required"),
    );
    const response = await handleGitLabAccountInstallPost(
      request({ projectId: "42" }),
    );
    expect(response.status).toBe(403);
    expect(mocks.workspace).not.toHaveBeenCalled();
    expect(mocks.install).not.toHaveBeenCalled();
  });
  it("never uses another user's receipt to name a workspace", async () => {
    mocks.receipt.mockResolvedValue({
      workspaceId: "other",
      userId: "someone",
    });
    const response = await handleGitLabAccountInstallPost(
      request({ projectId: "42", operation: "check_status" }),
    );
    expect(await response.json()).toEqual({
      result: {
        mode: "review_status",
        status: "needs_attention",
        presentation: expect.objectContaining({ status: "needs_attention" }),
      },
    });
    expect(mocks.status).not.toHaveBeenCalled();
  });
  it("rechecks access without provisioning or altering unrelated projects", async () => {
    const response = await handleGitLabAccountInstallPost(
      request({ projectId: "42", operation: "check_access" }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      result: { mode: "access_available" },
    });
    expect(mocks.check).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "42", workspaceId: "w" }),
      expect.anything(),
    );
    expect(mocks.install).not.toHaveBeenCalled();
  });
  it("does not show a previous owner publication details after losing project access", async () => {
    mocks.selected.mockRejectedValueOnce(
      new Error("gitlab_project_permission_required"),
    );
    const response = await handleGitLabAccountInstallPost(
      request({ projectId: "42", operation: "check_status" }),
    );
    expect(response.status).toBe(403);
    expect(mocks.status).not.toHaveBeenCalled();
    expect(mocks.check).not.toHaveBeenCalled();
    expect(mocks.install).not.toHaveBeenCalled();
  });
  it("checks only the authenticated owner's workspace status without provisioning", async () => {
    const response = await handleGitLabAccountInstallPost(
      request({ projectId: "42", operation: "check_status" }),
    );
    expect(await response.json()).toEqual({
      result: {
        mode: "review_status",
        status: "active",
        presentation: { status: "ready" },
      },
    });
    expect(mocks.status).toHaveBeenCalledWith(
      expect.anything(),
      {
        workspaceId: "w",
        projectId: "42",
        sourceBaseUrl: "https://gitlab.com",
        userId: "owner",
        authorizationId: "grant",
      },
      {},
    );
    expect(mocks.install).not.toHaveBeenCalled();
  });
  it("uses the configured immutable runtime for protected setup", async () => {
    const response = await handleGitLabAccountInstallPost(
      request({ projectId: "42" }),
    );
    expect(response.status).toBe(200);
    expect(mocks.install).toHaveBeenCalledWith(
      expect.objectContaining({
        runtimeImage: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}`,
      }),
      expect.anything(),
    );
  });
  it.each([
    "gitlab_protected_ci_merge_conflict",
    "gitlab_protected_ci_changed",
    "gitlab_project_variable_conflict",
    "gitlab_branch_conflict",
    "gitlab_repository_installation_conflict",
  ])("returns an actionable setup conflict (%s)", async (code) => {
    mocks.install.mockRejectedValueOnce(new Error(code));
    const response = await handleGitLabAccountInstallPost(
      request({ projectId: "42" }),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: { code } });
  });
  it("passes only operator-configured release images to protected setup", async () => {
    const images = [
      `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}`,
      `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"b".repeat(64)}`,
    ];
    vi.stubEnv(
      "REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON",
      JSON.stringify(images.map((image) => ({ image }))),
    );
    const response = await handleGitLabAccountInstallPost(
      request({ projectId: "42" }),
    );
    expect(response.status).toBe(200);
    expect(mocks.install).toHaveBeenCalledWith(
      expect.objectContaining({ trustedRuntimeImages: images }),
      expect.anything(),
    );
  });
  it("does not fall back to the legacy installer without a protected runtime", async () => {
    vi.stubEnv("REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE", "");
    const response = await handleGitLabAccountInstallPost(
      request({ projectId: "42" }),
    );
    expect(response.status).toBe(503);
    expect(mocks.install).not.toHaveBeenCalled();
  });
  it("does not disclose unexpected provider failures", async () => {
    mocks.install.mockRejectedValue(new Error("PRIVATE_TOKEN"));
    const response = await handleGitLabAccountInstallPost(
      request({ projectId: "42" }),
    );
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain(
      "PRIVATE_TOKEN",
    );
  });
});
