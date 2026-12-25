import { gitLabDotCom } from "@reviewrouter/shared/scm";
import { describe, expect, it, vi } from "vitest";
import { GitLabPublicationLifecycleAuthority } from "./gitlab-publication-lifecycle-authority";

const scope = {
  workspaceId: "workspace",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
  pullRequestNumber: 5,
};
const identity = {
  ...scope,
  projectId: "123",
  fullName: "group/project",
  archived: false,
  userId: "user",
  authorizationId: "auth",
  authorizationRevision: 4,
  externalUserId: "88",
  bindingVersion: 1,
};
function fixture(fetchImpl?: typeof fetch) {
  const readScope = vi.fn().mockResolvedValue(identity);
  const assertLease = vi.fn().mockResolvedValue(undefined);
  const acquireProject = vi.fn().mockResolvedValue({
    instance: gitLabDotCom(fetchImpl),
    userId: "user",
    authorizationId: "auth",
    revision: 4,
    externalUserId: "88",
    accessToken: "server-oauth",
    assertCurrent: assertLease,
  });
  const query = vi.fn().mockResolvedValue([{ accountId: "57" }]);
  const prisma = {
    repositoryConnection: {
      findFirst: vi.fn().mockResolvedValue({ externalRepositoryId: "123" }),
    },
    $queryRaw: query,
  };
  const authority = new GitLabPublicationLifecycleAuthority(
    prisma as never,
    { read: readScope },
    { acquireProject },
  );
  return { authority, readScope, acquireProject, assertLease, query };
}
describe("GitLab publication lifecycle authority", () => {
  it("uses a project-scoped server lease and preserves the bot identity", async () => {
    const f = fixture();
    const target = await f.authority.open(scope);
    expect(target).toMatchObject({
      projectId: "123",
      botUserId: "57",
      credentialUserId: "88",
      credentialMode: "bearer",
    });
    expect(f.acquireProject).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: "inventory",
        workspaceId: "workspace",
        projectId: "123",
      }),
    );
    await target.assertCurrent();
    expect(f.assertLease).toHaveBeenCalled();
  });
  it("fails closed when the bot or binding changes", async () => {
    const f = fixture();
    const target = await f.authority.open(scope);
    f.query.mockResolvedValue([{ accountId: "58" }]);
    await expect(target.assertCurrent()).rejects.toThrow(
      "gitlab_publication_scope_unavailable",
    );
    const changed = fixture();
    changed.readScope
      .mockResolvedValueOnce(identity)
      .mockResolvedValueOnce({ ...identity, bindingVersion: 2 });
    await expect(changed.authority.open(scope)).rejects.toThrow(
      "gitlab_publication_scope_unavailable",
    );
  });
  it("reports the target that is live at the time of each revision read", async () => {
    const head = "a".repeat(40),
      base = "b".repeat(40);
    let branchReads = 0;
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const path = String(url);
      if (path.includes("/versions?"))
        return Response.json([
          {
            state: "collected",
            head_commit_sha: head,
            base_commit_sha: base,
            start_commit_sha: base,
          },
        ]);
      if (path.includes("/repository/branches/"))
        return Response.json({
          name: "main",
          commit: { id: (++branchReads === 1 ? "c" : "d").repeat(40) },
        });
      return Response.json({
        project_id: 123,
        iid: 5,
        source_project_id: 123,
        target_project_id: 123,
        state: "opened",
        sha: head,
        target_branch: "main",
      });
    });
    const target = await fixture(fetchImpl as typeof fetch).authority.open(
      scope,
    );
    expect((await target.readCurrentRevision()).targetSha).toBe("c".repeat(40));
    expect((await target.readCurrentRevision()).targetSha).toBe("d".repeat(40));
    fetchImpl.mockClear();
    await expect(target.readCurrentHead()).resolves.toBe(head);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});
