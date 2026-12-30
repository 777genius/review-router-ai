import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaPersonalAccountOperations } from "@reviewrouter/features-provider-accounts/synchronization";
import { describe, expect, it } from "vitest";
import { createAccountsOverview } from "./accounts-overview";

// Full isolated fixture: RR_ACCOUNTS_DISPOSABLE_CLUSTER=1 node --import tsx
// scripts/check-accounts-web-role-pg17.mjs
// Requires a disposable loopback PostgreSQL 17 database migrated from the
// repository migrations, with the deployed runtimeGrantStatements ACL applied
// to reviewrouter_web. The owner URL is used only for isolated fixture setup.
// Set RR_ACCOUNTS_DISPOSABLE=1 and both RR_ACCOUNTS_*_PG_URL variables.
const database = process.env.RR_ACCOUNTS_WEB_ROLE_PG_URL;
const ownerDatabase = process.env.RR_ACCOUNTS_OWNER_PG_URL;
function assertDisposable(raw: string | undefined, role: string): string {
  if (!raw || process.env.RR_ACCOUNTS_DISPOSABLE !== "1")
    throw new Error("disposable_accounts_database_required");
  const url = new URL(raw);
  if (
    url.protocol !== "postgresql:" ||
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    url.username !== role ||
    url.password ||
    url.search ||
    url.hash ||
    !/^rr_accounts_test_[a-z0-9_]+$/.test(url.pathname.slice(1))
  )
    throw new Error("disposable_accounts_database_required");
  return raw;
}

function assertSameDatabase(owner: string, web: string): void {
  const a = new URL(owner);
  const b = new URL(web);
  if (
    a.hostname !== b.hostname ||
    (a.port || "5432") !== (b.port || "5432") ||
    a.pathname !== b.pathname
  )
    throw new Error("disposable_accounts_database_mismatch");
}

it("rejects owner and web connections to different databases", () => {
  const owner =
    "postgresql://postgres@127.0.0.1:55448/rr_accounts_test_example";
  expect(() =>
    assertSameDatabase(
      owner,
      "postgresql://reviewrouter_web@127.0.0.1:55448/rr_accounts_test_example",
    ),
  ).not.toThrow();
  expect(() =>
    assertSameDatabase(
      owner,
      "postgresql://reviewrouter_web@127.0.0.1:55449/rr_accounts_test_example",
    ),
  ).toThrow("disposable_accounts_database_mismatch");
  expect(() =>
    assertSameDatabase(
      owner,
      "postgresql://reviewrouter_web@127.0.0.1:55448/rr_accounts_test_other",
    ),
  ).toThrow("disposable_accounts_database_mismatch");
  expect(() =>
    assertSameDatabase(
      owner,
      "postgresql://reviewrouter_web@localhost:55448/rr_accounts_test_example",
    ),
  ).toThrow("disposable_accounts_database_mismatch");
});

describe.skipIf(!database && !ownerDatabase)(
  "GitLab workspace accounts with restricted web role",
  () => {
    it("returns an empty inventory without exposing an account owned by another workspace", async () => {
      const ownerUrl = assertDisposable(ownerDatabase, "postgres");
      const webUrl = assertDisposable(database, "reviewrouter_web");
      assertSameDatabase(ownerUrl, webUrl);
      const admin = new PrismaClient({
        adapter: new PrismaPg({
          connectionString: ownerUrl,
        }),
      });
      const web = new PrismaClient({
        adapter: new PrismaPg({
          connectionString: webUrl,
        }),
      });
      const prefix = `rr-accounts-${randomUUID()}`;
      const userId = `${prefix}-user`,
        gitlabWorkspaceId = `${prefix}-gitlab`,
        donorWorkspaceId = `${prefix}-donor`;
      try {
        await admin.user.create({ data: { id: userId } });
        await admin.workspace.create({
          data: {
            id: gitlabWorkspaceId,
            slug: gitlabWorkspaceId,
            name: "GitLab test",
            members: { create: { userId, role: "owner" } },
          },
        });
        await admin.workspace.create({
          data: {
            id: donorWorkspaceId,
            slug: donorWorkspaceId,
            name: "Other test",
            members: { create: { userId, role: "owner" } },
          },
        });
        await admin.gitLabInstallation.create({
          data: {
            id: `${prefix}-installation`,
            workspaceId: gitlabWorkspaceId,
            sourceBaseUrl: "https://gitlab.example.test",
            namespacePath: prefix,
            sourceKind: "project",
          },
        });
        await admin.providerAccountConnection.create({
          data: {
            id: `${prefix}-source`,
            ownerWorkspaceId: donorWorkspaceId,
            gatewayAccountRef: `${prefix}-account`,
            profileRef: "openai-codex-oauth-responses-v1",
            displayName: "test account",
            state: "active",
          },
        });
        const role = await web.$queryRaw<
          Array<{
            current_user: string;
            rolsuper: boolean;
            rolbypassrls: boolean;
          }>
        >`SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user`;
        expect(role).toEqual([
          {
            current_user: "reviewrouter_web",
            rolsuper: false,
            rolbypassrls: false,
          },
        ]);
        const overview = createAccountsOverview({
          prisma: web,
          cursorSecret: "disposable-test-only",
          gateway: {
            get: async () => {
              throw new Error("unexpected_gateway_read");
            },
          },
          profiles: [],
          authorize: async () => {
            const workspace = await web.workspace.findUnique({
              where: { id: gitlabWorkspaceId },
              select: {
                deletionState: true,
                personalOwnerUserId: true,
                members: { where: { userId }, select: { role: true } },
              },
            });
            if (
              !workspace ||
              workspace.deletionState !== "active" ||
              workspace.personalOwnerUserId !== null ||
              workspace.members.length !== 1
            )
              throw new Error("workspace_forbidden");
            return { userId, workspaceId: gitlabWorkspaceId };
          },
          visibleRepositoryIds: async () => null,
          ownerRef: () => "unused",
        });
        expect(await overview.list()).toEqual({
          status: "ok",
          value: { accounts: [], profiles: [], nextCursor: null },
        });
        expect(
          await new PrismaPersonalAccountOperations(web).listOwnedSources({
            actorUserId: userId,
            limit: 26,
          }),
        ).toEqual([]);
      } finally {
        await admin.providerAccountConnection.deleteMany({
          where: { id: `${prefix}-source` },
        });
        await admin.gitLabInstallation.deleteMany({
          where: { id: `${prefix}-installation` },
        });
        await admin.workspaceMember.deleteMany({ where: { userId } });
        await admin.workspace.deleteMany({
          where: { id: { in: [gitlabWorkspaceId, donorWorkspaceId] } },
        });
        await admin.user.deleteMany({ where: { id: userId } });
        await web.$disconnect();
        await admin.$disconnect();
      }
    });
  },
);
