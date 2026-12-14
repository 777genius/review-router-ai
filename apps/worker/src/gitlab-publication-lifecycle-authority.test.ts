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
function fixture() {
  const readScope = vi.fn().mockResolvedValue(identity);
  const assertLease = vi.fn().mockResolvedValue(undefined);
  const acquireProject = vi
    .fn()
    .mockResolvedValue({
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
    "client",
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
});
