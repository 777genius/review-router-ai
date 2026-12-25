import { describe, expect, it, vi } from "vitest";
import { discoverGitLabAccountProjects } from "../../application/use-cases/discover-gitlab-account-projects";
import { GitLabInstallationGateway } from "./gitlab-installation-gateway";
import { gitLabDotCom, gitLabInstance } from "@reviewrouter/shared/scm";

const project = {
  id: 42,
  path_with_namespace: "group/subgroup/private-project",
  default_branch: "main",
  visibility: "private",
  archived: false,
};

describe("GitLab account repository catalogue", () => {
  it("lists membership projects through Bearer OAuth, not a supplied namespace", async () => {
    const fetchImpl = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        const parsed = new URL(String(url));
        expect(parsed.origin).toBe("https://gitlab.com");
        expect(parsed.pathname).toBe("/api/v4/projects");
        expect(Object.fromEntries(parsed.searchParams)).toEqual({
          membership: "true",
          archived: "false",
          order_by: "id",
          sort: "asc",
          page: "2",
          per_page: "50",
          search: "private",
          search_namespaces: "true",
        });
        expect(init?.method).toBe("GET");
        expect(init?.redirect).toBe("error");
        expect(init?.signal).toBeInstanceOf(AbortSignal);
        expect(new Headers(init?.headers).get("authorization")).toBe(
          "Bearer fixture",
        );
        expect(new Headers(init?.headers).has("private-token")).toBe(false);
        return Response.json(
          [project, { ...project, id: 43, archived: true }],
          { headers: { "x-next-page": "3" } },
        );
      },
    );
    const gateway = new GitLabInstallationGateway({
      token: "fixture",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
    });
    await expect(
      discoverGitLabAccountProjects(
        { page: 2, search: " private " },
        { accountProjects: gateway },
      ),
    ).resolves.toEqual({
      repositories: [
        {
          provider: "gitlab",
          sourceBaseUrl: "https://gitlab.com",
          externalRepositoryId: "42",
          fullName: "group/subgroup/private-project",
          owner: "group/subgroup",
          name: "private-project",
          defaultBranch: "main",
          visibility: "private",
        },
      ],
      page: 2,
      perPage: 50,
      nextPage: 3,
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("advances a bounded page without following a provider-supplied link", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json([project], {
        headers: { link: '<https://example.invalid/other>; rel="next"' },
      }),
    );
    const gateway = new GitLabInstallationGateway({
      token: "fixture",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
    });
    await expect(
      discoverGitLabAccountProjects(
        { perPage: 1 },
        { accountProjects: gateway },
      ),
    ).resolves.toMatchObject({ nextPage: 2 });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it.each([
    { page: 0 },
    { page: 1.5 },
    { perPage: 101 },
    { page: 501, perPage: 100 },
    { search: "bad\nquery" },
    { search: "query\n" },
  ])("rejects an invalid query before provider IO: %j", async (query) => {
    const listAccountProjects = vi.fn();
    await expect(
      discoverGitLabAccountProjects(query, {
        accountProjects: { listAccountProjects },
      }),
    ).rejects.toThrow("gitlab_account_projects_query_invalid");
    expect(listAccountProjects).not.toHaveBeenCalled();
  });

  it("fails closed without OAuth, or on an unauthorized or malformed response", async () => {
    const fetchImpl = vi.fn(async () => Response.json({}, { status: 401 }));
    const manual = new GitLabInstallationGateway({
      token: "fixture",
      instance: gitLabDotCom(fetchImpl),
    });
    await expect(
      discoverGitLabAccountProjects({}, { accountProjects: manual }),
    ).rejects.toThrow("gitlab_account_oauth_required");
    expect(fetchImpl).not.toHaveBeenCalled();
    const wrongOrigin = new GitLabInstallationGateway({
      token: "fixture",
      tokenAuthMode: "bearer",
      instance: gitLabInstance("https://example.invalid/api/v4", fetchImpl),
    });
    await expect(
      discoverGitLabAccountProjects({}, { accountProjects: wrongOrigin }),
    ).rejects.toThrow("gitlab_account_oauth_origin_unsupported");
    expect(fetchImpl).not.toHaveBeenCalled();
    const oauth = new GitLabInstallationGateway({
      token: "fixture",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
    });
    await expect(
      discoverGitLabAccountProjects({}, { accountProjects: oauth }),
    ).rejects.toThrow("gitlab_api_error_401");
    fetchImpl.mockResolvedValueOnce(Response.json([{ ...project, id: 0 }]));
    await expect(
      discoverGitLabAccountProjects({}, { accountProjects: oauth }),
    ).rejects.toThrow("gitlab_account_projects_response_invalid");
  });
});
