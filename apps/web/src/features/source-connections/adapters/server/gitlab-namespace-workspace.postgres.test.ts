import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPrismaClient,
  type PrismaClient,
} from "@reviewrouter/platform-db";
import type { GitLabConnectionLease } from "@reviewrouter/features-auth/gitlab-connection";
import { ensureGitLabNamespaceWorkspace } from "./gitlab-namespace-workspace";

const databaseUrl = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
describe.skipIf(!databaseUrl)(
  "first GitLab namespace connection on PostgreSQL",
  () => {
    const prefix = `gitlab-namespace-${randomUUID()}`;
    const namespaceId = String(
      Number.parseInt(randomUUID().replaceAll("-", "").slice(0, 12), 16),
    );
    const slug = `gl-${namespaceId}`;
    const siblingNamespaceId = (offset: number) =>
      String(Number(namespaceId) + offset);
    let prisma: PrismaClient;

    beforeAll(async () => {
      const url = new URL(databaseUrl!);
      if (
        !/test|e2e/u.test(url.pathname) ||
        !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
      )
        throw new Error("gitlab_namespace_test_database_must_be_disposable");
      prisma = createPrismaClient({ databaseUrl: databaseUrl!, poolMax: 4 });
    });
    afterAll(async () => {
      await prisma?.workspace.deleteMany({
        where: {
          slug: {
            in: [
              slug,
              `gl-${siblingNamespaceId(10)}`,
              `gl-${siblingNamespaceId(20)}`,
            ],
          },
        },
      });
      await prisma?.gitLabUserAuthorization.deleteMany({
        where: { id: { startsWith: prefix } },
      });
      await prisma?.user.deleteMany({ where: { id: { startsWith: prefix } } });
      await prisma?.$disconnect();
    });

    async function connectingOwner(index: number) {
      const id = `${prefix}-${index}`;
      const now = new Date();
      await prisma.user.create({ data: { id } });
      await prisma.gitLabUserAuthorization.create({
        data: {
          id,
          userId: id,
          sourceBaseUrl: "https://gitlab.com",
          clientId: "client",
          externalUserId: String(Number(namespaceId) + index),
          login: id,
          scope: "api",
          revision: 1,
          status: "active",
          encryptedAccessToken: "synthetic",
          encryptedRefreshToken: "synthetic",
          accessTokenExpiresAt: new Date(now.getTime() + 3_600_000),
          createdAt: now,
          updatedAt: now,
        },
      });
      return {
        userId: id,
        authorizationId: id,
        revision: 1,
        externalUserId: String(Number(namespaceId) + index),
      } as GitLabConnectionLease;
    }

    it.each([
      ["group", 10],
      ["user", 20],
    ] as const)(
      "requires the %s namespace owner for first connection and grants no role on reuse",
      async (kind, offset) => {
        const owner = await connectingOwner(offset);
        const maintainer = await connectingOwner(offset + 1);
        const rootId = siblingNamespaceId(offset);
        let avatarUrl: string | null | undefined =
          "https://gitlab.com/root.png";
        const gateway = {
          resolveProjectRootNamespace: async () => ({
            id: rootId,
            name: "Test namespace",
            kind,
            ownerUserId: kind === "user" ? owner.externalUserId : null,
            avatarUrl,
          }),
          isRootNamespaceOwner: async (input: { externalUserId: string }) =>
            input.externalUserId === owner.externalUserId,
        };
        const connect = (lease: GitLabConnectionLease, projectId: string) =>
          ensureGitLabNamespaceWorkspace(prisma, gateway, {
            sourceBaseUrl: "https://gitlab.com",
            projectId,
            lease,
          });
        await expect(connect(maintainer, "2")).rejects.toThrow(
          "gitlab_namespace_owner_required",
        );
        const rootSlug = `gl-${rootId}`;
        expect(
          await prisma.workspace.findUnique({ where: { slug: rootSlug } }),
        ).toBeNull();

        const created = await connect(owner, "1");
        avatarUrl = undefined;
        await expect(connect(maintainer, "2")).resolves.toEqual(created);
        const workspace = await prisma.workspace.findUnique({
          where: { slug: rootSlug },
          select: {
            id: true,
            gitLabNamespaceAvatarUrl: true,
            members: { select: { userId: true, role: true } },
          },
        });
        expect(workspace).toEqual({
          id: created.workspaceId,
          gitLabNamespaceAvatarUrl: "https://gitlab.com/root.png",
          members: [{ userId: owner.userId, role: "owner" }],
        });
        avatarUrl = null;
        await connect(maintainer, "2");
        expect(
          (
            await prisma.workspace.findUniqueOrThrow({
              where: { slug: rootSlug },
              select: { gitLabNamespaceAvatarUrl: true },
            })
          ).gitLabNamespaceAvatarUrl,
        ).toBeNull();
      },
    );

    it("creates one workspace and one owner for two parallel owners", async () => {
      const leases = [await connectingOwner(1), await connectingOwner(2)];
      // Both requests see no workspace before either may create it.
      let waiting = 0;
      let open!: () => void;
      const bothProven = new Promise<void>((resolve) => (open = resolve));
      const gateway = {
        resolveProjectRootNamespace: async () => ({
          id: namespaceId,
          name: "Team",
          kind: "group" as const,
          ownerUserId: null,
        }),
        isRootNamespaceOwner: async () => {
          if (++waiting === leases.length) open();
          await bothProven;
          return true;
        },
      };
      const results = await Promise.all(
        leases.map((lease, index) =>
          ensureGitLabNamespaceWorkspace(prisma, gateway, {
            sourceBaseUrl: "https://gitlab.com",
            projectId: String(index + 1),
            lease,
          }),
        ),
      );
      const workspaces = await prisma.workspace.findMany({
        where: { slug },
        select: { id: true, members: { select: { role: true } } },
      });
      expect(workspaces).toEqual([
        { id: results[0]!.workspaceId, members: [{ role: "owner" }] },
      ]);
      expect(results[1]).toEqual(results[0]);
    });
  },
);
