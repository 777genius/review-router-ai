import { dotComInstances } from "./test-support/gitlab-instances";
import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@reviewrouter/platform-db";
import {
  ScmProvider,
  ScmRepositoryIdentityBindingStatus,
} from "@reviewrouter/features-review-run-control";
import { GitLabRepositoryIdentitySynchronizer } from "./gitlab-repository-identity-synchronization";

describe("GitLab inventory identity synchronization", () => {
  it("binds selected GitLab.com inventory through the fenced identity service", async () => {
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([
        {
          id: "r1",
          sourceBaseUrl: "https://gitlab.com",
          workspaceId: "w",
          externalRepositoryId: "42",
        },
        {
          id: "r2",
          sourceBaseUrl: "https://gitlab.com",
          workspaceId: "w",
          externalRepositoryId: "43",
        },
      ])
      .mockResolvedValueOnce([]);
    const identities = {
      resolveOrRegisterScmRepositoryIdentity: vi.fn().mockResolvedValue({
        identity: { scmRepositoryIdentityId: "identity", version: 2 },
      }),
      bindScmRepositoryIdentity: vi
        .fn()
        .mockResolvedValueOnce({
          status: ScmRepositoryIdentityBindingStatus.Conflict,
        })
        .mockResolvedValueOnce({
          status: ScmRepositoryIdentityBindingStatus.Bound,
        }),
    };
    const sync = new GitLabRepositoryIdentitySynchronizer(
      { repositoryConnection: { findMany } } as unknown as Pick<
        PrismaClient,
        "repositoryConnection"
      >,
      identities as never,
      dotComInstances(),
    );
    await expect(sync.synchronize(10)).resolves.toEqual({
      scanned: 2,
      bound: 1,
      failed: 1,
    });
    expect(findMany.mock.calls[0]![0]).toMatchObject({
      where: {
        provider: "gitlab",
        sourceBaseUrl: { in: ["https://gitlab.com"] },
        selected: true,
        archived: false,
        scmRepositoryIdentityId: null,
        gitlabInstallation: { status: "active" },
      },
    });
    expect(
      identities.resolveOrRegisterScmRepositoryIdentity,
    ).toHaveBeenCalledWith({
      provider: ScmProvider.GitLab,
      sourceBaseUrl: "https://gitlab.com",
      externalRepositoryId: "43",
    });
    expect(identities.bindScmRepositoryIdentity).toHaveBeenLastCalledWith({
      scmRepositoryIdentityId: "identity",
      expectedVersion: 2,
      workspaceId: "w",
      repositoryConnectionId: "r2",
    });
    await expect(sync.synchronize(10)).resolves.toEqual({
      scanned: 0,
      bound: 0,
      failed: 0,
    });
    expect(findMany.mock.calls[1]![0].where.id).toEqual({ gt: "r2" });
  });
  it("does not bind an invalid project ID", async () => {
    const resolve = vi.fn();
    const sync = new GitLabRepositoryIdentitySynchronizer(
      {
        repositoryConnection: {
          findMany: vi
            .fn()
            .mockResolvedValue([
              { id: "r", workspaceId: "w", externalRepositoryId: "../bad" },
            ]),
        },
      } as unknown as Pick<PrismaClient, "repositoryConnection">,
      { resolveOrRegisterScmRepositoryIdentity: resolve } as never,
      dotComInstances(),
    );
    await expect(sync.synchronize(10)).resolves.toEqual({
      scanned: 1,
      bound: 0,
      failed: 1,
    });
    expect(resolve).not.toHaveBeenCalled();
  });
});
