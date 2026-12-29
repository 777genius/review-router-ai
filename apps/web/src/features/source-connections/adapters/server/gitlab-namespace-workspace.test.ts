import { describe, expect, it, vi } from "vitest";
import {
  ensureGitLabNamespaceWorkspace,
  readGitLabConnectionTarget,
} from "./gitlab-namespace-workspace";

const lease = {
  userId: "user",
  externalUserId: "7",
  authorizationId: "grant",
  revision: 1,
  scope: "api",
  accessToken: "synthetic",
} as unknown as Parameters<typeof ensureGitLabNamespaceWorkspace>[2]["lease"];

function harness(options: {
  exists: boolean;
  owner: boolean;
  avatarUrl?: string | null;
}) {
  const tx = {
    $queryRaw: vi.fn(async () => [{ id: "row" }]),
    workspace: {
      createMany: vi.fn(async () => ({ count: options.exists ? 0 : 1 })),
      update: vi.fn(async () => ({ id: "w" })),
    },
    workspaceMember: { upsert: vi.fn(async () => ({ role: "owner" })) },
  };
  const prisma = {
    workspace: {
      findUnique: vi.fn(async () => (options.exists ? { id: "w" } : null)),
    },
    gitLabProjectProvisioning: { findUnique: vi.fn(async () => null) },
    repositoryConnection: { findFirst: vi.fn(async () => null) },
    $transaction: vi.fn(async (run: (client: unknown) => unknown) => run(tx)),
  };
  const gateway = {
    resolveProjectRootNamespace: vi.fn(async () => ({
      id: "9",
      name: "team",
      kind: "group" as const,
      ownerUserId: null,
      avatarUrl: options.avatarUrl,
    })),
    isRootNamespaceOwner: vi.fn(async () => options.owner),
  };
  const run = () =>
    ensureGitLabNamespaceWorkspace(prisma as never, gateway, {
      sourceBaseUrl: "https://gitlab.com",
      projectId: "42",
      lease,
    });
  return { run, tx, prisma };
}

describe("GitLab namespace workspace", () => {
  it("reports a project recorded elsewhere without naming a foreign workspace", async () => {
    const prisma = {
      workspace: {
        findUnique: vi.fn(async () => null),
        findFirst: vi.fn(async () => null),
      },
      gitLabProjectProvisioning: {
        findUnique: vi.fn(async () => ({
          workspaceId: "other",
          userId: "someone",
        })),
      },
      repositoryConnection: { findFirst: vi.fn(async () => null) },
    };
    const gateway = {
      resolveProjectRootNamespace: vi.fn(async () => ({
        id: "9",
        name: "team",
        kind: "group" as const,
        ownerUserId: null,
      })),
      isRootNamespaceOwner: vi.fn(async () => true),
    };
    await expect(
      readGitLabConnectionTarget(prisma as never, gateway, {
        sourceBaseUrl: "https://gitlab.com",
        projectId: "42",
        userId: "user",
        externalUserId: "7",
      }),
    ).resolves.toMatchObject({
      connectedByOther: false,
      connectedElsewhere: { workspace: null },
    });
  });
  it("makes a proven namespace owner the workspace owner", async () => {
    const { run, tx } = harness({ exists: false, owner: true });
    await expect(run()).resolves.toEqual({ workspaceId: "w" });
    expect(tx.workspaceMember.upsert).toHaveBeenCalledOnce();
  });
  it("refuses a Maintainer before the first connection and writes nothing", async () => {
    const { run, prisma } = harness({ exists: false, owner: false });
    await expect(run()).rejects.toThrow("gitlab_namespace_owner_required");
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it("gives no role when the workspace already exists", async () => {
    const { run, tx } = harness({ exists: true, owner: true });
    await expect(run()).resolves.toEqual({ workspaceId: "w" });
    expect(tx.workspaceMember.upsert).not.toHaveBeenCalled();
  });
  it("refreshes the namespace avatar when GitLab reports one or removes it", async () => {
    for (const avatarUrl of ["https://gitlab.com/team.png", null]) {
      const { run, tx } = harness({ exists: true, owner: false, avatarUrl });
      await run();
      expect(tx.workspace.update).toHaveBeenCalledWith({
        where: { id: "w" },
        data: { gitLabNamespaceAvatarUrl: avatarUrl },
      });
    }
  });
  it("keeps the existing avatar when GitLab omits its optional field", async () => {
    const { run, tx } = harness({ exists: true, owner: false });
    await run();
    expect(tx.workspace.update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          gitLabNamespaceAvatarUrl: expect.anything(),
        }),
      }),
    );
    expect(tx.workspace.update).toHaveBeenCalledTimes(1);
  });
});
