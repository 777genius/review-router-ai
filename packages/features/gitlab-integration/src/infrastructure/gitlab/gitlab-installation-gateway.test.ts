import { describe, expect, it } from "vitest";
import { GitLabInstallationGateway } from "./gitlab-installation-gateway";

type RecordedRequest = {
  readonly url: string;
  readonly init: RequestInit | undefined;
};

describe("GitLabInstallationGateway", () => {
  it("lists group projects with safe filters and pagination metadata", async () => {
    const requests: RecordedRequest[] = [];
    const fetchImpl = async (
      url: string | URL | Request,
      init?: RequestInit,
    ) => {
      requests.push({ url: String(url), init });
      return jsonResponse(
        [
          {
            id: 123,
            path_with_namespace: "platform/review/api",
            name: "api",
            default_branch: "main",
            web_url: "https://gitlab.com/platform/review/api",
            visibility: "internal",
            archived: false,
          },
        ],
        200,
        {
          "x-page": "2",
          "x-per-page": "50",
          "x-next-page": "3",
          "x-total": "101",
          "x-total-pages": "3",
        },
      );
    };
    const gateway = new GitLabInstallationGateway({
      token: "token",
      fetchImpl,
    });

    await expect(
      gateway.listGroupProjects({
        groupIdOrPath: "platform/review",
        includeSubgroups: true,
        archived: false,
        withShared: false,
        page: 2,
        perPage: 50,
        search: "api",
      }),
    ).resolves.toEqual({
      groupIdOrPath: "platform/review",
      page: 2,
      perPage: 50,
      nextPage: 3,
      total: 101,
      totalPages: 3,
      projects: [
        {
          projectId: "123",
          fullName: "platform/review/api",
          name: "api",
          defaultBranch: "main",
          webUrl: "https://gitlab.com/platform/review/api",
          visibility: "internal",
          archived: false,
        },
      ],
    });

    const request = requests[0];
    expect(request?.init?.headers).toMatchObject({
      "PRIVATE-TOKEN": "token",
    });
    const url = new URL(request?.url ?? "");
    expect(url.pathname).toBe("/api/v4/groups/platform%2Freview/projects");
    expect(url.searchParams.get("simple")).toBe("true");
    expect(url.searchParams.get("include_subgroups")).toBe("true");
    expect(url.searchParams.get("archived")).toBe("false");
    expect(url.searchParams.get("with_shared")).toBe("false");
    expect(url.searchParams.get("page")).toBe("2");
    expect(url.searchParams.get("per_page")).toBe("50");
    expect(url.searchParams.get("search")).toBe("api");
  });

  it("keeps empty GitLab group project totals as zero", async () => {
    const fetchImpl = async () =>
      jsonResponse([], 200, {
        "x-page": "1",
        "x-per-page": "100",
        "x-total": "0",
        "x-total-pages": "0",
      });
    const gateway = new GitLabInstallationGateway({
      token: "token",
      fetchImpl,
    });

    await expect(
      gateway.listGroupProjects({
        groupIdOrPath: "platform",
        includeSubgroups: true,
        archived: false,
        withShared: false,
        page: 1,
        perPage: 100,
      }),
    ).resolves.toMatchObject({
      total: 0,
      totalPages: 0,
      projects: [],
    });
  });

  it("maps project permissions from the GitLab Projects API", async () => {
    const fetchImpl = async (url: string | URL | Request) =>
      new URL(String(url)).pathname.includes("/repository/files/")
        ? jsonResponse({ message: "404 File Not Found" }, 404)
        : jsonResponse({
            id: 123,
            path_with_namespace: "group/project",
            default_branch: "main",
            visibility: "public",
            ci_config_path: null,
            permissions: {
              project_access: { access_level: 40 },
              group_access: null,
            },
          });
    const gateway = new GitLabInstallationGateway({
      token: "token",
      fetchImpl,
    });

    await expect(
      gateway.getProjectSettings({ projectId: "123" }),
    ).resolves.toEqual({
      projectId: "123",
      fullName: "group/project",
      defaultBranch: "main",
      visibility: "public",
      ciConfigPath: null,
      hasRootCiConfig: false,
      canEditProjectSettings: true,
      canCreateMergeRequest: true,
    });
  });

  it("reports an existing root pipeline file so install does not replace it", async () => {
    const fetchImpl = async (url: string | URL | Request) =>
      new URL(String(url)).pathname.includes("/repository/files/")
        ? jsonResponse({
            file_path: ".gitlab-ci.yml",
            encoding: "base64",
            content: Buffer.from("test:\n  script: npm test\n").toString(
              "base64",
            ),
          })
        : jsonResponse({
            id: 123,
            path_with_namespace: "group/project",
            default_branch: "main",
            ci_config_path: null,
            permissions: { project_access: { access_level: 40 } },
          });
    const gateway = new GitLabInstallationGateway({
      token: "token",
      fetchImpl,
    });

    await expect(
      gateway.getProjectSettings({ projectId: "123" }),
    ).resolves.toMatchObject({ hasRootCiConfig: true, ciConfigPath: null });
  });

  it("uses static CI lint for MR-only ReviewRouter configs", async () => {
    const requests: RecordedRequest[] = [];
    const fetchImpl = async (
      url: string | URL | Request,
      init?: RequestInit,
    ) => {
      requests.push({ url: String(url), init });
      return jsonResponse({ valid: true, errors: [] });
    };
    const gateway = new GitLabInstallationGateway({
      token: "token",
      fetchImpl,
    });

    await expect(
      gateway.lintCiConfig({
        projectId: "123",
        content: "reviewrouter:review:\n  script: reviewrouter-gitlab-review\n",
        ref: "main",
      }),
    ).resolves.toEqual({
      valid: true,
      errors: [],
    });

    const body = JSON.parse(String(requests[0]?.init?.body)) as {
      readonly content: string;
      readonly dry_run?: boolean;
      readonly include_jobs?: boolean;
      readonly include_merged_yaml?: boolean;
      readonly ref?: string;
    };
    expect(body.dry_run).toBeUndefined();
    expect(body.include_jobs).toBe(false);
    expect(body.include_merged_yaml).toBe(true);
    expect(body.ref).toBe("main");
  });

  it("appends the setup include instead of replacing an existing GitLab CI file", async () => {
    const requests: RecordedRequest[] = [];
    const fetchImpl = async (
      url: string | URL | Request,
      init?: RequestInit,
    ) => {
      requests.push({ url: String(url), init });
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/repository/branches")) {
        return jsonResponse({ name: "reviewrouter/setup-123" }, 201);
      }
      if (path.includes("/repository/files/")) {
        return jsonResponse({
          file_path: ".gitlab-ci.yml",
          encoding: "base64",
          content: Buffer.from("test:\n  script: npm test\n").toString(
            "base64",
          ),
        });
      }
      if (path.endsWith("/repository/commits")) {
        return jsonResponse({ id: "commit" }, 201);
      }
      if (path.endsWith("/user")) {
        return jsonResponse({ id: 7 });
      }
      if (path.endsWith("/merge_requests") && init?.method === "GET") {
        return jsonResponse([]);
      }
      if (path.endsWith("/merge_requests")) {
        return jsonResponse(
          {
            iid: 8,
            web_url: "https://gitlab.com/group/project/-/merge_requests/8",
          },
          201,
        );
      }
      return jsonResponse({ message: "unexpected" }, 500);
    };
    const gateway = new GitLabInstallationGateway({
      token: "token",
      fetchImpl,
    });

    await expect(
      gateway.createSetupMergeRequest({
        projectId: "123",
        sourceBranch: "reviewrouter/setup-123",
        targetBranch: "main",
        title: "Install ReviewRouter",
        description: "setup",
        files: [
          {
            path: ".gitlab-ci.yml",
            content: 'include:\n  - project: "reviewrouter/control"\n',
          },
        ],
      }),
    ).resolves.toEqual({
      iid: "8",
      webUrl: "https://gitlab.com/group/project/-/merge_requests/8",
    });

    const commitRequest = requests.find((request) =>
      request.url.endsWith("/repository/commits"),
    );
    const body = JSON.parse(String(commitRequest?.init?.body)) as {
      readonly actions: readonly [{ readonly content: string }];
    };
    expect(body.actions[0].content).toContain("test:\n  script: npm test");
    expect(body.actions[0].content).toContain("ReviewRouter");
    expect(body.actions[0].content).toContain("reviewrouter/control");
  });

  it("validates the merged pipeline before anything is created and refuses a build GitLab cannot make", async () => {
    const requests: RecordedRequest[] = [];
    const gateway = new GitLabInstallationGateway({
      token: "token",
      fetchImpl: async (url: string | URL | Request, init?: RequestInit) => {
        requests.push({ url: String(url), init });
        const path = new URL(String(url)).pathname;
        if (path.includes("/repository/files/")) {
          return jsonResponse({
            file_path: ".gitlab-ci.yml",
            encoding: "base64",
            content: Buffer.from(
              "stages: [build]\nb:\n  stage: build\n",
            ).toString("base64"),
          });
        }
        return jsonResponse({
          valid: false,
          errors: ["reviewrouter:review job: chosen stage test does not exist"],
        });
      },
    });

    await expect(
      gateway.validateSetupMergeRequest({
        projectId: "123",
        targetBranch: "main",
        files: [{ path: ".gitlab-ci.yml", content: "include: []\n" }],
      }),
    ).resolves.toEqual({
      status: "invalid",
      reason: "ci_lint_invalid",
      lintErrors: ["reviewrouter:review job: chosen stage test does not exist"],
    });
    expect(
      requests.some(
        (request) =>
          request.init?.method !== undefined &&
          request.init.method !== "GET" &&
          !request.url.endsWith("/ci/lint"),
      ),
    ).toBe(false);
  });

  it("reports an unchanged file instead of opening an empty merge request, and refuses a second top-level include", async () => {
    const withFile = (content: string) =>
      new GitLabInstallationGateway({
        token: "token",
        fetchImpl: async () =>
          jsonResponse({
            file_path: ".gitlab-ci.yml",
            encoding: "base64",
            content: Buffer.from(content).toString("base64"),
          }),
      });
    const files = [
      {
        path: ".gitlab-ci.yml",
        content: 'include:\n  - project: "reviewrouter/control"\n',
      },
    ];

    await expect(
      withFile(
        'job:\n  script: [x]\n\n# ReviewRouter\ninclude:\n  - project: "reviewrouter/control"\n',
      ).validateSetupMergeRequest({
        projectId: "123",
        targetBranch: "main",
        files,
      }),
    ).resolves.toEqual({ status: "unchanged" });
    await expect(
      withFile(
        "include:\n  - local: other.yml\njob:\n  script: [x]\n",
      ).validateSetupMergeRequest({
        projectId: "123",
        targetBranch: "main",
        files,
      }),
    ).resolves.toMatchObject({
      status: "invalid",
      reason: "ci_include_conflict",
    });
  });

  it("assumes a root pipeline file exists when the token cannot read the repository", async () => {
    const gateway = new GitLabInstallationGateway({
      token: "token",
      fetchImpl: async (url: string | URL | Request) =>
        new URL(String(url)).pathname.includes("/repository/files/")
          ? jsonResponse({ message: "403 Forbidden" }, 403)
          : jsonResponse({
              id: 123,
              path_with_namespace: "group/project",
              default_branch: "main",
              ci_config_path: null,
              permissions: { project_access: { access_level: 30 } },
            }),
    });

    await expect(
      gateway.getProjectSettings({ projectId: "123" }),
    ).resolves.toMatchObject({ hasRootCiConfig: true });
  });

  it("reuses only the open setup merge request this token's user opened in the project", async () => {
    const requests: RecordedRequest[] = [];
    const mr = (over: Record<string, unknown>) => ({
      iid: 3,
      title: "Install ReviewRouter",
      source_branch: "reviewrouter/setup-123-20261212222336",
      source_project_id: 123,
      target_project_id: 123,
      author: { id: 7 },
      web_url: "https://gitlab.com/group/project/-/merge_requests/3",
      ...over,
    });
    const gateway = new GitLabInstallationGateway({
      token: "token",
      fetchImpl: async (url: string | URL | Request, init?: RequestInit) => {
        requests.push({ url: String(url), init });
        const path = new URL(String(url)).pathname;
        if (path.endsWith("/user")) return jsonResponse({ id: 7 });
        return jsonResponse([
          mr({ iid: 4, source_project_id: 999 }),
          mr({ iid: 5, author: { id: 666 } }),
          mr({
            iid: 9,
            source_branch: "reviewrouter/setup-456-20261212222336",
          }),
          mr({}),
        ]);
      },
    });

    await expect(
      gateway.createSetupMergeRequest({
        projectId: "123",
        sourceBranch: "reviewrouter/setup-123-20261213101500",
        targetBranch: "main",
        title: "Install ReviewRouter",
        description: "setup",
        files: [{ path: ".gitlab-ci.yml", content: "include: []\n" }],
      }),
    ).resolves.toEqual({
      iid: "3",
      webUrl: "https://gitlab.com/group/project/-/merge_requests/3",
    });
    expect(requests.map((request) => request.init?.method)).toEqual([
      "GET",
      "GET",
    ]);
  });
});

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}
