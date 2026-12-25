import { describe, expect, it, vi } from "vitest";
import { GitLabProtectedBranchPolicyGateway } from "./gitlab-protected-branch-policy-gateway";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const sha = "a".repeat(40);
const project = {
  id: 42,
  path_with_namespace: "group/project",
  default_branch: "main",
  ci_config_path: "",
  ci_pipeline_variables_minimum_override_role: "no_one_allowed",
};
const branch = { name: "main", protected: true, commit: { id: sha } };
const protection = {
  name: "main",
  allow_force_push: false,
  push_access_levels: [{ access_level: 40 }],
  merge_access_levels: [{ access_level: 40 }],
};
const input = { projectId: "42", fullName: "group/project" };
function fixture(
  changes: {
    project?: unknown;
    branch?: unknown;
    protections?: unknown;
    branchName?: string;
  } = {},
) {
  const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const path = String(url);
    if (path.endsWith("/projects/42"))
      return Response.json(changes.project ?? project);
    if (
      path.endsWith(
        `/repository/branches/${encodeURIComponent(changes.branchName ?? "main")}`,
      )
    )
      return Response.json(changes.branch ?? branch);
    if (path.endsWith("/protected_branches?per_page=100&page=1"))
      return Response.json(changes.protections ?? [protection]);
    throw new Error("unexpected request");
  });
  return {
    gateway: new GitLabProtectedBranchPolicyGateway(
      "oauth-fixture",
      gitLabDotCom(fetchImpl),
    ),
    fetchImpl,
  };
}

describe("GitLab protected branch policy", () => {
  it("binds the protected default branch to the exact project and revision", async () => {
    const f = fixture();
    await expect(f.gateway.inspect(input)).resolves.toEqual({
      projectId: "42",
      fullName: "group/project",
      protectedBranch: "main",
      configSha: sha,
      configRefUri: "gitlab.com/group/project//.gitlab-ci.yml@refs/heads/main",
    });
    expect(f.fetchImpl).toHaveBeenCalledTimes(3);
    expect(
      f.fetchImpl.mock.calls.every(
        ([, init]) => init?.method === "GET" && init.redirect === "error",
      ),
    ).toBe(true);
  });
  it("binds a recorded managed branch to its exact protected commit", async () => {
    const name = `reviewrouter/managed-${"a".repeat(32)}`;
    const f = fixture({
      branchName: name,
      branch: { ...branch, name },
      protections: [{ ...protection, name }],
    });
    const managedBranch = { name, commitSha: sha };
    await expect(
      f.gateway.inspect({ ...input, managedBranch }),
    ).resolves.toMatchObject({
      protectedBranch: name,
      configSha: sha,
      configRefUri: `gitlab.com/group/project//.gitlab-ci.yml@refs/heads/${name}`,
    });
    await expect(
      f.gateway.inspect({
        ...input,
        managedBranch: { ...managedBranch, commitSha: "b".repeat(40) },
      }),
    ).rejects.toThrow("gitlab_protected_branch_policy_invalid");
    await expect(
      f.gateway.inspect({
        ...input,
        managedBranch: { ...managedBranch, name: "main" },
      }),
    ).rejects.toThrow("gitlab_protected_branch_input_invalid");
  });
  it("uses an unprotected default branch only as a base snapshot, never as job authority", async () => {
    const f = fixture({
      branch: { ...branch, protected: false },
      protections: [],
    });
    await expect(f.gateway.inspectManagedBase(input)).resolves.toMatchObject({
      protectedBranch: "main",
      configSha: sha,
    });
    await expect(f.gateway.inspect(input)).rejects.toThrow(
      "gitlab_protected_branch_policy_invalid",
    );
    await expect(
      fixture({
        branch: { ...branch, protected: false },
        protections: [{ ...protection, name: "*" }],
      }).gateway.inspectManagedBase(input),
    ).rejects.toThrow("gitlab_protected_branch_policy_invalid");
  });
  it.each([
    {
      project: {
        ...project,
        ci_pipeline_variables_minimum_override_role: "developer",
      },
    },
    { project: { ...project, ci_config_path: "other.yml" } },
    { project: { ...project, path_with_namespace: "other/project" } },
    { project: { ...project, default_branch: "../main" } },
    { branch: { ...branch, protected: false } },
    { branch: { ...branch, commit: { id: "wrong" } } },
    { protections: [] },
    { protections: [protection, protection] },
    { protections: [protection, { ...protection, name: "*" }] },
    { protections: [{ ...protection, allow_force_push: true }] },
    {
      protections: [
        { ...protection, push_access_levels: [{ access_level: 30 }] },
      ],
    },
    {
      protections: [
        { ...protection, merge_access_levels: [{ access_level: 30 }] },
      ],
    },
    {
      protections: [
        {
          ...protection,
          push_access_levels: [{ access_level: 40, deploy_key_id: 5 }],
        },
      ],
    },
    {
      protections: [
        {
          ...protection,
          merge_access_levels: [{ access_level: 40, user_id: 5 }],
        },
      ],
    },
    { protections: [{ ...protection, push_access_levels: [] }] },
  ])("rejects an untrusted or ambiguous branch policy: %j", async (changes) => {
    await expect(fixture(changes).gateway.inspect(input)).rejects.toThrow(
      "gitlab_protected_branch_policy_invalid",
    );
  });
  it("does not expose provider errors or send credentials to another origin", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("oauth-fixture"));
    await expect(
      new GitLabProtectedBranchPolicyGateway(
        "oauth-fixture",
        gitLabDotCom(fetchImpl),
      ).inspect(input),
    ).rejects.toThrow(/^gitlab_protected_branch_unavailable$/);
    expect(String(fetchImpl.mock.calls[0]![0])).toMatch(
      /^https:\/\/gitlab\.com\/api\/v4\//u,
    );
  });
});
