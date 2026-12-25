import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveManualGitLabInstance: vi.fn(),
  assertDashboardWorkspaceAdminAllowed: vi.fn(),
  discoverGitLabConnectProjects: vi.fn(),
}));

vi.mock(
  "../../../../../src/features/workspace-access/adapters/server/dashboard-mutations",
  () => ({
    assertDashboardWorkspaceAdminAllowed:
      mocks.assertDashboardWorkspaceAdminAllowed,
  }),
);

vi.mock(
  "../../../../../src/features/source-connections/adapters/server/gitlab-connect",
  () => ({
    discoverGitLabConnectProjects: mocks.discoverGitLabConnectProjects,
  }),
);

vi.mock(
  "../../../../../src/features/source-connections/adapters/server/gitlab-manual-instance",
  () => ({ resolveManualGitLabInstance: mocks.resolveManualGitLabInstance }),
);

import { POST } from "./route";

const instance = { baseUrl: "https://gitlab.example.com" };

describe("GitLab discover route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveManualGitLabInstance.mockResolvedValue(instance);
    mocks.assertDashboardWorkspaceAdminAllowed.mockResolvedValue({
      userId: "user_1",
    });
    mocks.discoverGitLabConnectProjects.mockResolvedValue({
      source: {
        inputPath: "acme/platform",
        resolvedKind: "group",
        baseUrl: "https://gitlab.example.com",
        parentGroupPath: null,
      },
      projects: [
        {
          projectId: "101",
          fullName: "acme/platform/api",
          name: "api",
          defaultBranch: "main",
          webUrl: "https://gitlab.example.com/acme/platform/api",
          archived: false,
        },
      ],
    });
  });

  it("returns discovered projects without echoing the GitLab token", async () => {
    const response = await POST(
      jsonRequest({
        workspaceId: "workspace_1",
        sourceUrl: "https://gitlab.example.com/acme/platform",
        token: "glpat-secret-token",
      }),
    );

    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.projects).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain("glpat-secret-token");
  });

  it("redacts token-like details from GitLab errors", async () => {
    mocks.discoverGitLabConnectProjects.mockRejectedValueOnce(
      new Error("gitlab_api_error_403: glpat-secret-token"),
    );

    const response = await POST(
      jsonRequest({
        workspaceId: "workspace_1",
        sourceUrl: "https://gitlab.example.com/acme/platform",
        token: "glpat-secret-token",
      }),
    );

    const body = await response.json();
    expect(response.status).toBe(403);
    expect(body).toEqual({
      error: {
        code: "gitlab_api_error_403",
        message: "gitlab api error 403",
      },
    });
    expect(JSON.stringify(body)).not.toContain("glpat-secret-token");
  });
  it("refuses token setup while off and for gitlab.com", async () => {
    const actual = await vi.importActual<
      typeof import("../../../../../src/features/source-connections/adapters/server/gitlab-manual-instance")
    >(
      "../../../../../src/features/source-connections/adapters/server/gitlab-manual-instance",
    );
    mocks.resolveManualGitLabInstance.mockImplementation(
      actual.resolveManualGitLabInstance,
    );
    const refused = async (sourceUrl: string) => {
      const response = await POST(
        jsonRequest({ workspaceId: "w", sourceUrl, token: "synthetic" }),
      );
      expect(response.status).toBe(400);
      return ((await response.json()) as { error: { code: string } }).error
        .code;
    };
    expect(await refused("https://gitlab.example.com/acme")).toBe(
      "gitlab_manual_setup_unavailable",
    );
    vi.stubEnv("REVIEW_ROUTER_GITLAB_INSTANCES_ENABLED", "1");
    vi.stubEnv("REVIEW_ROUTER_GITLAB_INSTANCES_ALLOWED_USERS", "all");
    vi.stubEnv("REVIEW_ROUTER_GITLAB_INSTANCES_DENIED_CIDRS", "192.0.2.1/32");
    vi.stubEnv("REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY", "k".repeat(32));
    expect(await refused("https://gitlab.com/acme")).toBe(
      "gitlab_instance_is_gitlab_com",
    );
    expect(mocks.discoverGitLabConnectProjects).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});

function jsonRequest(body: unknown): Request {
  return new Request("http://localhost/api/dashboard/gitlab/discover", {
    method: "POST",
    body: JSON.stringify(body),
  });
}
