import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Agent, createServer } from "node:http";
import { Issuer } from "openid-client";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import {
  beginGitLabConnection,
  completeGitLabConnection,
  disconnectGitLabConnection,
  OpenIdGitLabConnectionOAuth,
  PrismaGitLabConnectionStore,
  withGitLabConnection,
  type GitLabConnectionConfiguration,
  type GitLabConnectionDependencies,
  type ScmConsentActor,
} from "../gitlab-connection";
import { PrismaUserRepository } from "../infrastructure/prisma/prisma-user-repository";
import { connectionTestEnvironment as env } from "./github-connection-oauth-fixture";
import { createConnectionTestDatabase } from "./github-connection-postgres-fixture";

const adminUrl = process.env.AUTH_TEST_POSTGRES_ADMIN_URL;
if (process.env.GITHUB_AUTH_REQUIRE_POSTGRES === "1" && !adminUrl) {
  throw new Error("gitlab_consent_disposable_postgres_required");
}

const configuration = {
  sourceBaseUrl: "https://gitlab.com" as const,
  clientId: "TEST_client",
  callbackUrl: "https://reviewrouter.example/api/connections/gitlab/callback",
};

async function createProvider(
  target: GitLabConnectionConfiguration = configuration,
  instance: { version?: string; isAdmin?: boolean } = {},
) {
  let challenge = "";
  let generation = 0;
  let refreshCalls = 0;
  let exchangeCalls = 0;
  let failRefresh = false;
  let authorizedScope = "read_api";
  let ownerId = 42;
  const server = createServer((request, response) => {
    void (async () => {
      const send = (value: unknown, status = 200) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(value));
      };
      if (request.method === "POST" && request.url === "/oauth/token") {
        let body = "";
        for await (const chunk of request) body += String(chunk);
        const form = new URLSearchParams(body);
        if (
          form.get("client_id") !== target.clientId ||
          form.get("client_secret") !== "TEST_secret"
        ) {
          return send({ error: "invalid_client" }, 401);
        }
        if (form.get("grant_type") === "authorization_code") {
          exchangeCalls++;
          if (
            form.get("code") !== "TEST_code" ||
            createHash("sha256")
              .update(form.get("code_verifier") ?? "")
              .digest("base64url") !== challenge
          ) {
            return send({ error: "invalid_grant" }, 400);
          }
        } else if (form.get("grant_type") === "refresh_token") {
          refreshCalls++;
          if (form.get("refresh_token") !== "TEST_refresh_" + generation) {
            return send({ error: "invalid_grant" }, 400);
          }
          if (failRefresh) {
            generation++;
            return send({ error: "temporarily_unavailable" }, 503);
          }
        } else {
          return send({ error: "unsupported_grant_type" }, 400);
        }
        generation++;
        return send({
          access_token: "TEST_access_" + generation,
          refresh_token: "TEST_refresh_" + generation,
          token_type: "bearer",
          expires_in: 7200,
        });
      }
      if (
        request.headers.authorization?.toLowerCase() !==
        "bearer test_access_" + generation
      ) {
        return send({ error: "unauthorized" }, 401);
      }
      if (request.url === "/oauth/token/info") {
        return send({
          resource_owner_id: ownerId,
          expires_in: 7200,
          scope: [authorizedScope],
          application: { uid: target.clientId },
        });
      }
      if (request.url === "/api/v4/user") {
        return send({
          id: ownerId,
          username: ownerId === 42 ? "test-user" : "user-" + ownerId,
          ...(instance.isAdmin ? { is_admin: true } : {}),
        });
      }
      if (request.url === "/api/v4/metadata") {
        return send({ version: instance.version ?? "19.7.0-ee" });
      }
      return send({}, 404);
    })().catch(() => response.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fixture");
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    oauth: new OpenIdGitLabConnectionOAuth(target, "TEST_secret", {
      agent: () => new Agent(),
      resourceOrigin: origin,
      issuer: new Issuer({
        issuer: origin,
        authorization_endpoint: origin + "/oauth/authorize",
        token_endpoint: origin + "/oauth/token",
      }),
    }),
    authorize(url: string, scope = "read_api") {
      const params = new URL(url).searchParams;
      challenge = params.get("code_challenge") ?? "";
      expect(params.get("scope")).toBe(scope);
      authorizedScope = scope;
      expect(params.get("code_challenge_method")).toBe("S256");
      return {
        state: params.get("state") ?? "",
        result: { kind: "code" as const, code: "TEST_code" },
      };
    },
    failNextRefresh() {
      failRefresh = true;
    },
    asGitLabUser(id: number) {
      ownerId = id;
    },
    calls: () => ({ exchangeCalls, refreshCalls }),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe.skipIf(!adminUrl)(
  "GitLab consent, custody and rotating refresh on PostgreSQL",
  () => {
    let database: Awaited<ReturnType<typeof createConnectionTestDatabase>>;
    let provider: Awaited<ReturnType<typeof createProvider>>;
    let actor: ScmConsentActor;
    let dependencies: GitLabConnectionDependencies;
    let store: PrismaGitLabConnectionStore;

    beforeAll(async () => {
      if (!adminUrl) throw new Error("disposable_postgres_required");
      database = await createConnectionTestDatabase(adminUrl);
      await database.sql.query(
        await readFile(
          new URL(
            "../../../../platform/db/prisma/migrations/000176_gitlab_account_connection/migration.sql",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      await database.sql.query(
        await readFile(
          new URL(
            "../../../../platform/db/prisma/migrations/000177_gitlab_setup_consent/migration.sql",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      await database.sql.query(
        await readFile(
          new URL(
            "../../../../platform/db/prisma/migrations/000178_gitlab_publisher_rotation/migration.sql",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      for (const name of [
        "000183_gitlab_webhook_create_fence",
        "000192_gitlab_webhook_readiness",
        "000193_gitlab_managed_review_branch",
        "000197_gitlab_managed_branch_update",
        "000184_gitlab_webhook_scope",
        "000185_gitlab_automation_custody",
        "000180_gitlab_publisher_custody",
        "000189_gitlab_publication_custody",
        "000191_gitlab_publisher_rotation_worker",
        "000199_gitlab_instance_scope",
        "000200_gitlab_instance_registry",
        "000203_gitlab_managed_branch_runner_tag",
        "000204_gitlab_automatic_app_registration",
      ]) {
        await database.sql.query(
          await readFile(
            new URL(
              `../../../../platform/db/prisma/migrations/${name}/migration.sql`,
              import.meta.url,
            ),
            "utf8",
          ),
        );
      }
    });
    beforeEach(async () => {
      await database.reset();
      actor = await database.owner();
      provider = await createProvider();
      store = new PrismaGitLabConnectionStore(database.prisma, env);
      dependencies = {
        configuration,
        oauth: provider.oauth,
        store,
        principals: {
          async read() {
            return actor;
          },
        },
      };
    });
    afterEach(async () => {
      await provider?.close();
    });
    afterAll(async () => {
      await database?.close();
    });

    const authorize = async (revision: number | null = null) =>
      provider.authorize(await beginGitLabConnection(revision, dependencies));
    const connect = async () =>
      completeGitLabConnection(await authorize(), dependencies);
    const row = () =>
      database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: {
          userId_sourceBaseUrl: {
            userId: actor.userId,
            sourceBaseUrl: configuration.sourceBaseUrl,
          },
        },
      });
    const expire = async () => {
      await database.prisma.gitLabUserAuthorization.update({
        where: { id: (await row()).id },
        data: { accessTokenExpiresAt: new Date(Date.now() - 1000) },
      });
    };

    it("upgrades only with explicit setup consent and keeps the scope through refresh", async () => {
      await connect();
      const before = await row();
      const oldLease = await store.lease(actor, configuration);
      if (oldLease.kind !== "ready") throw new Error("expected_ready_lease");
      const consent = provider.authorize(
        await beginGitLabConnection(before.revision, dependencies, "api"),
        "api",
      );
      expect(await completeGitLabConnection(consent, dependencies)).toEqual({
        outcome: "connected",
      });
      expect(await row()).toMatchObject({
        scope: "api",
        revision: before.revision + 1,
      });
      await expect(
        store.assertLease(actor, configuration, oldLease),
      ).rejects.toThrow("gitlab_connection_changed");
      expect(
        await withGitLabConnection(dependencies, async (lease) => lease.scope),
      ).toBe("api");
      await expire();
      expect(
        await withGitLabConnection(dependencies, async (lease) => lease.scope),
      ).toBe("api");
      expect(await row()).toMatchObject({ scope: "api", status: "active" });
    });

    it("does not grant setup authority when explicit upgrade is declined", async () => {
      await connect();
      const before = await row();
      const consent = provider.authorize(
        await beginGitLabConnection(before.revision, dependencies, "api"),
        "api",
      );
      await expect(
        completeGitLabConnection(
          { state: consent.state, result: { kind: "declined" } },
          dependencies,
        ),
      ).resolves.toEqual({ outcome: "declined" });
      expect(await row()).toEqual(before);
      expect(
        await withGitLabConnection(dependencies, async (lease) => lease.scope),
      ).toBe("read_api");
    });

    it("does not accept a grant under a different durable consent scope", async () => {
      await connect();
      const before = await row();
      const consent = provider.authorize(
        await beginGitLabConnection(before.revision, dependencies, "api"),
        "api",
      );
      const claim = await store.claim({
        actor,
        configuration,
        state: consent.state,
      });
      const grant = await provider.oauth.exchange({
        state: consent.state,
        code: "TEST_code",
        claim,
      });
      await expect(
        store.complete({ ...claim, scope: "read_api" }, grant),
      ).rejects.toThrow("gitlab_connection_intent_unavailable");
      expect(await row()).toEqual(before);
    });

    it("atomically fences managed project dispatch when the connection is disconnected", async () => {
      await connect();
      const before = await row();
      const consent = provider.authorize(
        await beginGitLabConnection(before.revision, dependencies, "api"),
        "api",
      );
      await completeGitLabConnection(consent, dependencies);
      const active = await row();
      const workspace = await database.prisma.workspace.findFirstOrThrow({
        where: { personalOwnerUserId: actor.userId },
        select: { id: true },
      });
      const attemptId = randomUUID();
      await database.prisma.gitLabProjectProvisioning.create({
        data: {
          id: attemptId,
          username: `reviewrouter_${attemptId.replaceAll("-", "")}`,
          userId: actor.userId,
          workspaceId: workspace.id,
          authorizationId: active.id,
          authorizationRevision: active.revision,
          projectId: "123",
          phase: "completed",
          accountId: "57",
          tokenId: "81",
        },
      });
      const inFlightId = randomUUID();
      await database.prisma.gitLabProjectProvisioning.create({
        data: {
          id: inFlightId,
          username: `reviewrouter_${inFlightId.replaceAll("-", "")}`,
          userId: actor.userId,
          workspaceId: workspace.id,
          authorizationId: active.id,
          authorizationRevision: active.revision,
          projectId: "124",
          phase: "token_pending",
          accountId: "58",
        },
      });
      const rotationId = randomUUID();
      await database.prisma.gitLabProjectProvisioning.create({
        data: {
          id: rotationId,
          username: `reviewrouter_${rotationId.replaceAll("-", "")}`,
          userId: actor.userId,
          workspaceId: workspace.id,
          authorizationId: active.id,
          authorizationRevision: active.revision,
          projectId: "125",
          phase: "rotation_file_pending",
          accountId: "59",
          tokenId: "82",
          rotationAttemptId: randomUUID(),
          replacementTokenId: "83",
        },
      });
      await disconnectGitLabConnection(active.revision, dependencies);
      expect(
        await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
          where: { id: inFlightId },
        }),
      ).toMatchObject({ phase: "repair_required" });
      expect(
        await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
          where: { id: rotationId },
        }),
      ).toMatchObject({
        phase: "repair_required",
        tokenId: "82",
        replacementTokenId: "83",
      });
      expect(await row()).toMatchObject({
        status: "revoked",
        encryptedAccessToken: null,
      });
      expect(
        await database.prisma.gitLabProjectProvisioning.findUniqueOrThrow({
          where: { id: attemptId },
        }),
      ).toMatchObject({ phase: "suspended" });
    });

    it("connects once, stores only encrypted credentials and preserves existing identity and SCM assets", async () => {
      const original = await database.identitySnapshot();
      const input = await authorize();
      const outcomes = await Promise.allSettled([
        completeGitLabConnection(input, dependencies),
        completeGitLabConnection(input, dependencies),
      ]);
      expect(outcomes.filter((value) => value.status === "fulfilled")).toEqual([
        { status: "fulfilled", value: { outcome: "connected" } },
      ]);
      expect(provider.calls()).toEqual({ exchangeCalls: 1, refreshCalls: 0 });
      const saved = await row();
      expect(saved).toMatchObject({
        status: "active",
        scope: "read_api",
        externalUserId: "42",
        revision: 0,
      });
      expect(saved.encryptedAccessToken).toMatch(/^v1:/u);
      expect(saved.encryptedRefreshToken).toMatch(/^v1:/u);
      expect(JSON.stringify(saved)).not.toContain("TEST_access_");
      expect(JSON.stringify(saved)).not.toContain("TEST_refresh_");
      expect(await database.identitySnapshot()).toEqual(original);
      expect(
        await withGitLabConnection(dependencies, async (lease) => ({
          id: lease.externalUserId,
          valid: lease.accessToken === "TEST_access_1",
        })),
      ).toEqual({ id: "42", valid: true });
    });

    it("keeps the prior grant when reconnect consent is declined or the session closes", async () => {
      await connect();
      const original = await row();
      const decline = await authorize(original.revision);
      expect(
        await completeGitLabConnection(
          {
            state: decline.state,
            result: { kind: "declined" },
          },
          dependencies,
        ),
      ).toEqual({ outcome: "declined" });
      expect(await row()).toEqual(original);
      const pending = await authorize(original.revision);
      await database.store.cancelSession(actor.sessionId);
      await expect(
        completeGitLabConnection(pending, dependencies),
      ).rejects.toThrow();
      expect(await row()).toEqual(original);
      expect(provider.calls().exchangeCalls).toBe(1);
    });

    it.each(["expired intent", "different signed-in user"] as const)(
      "preserves the active grant and installations after a callback with %s",
      async (scenario) => {
        await connect();
        const original = await row();
        const otherActor =
          scenario === "different signed-in user"
            ? await database.owner()
            : null;
        const assets = await database.identitySnapshot();
        const pending = await authorize(original.revision);
        const originalActor = actor;
        if (otherActor) {
          actor = otherActor;
        } else {
          const now = Date.now();
          expect(
            await database.prisma.gitLabConnectionIntent.updateMany({
              where: { userId: actor.userId, completedAt: null },
              data: {
                createdAt: new Date(now - 60_000),
                expiresAt: new Date(now - 1_000),
              },
            }),
          ).toEqual({ count: 1 });
        }
        await expect(
          completeGitLabConnection(pending, dependencies),
        ).rejects.toThrow("gitlab_connection_intent_unavailable");
        actor = originalActor;
        expect(await row()).toEqual(original);
        expect(await database.prisma.gitLabUserAuthorization.count()).toBe(1);
        expect(provider.calls().exchangeCalls).toBe(1);
        expect(await database.identitySnapshot()).toEqual(assets);
      },
    );

    it("claims one refresh, rejects a competing use and protects the new grant from old cleanup", async () => {
      await connect();
      await expire();
      const claim = await store.lease(actor, configuration);
      if (claim.kind !== "refresh") throw new Error("refresh_claim_required");
      await expect(store.lease(actor, configuration)).rejects.toThrow(
        "gitlab_connection_busy",
      );
      const grant = await provider.oauth.refresh(claim);
      await store.commitRefresh(actor, configuration, claim, grant);
      await store.failRefresh(claim);
      expect(await row()).toMatchObject({
        revision: 1,
        status: "active",
        refreshAttemptId: null,
      });
      expect(
        await withGitLabConnection(
          dependencies,
          async (lease) => lease.accessToken === "TEST_access_2",
        ),
      ).toBe(true);
      expect(provider.calls()).toEqual({ exchangeCalls: 1, refreshCalls: 1 });
    });

    it("lets a different GitLab user take over only after an explicit disconnect", async () => {
      await connect();
      const active = await row();
      provider.asGitLabUser(77);
      await expect(
        completeGitLabConnection(
          provider.authorize(
            await beginGitLabConnection(active.revision, dependencies),
          ),
          dependencies,
        ),
      ).rejects.toThrow("gitlab_connection_owner_conflict");
      expect(await row()).toMatchObject({ externalUserId: "42" });

      await disconnectGitLabConnection(active.revision, dependencies);
      const revoked = await row();
      await completeGitLabConnection(
        provider.authorize(
          await beginGitLabConnection(revoked.revision, dependencies),
        ),
        dependencies,
      );
      expect(await row()).toMatchObject({
        externalUserId: "77",
        status: "active",
      });
    });

    it("denies later catalogue use if native account ownership is established elsewhere", async () => {
      await connect();
      const native = await new PrismaUserRepository(
        database.prisma,
      ).upsertExternalIdentity({
        provider: "gitlab",
        externalUserId: "42",
        login: "test-user",
        primaryEmail: null,
        avatarUrl: null,
      });
      expect(native.userId).not.toBe(actor.userId);
      expect(await store.read(actor.userId, configuration)).toMatchObject({
        state: "conflict",
        login: null,
      });
      await expect(
        withGitLabConnection(dependencies, async () => true),
      ).rejects.toThrow("gitlab_connection_owner_conflict");
    });

    it("does not retry a potentially consumed refresh token after provider failure", async () => {
      await connect();
      await expire();
      provider.failNextRefresh();
      await expect(
        withGitLabConnection(dependencies, async () => true),
      ).rejects.toThrow();
      expect(await row()).toMatchObject({
        status: "reconnect-required",
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
      });
      await expect(
        withGitLabConnection(dependencies, async () => true),
      ).rejects.toThrow("gitlab_connection_reconnect_required");
      expect(provider.calls().refreshCalls).toBe(1);
    });

    it("disconnect prevents a previously claimed refresh from restoring credentials", async () => {
      await connect();
      await expire();
      const claim = await store.lease(actor, configuration);
      if (claim.kind !== "refresh") throw new Error("refresh_claim_required");
      const grant = await provider.oauth.refresh(claim);
      await disconnectGitLabConnection(claim.revision, dependencies);
      await expect(
        store.commitRefresh(actor, configuration, claim, grant),
      ).rejects.toThrow("gitlab_connection_changed");
      await store.failRefresh(claim);
      expect(await row()).toMatchObject({
        status: "revoked",
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
      });
    });

    describe("self-managed instance", () => {
      const instanceTarget = async (name: string, ownerUserId: string) => {
        const baseUrl = `https://${name}.example.test`;
        const id = createHash("sha256")
          .update(baseUrl)
          .digest("hex")
          .slice(0, 32);
        await database.prisma.gitLabInstance.create({
          data: { id, baseUrl, createdByUserId: ownerUserId },
        });
        const app = await database.prisma.gitLabInstanceApp.create({
          data: {
            instanceId: id,
            ownerUserId,
            clientId: `TEST_${name}`,
            encryptedClientSecret: "unused",
          },
        });
        return {
          sourceBaseUrl: baseUrl,
          clientId: app.clientId,
          callbackUrl: `https://reviewrouter.example/api/connections/gitlab/callback/i/${id}`,
          instanceAppId: app.id,
        };
      };
      const consent = async (
        target: GitLabConnectionConfiguration,
        instance: Parameters<typeof createProvider>[1] = {},
      ) => {
        await provider.close();
        provider = await createProvider(target, instance);
        const own: GitLabConnectionDependencies = {
          ...dependencies,
          configuration: target,
          oauth: provider.oauth,
        };
        const callback = provider.authorize(
          await beginGitLabConnection(null, own),
        );
        return { own, callback };
      };
      const isDefault = async (target: { instanceAppId: string }) =>
        (
          await database.prisma.gitLabInstanceApp.findUniqueOrThrow({
            where: { id: target.instanceAppId },
          })
        ).isInstanceDefault;

      it("refuses an intent of one instance on any other callback", async () => {
        const first = await instanceTarget("alpha", actor.userId);
        const second = await instanceTarget("beta", actor.userId);
        const { callback } = await consent(first);
        for (const other of [second, configuration]) {
          await expect(
            completeGitLabConnection(callback, {
              ...dependencies,
              configuration: other,
            }),
          ).rejects.toThrow("gitlab_connection_intent_unavailable");
        }
        expect(provider.calls().exchangeCalls).toBe(0);
      });

      it("never matches or changes a sign-in identity by the instance user id", async () => {
        const stranger = await database.owner();
        await database.prisma.userExternalIdentity.create({
          data: {
            userId: stranger.userId,
            provider: "gitlab",
            externalUserId: "42",
            login: "TEST_stranger",
          },
        });
        const identities = () =>
          database.prisma.userExternalIdentity.findMany({
            orderBy: { id: "asc" },
          });
        const before = await identities();
        const { own, callback } = await consent(
          await instanceTarget("alpha", actor.userId),
        );
        await expect(completeGitLabConnection(callback, own)).resolves.toEqual({
          outcome: "connected",
        });
        expect(await identities()).toEqual(before);
      });

      it("shares an app only after its owner consents as instance admin", async () => {
        const target = await instanceTarget("alpha", actor.userId);
        const first = await consent(target);
        await completeGitLabConnection(first.callback, first.own);
        expect(await isDefault(target)).toBe(false);

        const owner = actor;
        actor = await database.owner();
        const stranger = await consent(target);
        await expect(
          completeGitLabConnection(stranger.callback, stranger.own),
        ).rejects.toThrow("gitlab_connection_intent_unavailable");

        actor = owner;
        await database.prisma.gitLabUserAuthorization.deleteMany();
        const admin = await consent(target, { isAdmin: true });
        await completeGitLabConnection(admin.callback, admin.own);
        expect(await isDefault(target)).toBe(true);
      });

      it("keeps automatically registered admin apps personal after consent and reconnect", async () => {
        const target = await instanceTarget("automatic", actor.userId);
        await database.prisma.gitLabInstanceApp.update({
          where: { id: target.instanceAppId },
          data: { autoRegistered: true, expectedExternalUserId: "42" },
        });
        const first = await consent(target, { isAdmin: true });
        await completeGitLabConnection(first.callback, first.own);
        expect(await isDefault(target)).toBe(false);
        await database.prisma.gitLabUserAuthorization.deleteMany();
        const again = await consent(target, { isAdmin: true });
        await completeGitLabConnection(again.callback, again.own);
        expect(await isDefault(target)).toBe(false);
      });

      it("refuses consent by a different personal registration owner before activating a grant", async () => {
        const target = await instanceTarget("automatic", actor.userId);
        await database.prisma.gitLabInstanceApp.update({
          where: { id: target.instanceAppId },
          data: { autoRegistered: true, expectedExternalUserId: "43" },
        });
        const attempt = await consent(target, { isAdmin: true });
        await expect(
          completeGitLabConnection(attempt.callback, attempt.own),
        ).rejects.toThrow("gitlab_connection_intent_unavailable");
        expect(await database.prisma.gitLabUserAuthorization.count()).toBe(0);
        expect(await isDefault(target)).toBe(false);
      });

      it("refuses an instance older than 19.0", async () => {
        const { own, callback } = await consent(
          await instanceTarget("alpha", actor.userId),
          { version: "18.11.2-ee" },
        );
        await expect(completeGitLabConnection(callback, own)).rejects.toThrow(
          "gitlab_instance_version_unsupported",
        );
        expect(await database.prisma.gitLabUserAuthorization.count()).toBe(0);
      });
    });
  },
);
