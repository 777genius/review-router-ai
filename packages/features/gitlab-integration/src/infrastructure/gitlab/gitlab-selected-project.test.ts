import { describe, expect, it, vi } from "vitest";
import { GitLabInstallationGateway } from "./gitlab-installation-gateway";
import { gitLabDotCom, gitLabInstance } from "@reviewrouter/shared/scm";

const project = {
  id: 42,
  path_with_namespace: "group/project",
  name: "project",
  default_branch: "main",
  visibility: "private",
  archived: false,
  web_url: "https://gitlab.com/group/project",
};

describe("selected GitLab project admission", () => {
  it("resolves the selected native ID and checks the actor's effective Maintainer membership", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(Response.json(project))
      .mockResolvedValueOnce(Response.json({ id: 7, access_level: 40 }));
    const gateway = new GitLabInstallationGateway({
      token: "test",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
    });
    await expect(
      gateway.resolveSelectedAccountProject({
        projectId: "42",
        externalUserId: "7",
      }),
    ).resolves.toMatchObject({
      projectId: "42",
      fullName: "group/project",
      archived: false,
    });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      "https://gitlab.com/api/v4/projects/42",
      "https://gitlab.com/api/v4/projects/42/members/all/7",
    ]);
  });
  it("accepts a project of the user's own instance and no other origin", async () => {
    const baseUrl = "https://gitlab.example.test";
    const resolve = (webUrl: string) =>
      new GitLabInstallationGateway({
        token: "test",
        tokenAuthMode: "bearer",
        instance: gitLabInstance(
          baseUrl,
          vi
            .fn()
            .mockResolvedValueOnce(
              Response.json({ ...project, web_url: webUrl }),
            )
            .mockResolvedValueOnce(Response.json({ id: 7, access_level: 40 })),
        ),
      }).resolveSelectedAccountProject({
        projectId: "42",
        externalUserId: "7",
      });
    await expect(resolve(`${baseUrl}/group/project`)).resolves.toMatchObject({
      webUrl: `${baseUrl}/group/project`,
    });
    for (const foreign of [
      project.web_url,
      `${baseUrl}.attacker.invalid/group/project`,
    ])
      await expect(resolve(foreign)).rejects.toThrow(
        "gitlab_project_selection_unavailable",
      );
  });
  it.each([
    { projectId: "42", project: { ...project, default_branch: null } },
    { projectId: "42", project: { ...project, id: 43 } },
    { projectId: "42", project: { ...project, id: 43, archived: true } },
    {
      projectId: "42",
      project: {
        ...project,
        web_url: "https://attacker.invalid/group/project",
      },
    },
  ])(
    "rejects empty, substituted or foreign projects before membership checks",
    async ({ projectId, project: bad }) => {
      const fetchImpl = vi.fn().mockResolvedValue(Response.json(bad));
      const gateway = new GitLabInstallationGateway({
        token: "test",
        tokenAuthMode: "bearer",
        instance: gitLabDotCom(fetchImpl),
      });
      await expect(
        gateway.resolveSelectedAccountProject({
          projectId,
          externalUserId: "7",
        }),
      ).rejects.toThrow("gitlab_project_selection_unavailable");
      expect(fetchImpl).toHaveBeenCalledOnce();
    },
  );
  it("distinguishes an archived selected project from an ambiguous provider response", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(Response.json({ ...project, archived: true }));
    const gateway = new GitLabInstallationGateway({
      token: "test",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
    });
    await expect(
      gateway.resolveSelectedAccountProject({
        projectId: "42",
        externalUserId: "7",
      }),
    ).rejects.toThrow("gitlab_project_archived");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it("applies the OAuth deadline and redirect policy to shared CI calls", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(Response.json({ valid: true }));
    const gateway = new GitLabInstallationGateway({
      token: "test",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
    });
    await gateway.lintCiConfig({
      projectId: "42",
      ref: "main",
      content: "job:\n  script: [test]\n",
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({
      method: "POST",
      redirect: "error",
      signal: expect.any(AbortSignal),
    });
  });

  it("rejects a Developer and never accepts another user's membership", async () => {
    for (const [member, expected] of [
      [{ id: 7, access_level: 30 }, "gitlab_project_permission_required"],
      [{ id: 8, access_level: 50 }, "gitlab_project_selection_unavailable"],
      [{ id: 7 }, "gitlab_project_selection_unavailable"],
    ]) {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(Response.json(project))
        .mockResolvedValueOnce(Response.json(member));
      const gateway = new GitLabInstallationGateway({
        token: "test",
        tokenAuthMode: "bearer",
        instance: gitLabDotCom(fetchImpl),
      });
      await expect(
        gateway.resolveSelectedAccountProject({
          projectId: "42",
          externalUserId: "7",
        }),
      ).rejects.toThrow(expected as string);
    }
  });
  it.each([403, 404])(
    "reports inaccessible membership (%s) as insufficient permission",
    async (status) => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(Response.json(project))
        .mockResolvedValueOnce(new Response(null, { status }));
      const gateway = new GitLabInstallationGateway({
        token: "test",
        tokenAuthMode: "bearer",
        instance: gitLabDotCom(fetchImpl),
      });
      await expect(
        gateway.resolveSelectedAccountProject({
          projectId: "42",
          externalUserId: "7",
        }),
      ).rejects.toThrow("gitlab_project_permission_required");
    },
  );
  it("preserves a 401 so the account lease can be invalidated", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(Response.json(project))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    const gateway = new GitLabInstallationGateway({
      token: "test",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
    });
    await expect(
      gateway.resolveSelectedAccountProject({
        projectId: "42",
        externalUserId: "7",
      }),
    ).rejects.toThrow("gitlab_api_error_401");
  });
});
