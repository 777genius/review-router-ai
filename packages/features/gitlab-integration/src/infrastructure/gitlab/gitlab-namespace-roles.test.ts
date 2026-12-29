import { describe, expect, it, vi } from "vitest";
import { listGitLabProjectPermissions } from "./gitlab-account-project-roles";
import { GitLabInstallationGateway } from "./gitlab-installation-gateway";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const api = "https://gitlab.com/api/v4";

function gatewayFor(responses: Readonly<Record<string, unknown>>) {
  const fetchImpl = vi.fn(async (url: string | URL | Request) => {
    const body = responses[String(url).slice(api.length)];
    return body === undefined
      ? Response.json({ message: "404 Not found" }, { status: 404 })
      : Response.json(body);
  });
  return new GitLabInstallationGateway({
    token: "test",
    tokenAuthMode: "bearer",
    instance: gitLabDotCom(fetchImpl),
  });
}

const personalProject = {
  id: 42,
  namespace: {
    id: 9,
    name: "Alice",
    kind: "user",
    full_path: "alice",
    parent_id: null,
  },
  owner: { id: 7 },
};
const subgroupProject = {
  id: 42,
  namespace: {
    id: 10,
    name: "Backend",
    kind: "group",
    full_path: "team/backend",
    parent_id: 9,
  },
};
const rootGroup = { id: 9, name: "Team", full_path: "team", parent_id: null };

async function provesOwnership(responses: Readonly<Record<string, unknown>>) {
  const gateway = gatewayFor(responses);
  const namespace = await gateway.resolveProjectRootNamespace({
    projectId: "42",
  });
  expect(namespace.id).toBe("9");
  return gateway.isRootNamespaceOwner({ namespace, externalUserId: "7" });
}

describe("GitLab namespace owner proof", () => {
  it("reads the root avatar, never the subgroup avatar", async () => {
    const namespace = await gatewayFor({
      "/projects/42": {
        ...subgroupProject,
        namespace: {
          ...subgroupProject.namespace,
          avatar_url: "https://gitlab.com/subgroup.png",
        },
      },
      "/groups/team?with_projects=false": {
        ...rootGroup,
        avatar_url: "https://gitlab.com/team.png",
      },
    }).resolveProjectRootNamespace({ projectId: "42" });
    expect(namespace.avatarUrl).toBe("https://gitlab.com/team.png");
  });

  it.each([null, "javascript:alert(1)", "https://user:pass@example.com/a", 42])(
    "treats an invalid or removed avatar as absent without failing connection",
    async (avatarUrl) => {
      const namespace = await gatewayFor({
        "/projects/42": {
          ...personalProject,
          namespace: { ...personalProject.namespace, avatar_url: avatarUrl },
        },
      }).resolveProjectRootNamespace({ projectId: "42" });
      expect(namespace.avatarUrl).toBeNull();
    },
  );

  it("accepts only the owner of a personal namespace", async () => {
    await expect(
      provesOwnership({ "/projects/42": personalProject }),
    ).resolves.toBe(true);
    await expect(
      provesOwnership({
        "/projects/42": { ...personalProject, owner: { id: 8 } },
      }),
    ).resolves.toBe(false);
  });

  it.each([
    ["Owner", { id: 7, access_level: 50 }, true],
    ["Maintainer", { id: 7, access_level: 40 }, false],
    ["another member", { id: 8, access_level: 50 }, false],
    ["non-member (404)", undefined, false],
  ])(
    "checks the root group, not the subgroup: %s",
    async (_, member, expected) => {
      await expect(
        provesOwnership({
          "/projects/42": subgroupProject,
          "/groups/team?with_projects=false": rootGroup,
          // Owning only the subgroup proves nothing.
          "/groups/10/members/all/7": { id: 7, access_level: 50 },
          "/groups/9/members/all/7": member,
        }),
      ).resolves.toBe(expected);
    },
  );

  it("fails closed when the root group is not visible", async () => {
    await expect(
      gatewayFor({
        "/projects/42": subgroupProject,
      }).resolveProjectRootNamespace({ projectId: "42" }),
    ).rejects.toThrow("gitlab_project_namespace_unavailable");
  });
});

describe("GitLab project roles", () => {
  it("gives a Developer write, a Maintainer maintain and a Reporter nothing", async () => {
    const roles = new Map([
      [1, 20],
      [2, 30],
      [3, 40],
    ]);
    const permissions = await listGitLabProjectPermissions({
      accessToken: "synthetic",
      assertCurrent: async () => {},
      instance: gitLabDotCom(async (url) => {
        const query = new URL(String(url)).searchParams;
        return Response.json(
          [...roles]
            .filter(
              ([id, level]) =>
                level >= Number(query.get("min_access_level")) &&
                id > Number(query.get("id_after")),
            )
            .map(([id]) => ({ id })),
        );
      }),
    });
    expect([...permissions]).toEqual([
      ["2", "write"],
      ["3", "maintain"],
    ]);
  });
});
