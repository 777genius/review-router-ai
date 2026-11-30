import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  assertDashboardWorkspaceAdminMutationAllowed: vi.fn(),
  installGitLabOAuthProjects: vi.fn(),
}));

vi.mock("../../../../../src/server/dashboard-mutations", () => ({
  assertDashboardWorkspaceAdminMutationAllowed:
    mocks.assertDashboardWorkspaceAdminMutationAllowed,
}));

vi.mock("../../../../../src/server/gitlab-oauth-installation", () => ({
  installGitLabOAuthProjects: mocks.installGitLabOAuthProjects,
}));

vi.mock("../../../../../src/server/codex-seed-script-url", () => ({
  resolveReviewRouterPublicWebUrl: () => "http://localhost",
}));

import { POST } from "./route";

describe("GitLab install route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.assertDashboardWorkspaceAdminMutationAllowed.mockResolvedValue({
      userId: "user_1",
    });
    mocks.installGitLabOAuthProjects.mockResolvedValue({
      installationId: "gitlab_install_1",
      source: {
        inputPath: "acme/platform",
        resolvedKind: "group",
        baseUrl: "https://gitlab.com",
        parentGroupPath: null,
      },
      namespacePath: "acme/platform",
      requested: 1,
      succeeded: 1,
      failed: 0,
      setupMergeRequests: [],
      results: [],
    });
  });

  it("refuses disabled dashboard writes before installation work", async () => {
    mocks.assertDashboardWorkspaceAdminMutationAllowed.mockRejectedValueOnce(
      new Error("dashboard_mutations_disabled"),
    );
    const response = await POST(
      jsonRequest({
        workspaceId: "workspace_1",
        sourceUrl: "https://gitlab.com/acme/platform",
        reviewToken: "project-review-token",
        selectedProjectIds: ["101"],
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: {
        code: "dashboard_mutations_disabled",
        message: "dashboard mutations disabled",
      },
    });
    expect(mocks.installGitLabOAuthProjects).not.toHaveBeenCalled();
  });

  it("uses the server-owned setup grant boundary and never returns provider or review credentials", async () => {
    const response = await POST(
      jsonRequest({
        workspaceId: "workspace_1",
        sourceUrl: "https://gitlab.com/acme/platform",
        reviewToken: "project-review-token",
        selectedProjectIds: ["101"],
      }),
    );

    const body = await response.json();
    expect(response.status).toBe(200);
    expect(mocks.installGitLabOAuthProjects).toHaveBeenCalledWith(
      expect.any(NextRequest),
      {
        workspaceId: "workspace_1",
        sourceUrl: "https://gitlab.com/acme/platform",
        reviewToken: "project-review-token",
        selectedProjectIds: ["101"],
      },
    );
    expect(JSON.stringify(body)).not.toContain("glpat-secret-token");
    expect(JSON.stringify(body)).not.toContain("project-review-token");
  });

  it.each([undefined, "", "   "])(
    "gives an actionable error for a missing review token: %j",
    async (reviewToken) => {
      const response = await POST(
        jsonRequest({
          workspaceId: "workspace_1",
          sourceUrl: "https://gitlab.com/acme/platform",
          reviewToken,
          selectedProjectIds: ["101"],
        }),
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: {
          code: "gitlab_review_token_missing",
          message: "gitlab review token missing",
        },
      });
      expect(
        mocks.assertDashboardWorkspaceAdminMutationAllowed,
      ).not.toHaveBeenCalled();
      expect(mocks.installGitLabOAuthProjects).not.toHaveBeenCalled();
    },
  );

  it.each([
    "gitlab_repository_already_owned",
    "gitlab_install_superseded",
    "gitlab_connect_project_selection_stale",
  ])("returns sanitized conflict for %s", async (code) => {
    mocks.installGitLabOAuthProjects.mockRejectedValueOnce(new Error(code));
    const response = await POST(
      jsonRequest({
        workspaceId: "workspace_1",
        sourceUrl: "https://gitlab.com/acme/platform",
        reviewToken: "project-review-token",
        selectedProjectIds: ["101"],
      }),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: { code, message: code.replaceAll("_", " ") },
    });
  });

  it("redacts token-like details from install errors", async () => {
    mocks.installGitLabOAuthProjects.mockRejectedValueOnce(
      new Error("gitlab_api_error_401: glpat-secret-token"),
    );

    const response = await POST(
      jsonRequest({
        workspaceId: "workspace_1",
        sourceUrl: "https://gitlab.com/acme/platform",
        reviewToken: "project-review-token",
        selectedProjectIds: ["101"],
      }),
    );

    const body = await response.json();
    expect(response.status).toBe(401);
    expect(body).toEqual({
      error: {
        code: "gitlab_api_error_401",
        message: "gitlab api error 401",
      },
    });
    expect(JSON.stringify(body)).not.toContain("glpat-secret-token");
    expect(JSON.stringify(body)).not.toContain("project-review-token");
  });
  it("refuses a browser-supplied provider credential before any gateway work", async () => {
    const response = await POST(
      jsonRequest({
        workspaceId: "workspace_1",
        sourceUrl: "https://gitlab.com/acme/platform",
        token: "glpat-browser-input",
        reviewToken: "project-review-token",
        selectedProjectIds: ["101"],
      }),
    );
    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).not.toContain(
      "glpat-browser-input",
    );
    expect(mocks.installGitLabOAuthProjects).not.toHaveBeenCalled();
  });

  it("refuses a cross-origin JSON mutation before any gateway work", async () => {
    const request = jsonRequest({
      workspaceId: "workspace_1",
      sourceUrl: "https://gitlab.com/acme/platform",
      reviewToken: "project-review-token",
      selectedProjectIds: ["101"],
    });
    request.headers.set("origin", "https://untrusted.example.test");
    const response = await POST(request);
    expect(response.status).toBe(400);
    expect(mocks.installGitLabOAuthProjects).not.toHaveBeenCalled();
  });
});

function jsonRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/dashboard/gitlab/install", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost" },
    body: JSON.stringify(body),
  });
}
