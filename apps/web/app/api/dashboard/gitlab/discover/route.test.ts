import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  assertDashboardWorkspaceAdminAllowed: vi.fn(),
  discoverGitLabOAuthProjects: vi.fn(),
}));

vi.mock("../../../../../src/server/dashboard-mutations", () => ({
  assertDashboardWorkspaceAdminAllowed:
    mocks.assertDashboardWorkspaceAdminAllowed,
}));

vi.mock("../../../../../src/server/gitlab-oauth-installation", () => ({
  discoverGitLabOAuthProjects: mocks.discoverGitLabOAuthProjects,
}));

vi.mock("../../../../../src/server/codex-seed-script-url", () => ({
  resolveReviewRouterPublicWebUrl: () => "http://localhost",
}));

import { POST } from "./route";

describe("GitLab discover route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.assertDashboardWorkspaceAdminAllowed.mockResolvedValue({
      userId: "user_1",
    });
    mocks.discoverGitLabOAuthProjects.mockResolvedValue({
      source: {
        inputPath: "acme/platform",
        resolvedKind: "group",
        baseUrl: "https://gitlab.com",
        parentGroupPath: null,
      },
      projects: [
        {
          projectId: "101",
          fullName: "acme/platform/api",
          name: "api",
          defaultBranch: "main",
          webUrl: "https://gitlab.com/acme/platform/api",
          archived: false,
        },
      ],
    });
  });

  it("returns discovered projects without echoing the GitLab token", async () => {
    const response = await POST(
      jsonRequest({
        workspaceId: "workspace_1",
        sourceUrl: "https://gitlab.com/acme/platform",
      }),
    );

    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.projects).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain("glpat-secret-token");
  });

  it("redacts token-like details from GitLab errors", async () => {
    mocks.discoverGitLabOAuthProjects.mockRejectedValueOnce(
      new Error("gitlab_api_error_403: glpat-secret-token"),
    );

    const response = await POST(
      jsonRequest({
        workspaceId: "workspace_1",
        sourceUrl: "https://gitlab.com/acme/platform",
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
  it("refuses a browser-supplied provider credential before any gateway work", async () => {
    const response = await POST(
      jsonRequest({
        workspaceId: "workspace_1",
        sourceUrl: "https://gitlab.com/acme/platform",
        token: "glpat-browser-input",
      }),
    );
    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).not.toContain(
      "glpat-browser-input",
    );
    expect(mocks.discoverGitLabOAuthProjects).not.toHaveBeenCalled();
  });

  it("refuses a cross-origin JSON mutation before any gateway work", async () => {
    const request = jsonRequest({
      workspaceId: "workspace_1",
      sourceUrl: "https://gitlab.com/acme/platform",
    });
    request.headers.set("origin", "https://untrusted.example.test");
    const response = await POST(request);
    expect(response.status).toBe(400);
    expect(mocks.discoverGitLabOAuthProjects).not.toHaveBeenCalled();
  });
});

function jsonRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/dashboard/gitlab/discover", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost" },
    body: JSON.stringify(body),
  });
}
