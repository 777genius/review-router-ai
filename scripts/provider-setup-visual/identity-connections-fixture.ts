import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { join } from "node:path";
import type {
  GitHubConnectionIntent,
  GitHubUserAuthorization,
  PrismaClient,
} from "@prisma/client";
import type { Pool } from "pg";
import {
  linkExternalIdentity,
  PrismaUserRepository,
  PrismaWorkspaceMembershipRepository,
} from "../../packages/features/auth/src/index.js";
import {
  PrismaGitHubConnectionStore,
  type GitHubConnectionConfiguration,
} from "../../packages/features/auth/src/github-connection.js";

export const uiAppSlug = "reviewrouter-identity-ui-test";
export const uiClientId = "reviewrouter-identity-ui-client";
export const uiLongLogin = "w".repeat(39);
export const uiSessionCookie = "next-auth.session-token";
export const uiGitLabInstance = "https://gitlab.identity-ui.test";

export interface UiFixture {
  readonly userId: string;
  readonly sessionId: string;
  readonly sessionDigest: string;
  readonly cookie: string;
  readonly login: string;
  readonly configuration: GitHubConnectionConfiguration;
  readonly store: PrismaGitHubConnectionStore;
  assets(): Promise<string>;
  seedGrant(): Promise<void>;
  grant(): Promise<GitHubUserAuthorization>;
  intent(state: string): Promise<GitHubConnectionIntent>;
  assertLogoutCommitted(): Promise<void>;
  assertLogoutUncommitted(): Promise<void>;
}

/** Synthetic identities and grants, persisted through the real public adapters. */
export async function createUiFixture(input: {
  readonly root: string;
  readonly origin: string;
  readonly index: number;
  readonly provider: "github" | "gitlab";
  readonly prisma: PrismaClient;
  readonly sql: Pool;
  readonly authSecret: string;
  readonly encryptionKey: string;
}): Promise<UiFixture> {
  const externalUserId = String(810_000 + input.index);
  const githubUserId =
    input.provider === "github"
      ? externalUserId
      : String(820_000 + input.index);
  const login =
    input.provider === "github"
      ? "identity-ui-github-" + input.index
      : "identity-ui-<owner>&-" + input.index;
  const principal = await linkExternalIdentity(
    {
      ...(input.provider === "gitlab"
        ? { provider: "gitlab" as const, providerInstance: uiGitLabInstance }
        : { provider: "github" as const }),
      externalUserId,
      login,
      primaryEmail: null,
      avatarUrl: null,
    },
    {
      users: new PrismaUserRepository(input.prisma),
      memberships: new PrismaWorkspaceMembershipRepository(input.prisma),
    },
  );
  const workspace = await input.prisma.workspace.findUniqueOrThrow({
    where: { personalOwnerUserId: principal.userId },
  });
  const installation = await input.prisma.gitHubInstallation.create({
    data: {
      workspaceId: workspace.id,
      githubInstallationId: BigInt(830_000 + input.index),
      accountLogin: "identity-ui-organization-" + input.index,
      accountType: "Organization",
      repositorySelection: "selected",
    },
  });
  await input.prisma.repositoryConnection.create({
    data: {
      workspaceId: workspace.id,
      installationId: installation.id,
      externalRepositoryId: String(840_000 + input.index),
      githubRepositoryId: BigInt(840_000 + input.index),
      owner: installation.accountLogin,
      name: "retained-repository",
      fullName: installation.accountLogin + "/retained-repository",
      defaultBranch: "main",
      visibility: "private",
      selected: true,
    },
  });
  const sessionId = randomUUID();
  const sessionDigest = digest(sessionId);
  const configuration = {
    appSlug: uiAppSlug,
    clientId: uiClientId,
    callbackUrl: input.origin + "/api/connections/github/callback",
  };
  const store = new PrismaGitHubConnectionStore(input.prisma, {
    REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: input.encryptionKey,
  });
  const require = createRequire(join(input.root, "apps/web/package.json"));
  const { encode } = require("next-auth/jwt") as {
    encode(value: {
      readonly token: Record<string, unknown>;
      readonly secret: string;
      readonly maxAge: number;
    }): Promise<string>;
  };
  const cookie = await encode({
    secret: input.authSecret,
    maxAge: 600,
    token: {
      sub: principal.userId,
      name: login,
      email: null,
      picture: null,
      sourceProvider: input.provider,
      externalUserId,
      sourceLogin: login,
      sourceAvatarUrl: null,
      scmSessionId: sessionId,
      ...(input.provider === "github"
        ? { githubUserId, githubLogin: login, githubAvatarUrl: null }
        : {
            sourceInstance: uiGitLabInstance,
            gitlabUserId: externalUserId,
            gitlabLogin: login,
            gitlabAvatarUrl: null,
          }),
    },
  });
  const actor = { userId: principal.userId, sessionId };
  return {
    ...actor,
    sessionDigest,
    cookie,
    login,
    configuration,
    store,
    async assets() {
      const result = await input.sql.query<{ facts: string }>(
        "SELECT jsonb_build_object(" +
          "'user',(SELECT to_jsonb(u) FROM \"User\" u WHERE id=$1)," +
          '\'identities\',(SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM "UserExternalIdentity" i WHERE "userId"=$1),' +
          "'workspaces',(SELECT jsonb_agg(to_jsonb(w) ORDER BY id) FROM \"Workspace\" w WHERE id=$2)," +
          '\'members\',(SELECT jsonb_agg(to_jsonb(m) ORDER BY id) FROM "WorkspaceMember" m WHERE "workspaceId"=$2),' +
          '\'installations\',(SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM "GitHubInstallation" i WHERE "workspaceId"=$2),' +
          '\'repositories\',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM "RepositoryConnection" r WHERE "workspaceId"=$2)' +
          ")::text AS facts",
        [principal.userId, workspace.id],
      );
      assert.equal(result.rows.length, 1);
      return result.rows[0]!.facts;
    },
    async seedGrant() {
      const state = randomBytes(32).toString("base64url");
      const revision = (await store.read(principal.userId, uiAppSlug)).revision;
      await store.prepare({
        actor,
        configuration,
        expectedRevision: revision,
        start: {
          state,
          verifier: randomBytes(32).toString("base64url"),
          authorizationUrl: "https://github.com/login/oauth/authorize",
        },
      });
      const claim = await store.claim({ actor, configuration, state });
      await store.complete(claim, {
        githubUserId,
        login: uiLongLogin,
        accessToken: "controlled-ui-grant-" + randomBytes(24).toString("hex"),
        refreshToken: null,
        accessTokenExpiresAt: null,
        refreshTokenExpiresAt: null,
      });
    },
    grant: () =>
      input.prisma.gitHubUserAuthorization.findFirstOrThrow({
        where: { userId: principal.userId, appSlug: uiAppSlug },
      }),
    intent: (state) =>
      input.prisma.gitHubConnectionIntent.findUniqueOrThrow({
        where: { stateDigest: digest(state) },
      }),
    async assertLogoutCommitted() {
      const fence =
        await input.prisma.gitHubConsentSessionFence.findUniqueOrThrow({
          where: { sessionDigest },
        });
      assert.ok(fence.closedAt.getTime() <= Date.now());
      assert.equal(
        await input.prisma.gitHubConnectionIntent.count({
          where: { sessionDigest, status: { in: ["pending", "claimed"] } },
        }),
        0,
      );
    },
    async assertLogoutUncommitted() {
      assert.equal(
        await input.prisma.gitHubConsentSessionFence.count({
          where: { sessionDigest },
        }),
        0,
      );
    },
  };
}

function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
