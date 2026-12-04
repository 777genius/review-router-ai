import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { GitHubConnectionActor } from "../domain/github-connection";
import type { GitHubConnectionDependencies } from "../application/ports/github-connection-port";
import { beginGitHubConnection } from "../application/use-cases/begin-github-connection";
import { completeGitHubConnection } from "../application/use-cases/complete-github-connection";
import { disconnectGitHubConnection } from "../application/use-cases/disconnect-github-connection";
import {
  getValidGitHubUserAccessToken,
  revokeGitHubUserAuthorization,
} from "../infrastructure/github/github-user-authorization";
import {
  readGitHubUserAuthorizationTokenSnapshot,
  applyGitHubUserAuthorizationTokenCheckInTransaction,
} from "../infrastructure/github/github-user-authorization-token-check";
import { decryptServerToken } from "../infrastructure/github/token-crypto";
import { consentDigest } from "../infrastructure/prisma/github-connection-records";
import { createConnectionTestDatabase } from "./github-connection-postgres-fixture";
import {
  connectionTestEnvironment as env,
  createConnectionOAuthFixture,
} from "./github-connection-oauth-fixture";

const adminUrl = process.env.AUTH_TEST_POSTGRES_ADMIN_URL;
if (process.env.GITHUB_AUTH_REQUIRE_POSTGRES === "1" && !adminUrl)
  throw new Error("github_consent_disposable_postgres_required");

describe.skipIf(!adminUrl)(
  "explicit GitHub consent with public OAuth and real PostgreSQL",
  () => {
    let database: Awaited<ReturnType<typeof createConnectionTestDatabase>>;
    let provider: Awaited<ReturnType<typeof createConnectionOAuthFixture>>;
    let actor: GitHubConnectionActor;
    let current: GitHubConnectionActor | null;
    let dependencies: GitHubConnectionDependencies;
    beforeAll(async () => {
      if (!adminUrl) throw new Error("disposable_postgres_required");
      database = await createConnectionTestDatabase(adminUrl);
    });
    beforeEach(async () => {
      await database.reset();
      actor = await database.owner();
      current = actor;
      provider = await createConnectionOAuthFixture();
      dependencies = {
        configuration: provider.configuration,
        oauth: provider.client,
        store: database.store,
        principals: {
          async read() {
            return current;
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
      provider.authorize(await beginGitHubConnection(revision, dependencies));
    const authorization = () =>
      database.prisma.gitHubUserAuthorization.findUniqueOrThrow({
        where: {
          userId_appSlug: {
            userId: actor.userId,
            appSlug: env.GITHUB_APP_SLUG,
          },
        },
      });

    it("connects the verified native account without changing sign-in ownership, session, workspace or App selection", async () => {
      const before = await database.identitySnapshot();
      const input = await authorize();
      const pending =
        await database.prisma.gitHubConnectionIntent.findUniqueOrThrow({
          where: { stateDigest: consentDigest(input.state) },
        });
      expect(pending.encryptedVerifier).not.toBeNull();
      expect(pending.encryptedVerifier).not.toMatch(/^[A-Za-z0-9_-]{43}$/u);
      expect(await completeGitHubConnection(input, dependencies)).toEqual({
        outcome: "connected",
        actor,
      });
      const row = await authorization();
      expect(row).toMatchObject({
        userId: actor.userId,
        githubUserId: 123n,
        githubLogin: "consent-owner",
        revision: 0,
        revokedAt: null,
      });
      const accessToken = decryptServerToken(row.encryptedAccessToken, env);
      expect(accessToken).toMatch(/^TEST_access_/u);
      expect(row.encryptedAccessToken).not.toBe(accessToken);
      expect(
        await getValidGitHubUserAccessToken({
          prisma: database.prisma,
          userId: actor.userId,
          env,
        }),
      ).toMatchObject({ status: "ready", accessToken, refreshed: false });
      expect(provider.calls).toEqual({ token: 1, user: 1 });
      expect(await database.identitySnapshot()).toBe(before);
      expect(
        await database.store.read(actor.userId, env.GITHUB_APP_SLUG),
      ).toEqual({ revision: 0, state: "connected", login: "consent-owner" });
      expect(
        await database.prisma.gitHubConnectionIntent.findUniqueOrThrow({
          where: { stateDigest: pending.stateDigest },
        }),
      ).toMatchObject({ status: "completed", encryptedVerifier: null });
    });

    it("binds consent and logout to the actual persisted central session generation", async () => {
      const issued = await database.prisma.authSession.findFirstOrThrow({
        where: { userId: actor.userId },
        select: { id: true },
      });
      expect(issued.id).toMatch(/^c[0-9a-z]{24}$/u);
      current = { userId: actor.userId, sessionId: issued.id };
      await expect(authorize()).rejects.toMatchObject({
        code: "sign-in-required",
      });
      const centralActor = {
        ...actor,
        sessionId: issued.id,
        centralAuthorityValid: () => true,
      };
      current = centralActor;
      const before = await database.identitySnapshot();
      const input = await authorize();
      const pending =
        await database.prisma.gitHubConnectionIntent.findUniqueOrThrow({
          where: { stateDigest: consentDigest(input.state) },
        });
      expect(pending.sessionDigest).toBe(consentDigest(issued.id));

      current = { ...actor, sessionId: randomUUID() };
      await expect(
        completeGitHubConnection(input, dependencies),
      ).rejects.toMatchObject({ code: "intent-unavailable" });
      current = centralActor;
      expect(await completeGitHubConnection(input, dependencies)).toEqual({
        outcome: "connected",
        actor: centralActor,
      });
      const grant = await authorization();
      const reconnect = await authorize(grant.revision);
      await database.store.cancelSession(issued.id);
      const fence =
        await database.prisma.gitHubConsentSessionFence.findUniqueOrThrow({
          where: { sessionDigest: consentDigest(issued.id) },
        });
      expect(fence.closedAt).toBeInstanceOf(Date);
      const cancelled =
        await database.prisma.gitHubConnectionIntent.findUniqueOrThrow({
          where: { stateDigest: consentDigest(reconnect.state) },
        });
      expect(cancelled).toMatchObject({
        status: "cancelled",
        encryptedVerifier: null,
      });
      await expect(
        completeGitHubConnection(reconnect, dependencies),
      ).rejects.toMatchObject({ code: "sign-in-required" });
      await expect(
        beginGitHubConnection(grant.revision, dependencies),
      ).rejects.toMatchObject({ code: "sign-in-required" });
      expect(await authorization()).toEqual(grant);
      expect(await database.identitySnapshot()).toBe(before);
      expect(provider.calls).toEqual({ token: 1, user: 1 });
    });

    it("requires reconnect inside the token reader margin only when the grant cannot refresh", async () => {
      await completeGitHubConnection(await authorize(), dependencies);
      const original = await authorization();
      const identities = await database.identitySnapshot();
      const now = Date.now();
      const clock = vi.spyOn(Date, "now").mockReturnValue(now);
      try {
        for (const { remainingMilliseconds, state } of [
          { remainingMilliseconds: null, state: "connected" },
          { remainingMilliseconds: 300_001, state: "connected" },
          { remainingMilliseconds: 300_000, state: "reconnect-required" },
          { remainingMilliseconds: 120_000, state: "reconnect-required" },
          { remainingMilliseconds: 0, state: "reconnect-required" },
        ] as const) {
          const row = await database.prisma.gitHubUserAuthorization.update({
            where: { id: original.id },
            data: {
              accessTokenExpiresAt:
                remainingMilliseconds === null
                  ? null
                  : new Date(now + remainingMilliseconds),
              encryptedRefreshToken: null,
              refreshTokenExpiresAt: null,
            },
          });
          await expect(
            database.store.read(actor.userId, env.GITHUB_APP_SLUG),
          ).resolves.toEqual({
            revision: original.revision,
            state,
            login: "consent-owner",
          });
          expect(await authorization()).toEqual(row);
        }
        await database.prisma.gitHubUserAuthorization.update({
          where: { id: original.id },
          data: {
            accessTokenExpiresAt: new Date(now + 120_000),
            encryptedRefreshToken: original.encryptedRefreshToken,
            refreshTokenExpiresAt: original.refreshTokenExpiresAt,
          },
        });
        await expect(
          database.store.read(actor.userId, env.GITHUB_APP_SLUG),
        ).resolves.toMatchObject({ state: "connected" });
        await database.prisma.gitHubUserAuthorization.update({
          where: { id: original.id },
          data: { refreshTokenExpiresAt: new Date(now) },
        });
        await expect(
          database.store.read(actor.userId, env.GITHUB_APP_SLUG),
        ).resolves.toMatchObject({ state: "reconnect-required" });
        expect(await database.identitySnapshot()).toBe(identities);
        expect(provider.calls).toEqual({ token: 1, user: 1 });
      } finally {
        clock.mockRestore();
      }
    });

    it("declining a reconnect consumes only its intent and retains the old grant and identity", async () => {
      await completeGitHubConnection(await authorize(), dependencies);
      const original = await authorization(),
        identities = await database.identitySnapshot();
      const input = await authorize(original.revision);
      expect(
        await completeGitHubConnection(
          { state: input.state, result: { kind: "declined" } },
          dependencies,
        ),
      ).toEqual({ outcome: "declined", actor });
      expect(await authorization()).toEqual(original);
      expect(await database.identitySnapshot()).toBe(identities);
      expect(provider.calls.token).toBe(1);
      await expect(
        completeGitHubConnection(input, dependencies),
      ).rejects.toMatchObject({ code: "intent-unavailable" });
    });

    it("claims a duplicate callback only once before the one-use code reaches the provider", async () => {
      const input = await authorize();
      const results = await Promise.allSettled([
        completeGitHubConnection(input, dependencies),
        completeGitHubConnection(input, dependencies),
      ]);
      expect(
        results.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(1);
      expect(
        results.filter((result) => result.status === "rejected"),
      ).toHaveLength(1);
      expect(provider.calls).toEqual({ token: 1, user: 1 });
      expect(await database.prisma.gitHubUserAuthorization.count()).toBe(1);
    });

    it("refuses a swapped browser generation and an unknown state without consuming the genuine intent", async () => {
      const input = await authorize();
      current = { ...actor, sessionId: randomUUID() };
      await expect(
        completeGitHubConnection(input, dependencies),
      ).rejects.toMatchObject({ code: "intent-unavailable" });
      current = actor;
      await expect(
        completeGitHubConnection(
          { ...input, state: "a".repeat(43) },
          dependencies,
        ),
      ).rejects.toMatchObject({ code: "intent-unavailable" });
      expect(provider.calls.token).toBe(0);
      expect(
        (await completeGitHubConnection(input, dependencies)).outcome,
      ).toBe("connected");
    });

    it("rejects a mismatched authorization issuer through the pinned public OAuth client", async () => {
      const input = await authorize();
      await expect(
        completeGitHubConnection(
          {
            ...input,
            result: {
              ...input.result,
              issuer: "https://other-issuer.example.test",
            },
          },
          dependencies,
        ),
      ).rejects.toMatchObject({ code: "provider-unavailable" });
      expect(provider.calls.token).toBe(0);
      expect(await database.prisma.gitHubUserAuthorization.count()).toBe(0);
    });

    it("does not adopt an existing native identity owner despite a successful provider exchange", async () => {
      const retained = await database.prisma.user.create({
        data: { githubUserId: 123n, githubLogin: "consent-owner" },
      });
      await database.prisma.userExternalIdentity.create({
        data: {
          provider: "github",
          externalUserId: "123",
          login: "consent-owner",
          userId: retained.id,
        },
      });
      const before = await database.identitySnapshot();
      await expect(
        completeGitHubConnection(await authorize(), dependencies),
      ).rejects.toMatchObject({ code: "owner-conflict" });
      expect(provider.calls.token).toBe(1);
      expect(await database.prisma.gitHubUserAuthorization.count()).toBe(0);
      expect(await database.identitySnapshot()).toBe(before);
    });

    it("reports a retained owner mismatch without exposing or silently relabeling its grant", async () => {
      await completeGitHubConnection(await authorize(), dependencies);
      const original = await authorization();
      await database.prisma.user.update({
        where: { id: actor.userId },
        data: { githubUserId: 456n, githubLogin: "retained-owner" },
      });
      const before = await database.identitySnapshot();
      await expect(
        database.store.read(actor.userId, provider.configuration.appSlug),
      ).resolves.toEqual({
        revision: original.revision,
        state: "conflict",
        login: null,
      });
      await expect(
        beginGitHubConnection(original.revision, dependencies),
      ).rejects.toMatchObject({ code: "owner-conflict" });
      expect(await authorization()).toEqual(original);
      expect(await database.identitySnapshot()).toBe(before);
    });

    it("refuses changed principal authority after provider IO instead of publishing its credentials", async () => {
      const input = await authorize(),
        pause = provider.pauseExchange();
      const pending = completeGitHubConnection(input, dependencies);
      void pending.catch(() => undefined);
      try {
        await expect
          .poll(pause.hasEntered, { timeout: 2_000, interval: 10 })
          .toBe(true);
        current = { ...actor, sessionId: randomUUID() };
        pause.release();
        await expect(pending).rejects.toMatchObject({
          code: "sign-in-required",
        });
        expect(await database.prisma.gitHubUserAuthorization.count()).toBe(0);
      } finally {
        pause.release();
        await Promise.allSettled([pending]);
      }
    });

    it("keeps a durable disconnect revision against a late callback, then permits a new explicit reconnect", async () => {
      await completeGitHubConnection(await authorize(), dependencies);
      const original = await authorization(),
        before = await database.identitySnapshot();
      const input = await authorize(original.revision),
        pause = provider.pauseExchange();
      const pending = completeGitHubConnection(input, dependencies);
      void pending.catch(() => undefined);
      try {
        await expect
          .poll(pause.hasEntered, { timeout: 2_000, interval: 10 })
          .toBe(true);
        await disconnectGitHubConnection(original.revision, dependencies);
        const tombstone = await authorization();
        expect(tombstone.revokedAt).not.toBeNull();
        expect(tombstone.revision).toBe(original.revision + 1);
        pause.release();
        await expect(pending).rejects.toMatchObject({
          code: "connection-changed",
        });
        expect(await authorization()).toEqual(tombstone);
        expect(await database.identitySnapshot()).toBe(before);
        await expect(
          beginGitHubConnection(original.revision, dependencies),
        ).rejects.toMatchObject({ code: "connection-changed" });
        expect(
          (
            await completeGitHubConnection(
              await authorize(tombstone.revision),
              dependencies,
            )
          ).outcome,
        ).toBe("connected");
        expect(await authorization()).toMatchObject({
          revision: tombstone.revision + 1,
          revokedAt: null,
        });
        expect(await database.identitySnapshot()).toBe(before);
      } finally {
        pause.release();
        await Promise.allSettled([pending]);
      }
    });

    it("does not let an in-flight rotating refresh recreate a disconnected grant", async () => {
      await completeGitHubConnection(await authorize(), dependencies);
      await database.prisma.gitHubUserAuthorization.updateMany({
        data: { accessTokenExpiresAt: new Date(Date.now() - 1_000) },
      });
      const pause = provider.pauseExchange();
      const pending = getValidGitHubUserAccessToken({
        prisma: database.prisma,
        userId: actor.userId,
        env,
        fetch: provider.refreshTransport,
      });
      void pending.catch(() => undefined);
      try {
        await expect
          .poll(pause.hasEntered, { timeout: 2_000, interval: 10 })
          .toBe(true);
        const claimed = await authorization();
        expect(claimed.refreshAttemptId).not.toBeNull();
        await disconnectGitHubConnection(claimed.revision, dependencies);
        const tombstone = await authorization();
        pause.release();
        await expect(pending).resolves.toMatchObject({ status: "revoked" });
        expect(await authorization()).toEqual(tombstone);
      } finally {
        pause.release();
        await Promise.allSettled([pending]);
      }
    });

    it("sign-out refuses an in-flight consent completion without disconnecting the user's separate grant", async () => {
      await completeGitHubConnection(await authorize(), dependencies);
      const original = await authorization();
      const input = await authorize(original.revision);
      const before = await database.identitySnapshot();
      const pause = provider.pauseExchange();
      const pending = completeGitHubConnection(input, dependencies);
      void pending.catch(() => undefined);
      try {
        await expect
          .poll(pause.hasEntered, { timeout: 2_000, interval: 10 })
          .toBe(true);
        await database.store.cancelSession(actor.sessionId);
        pause.release();
        await expect(pending).rejects.toMatchObject({
          code: "sign-in-required",
        });
        expect(await authorization()).toEqual(original);
        expect(await database.identitySnapshot()).toBe(before);
        expect(provider.calls.token).toBe(2);
      } finally {
        pause.release();
        await Promise.allSettled([pending]);
      }
    });

    it("rolls back failed grant persistence and consumes the callback without mutating identity facts", async () => {
      const before = await database.identitySnapshot();
      await database.sql
        .query(`CREATE FUNCTION reject_consent_grant() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'TEST grant persistence failure'; END $$;
      CREATE TRIGGER reject_consent_grant BEFORE INSERT ON "GitHubUserAuthorization"
        FOR EACH ROW EXECUTE FUNCTION reject_consent_grant()`);
      try {
        const input = await authorize();
        await expect(
          completeGitHubConnection(input, dependencies),
        ).rejects.toThrow();
        expect(await database.prisma.gitHubUserAuthorization.count()).toBe(0);
        expect(await database.identitySnapshot()).toBe(before);
        expect(
          await database.prisma.gitHubConnectionIntent.findUniqueOrThrow({
            where: { stateDigest: consentDigest(input.state) },
          }),
        ).toMatchObject({ status: "cancelled", encryptedVerifier: null });
      } finally {
        await database.sql.query(
          'DROP TRIGGER reject_consent_grant ON "GitHubUserAuthorization"; DROP FUNCTION reject_consent_grant()',
        );
      }
    });

    it("reconciles revocation for a non-expiring GitHub App user token", async () => {
      await completeGitHubConnection(await authorize(), dependencies);
      const original = await authorization();
      await database.prisma.gitHubUserAuthorization.update({
        where: { id: original.id },
        data: {
          accessTokenExpiresAt: null,
          encryptedRefreshToken: null,
          refreshTokenExpiresAt: null,
        },
      });
      const observed = await readGitHubUserAuthorizationTokenSnapshot(
        database.prisma,
        123n,
        env.GITHUB_APP_SLUG,
      );
      expect(observed).not.toBeNull();
      if (observed === null)
        throw new Error("non_expiring_grant_snapshot_required");
      expect(observed).toMatchObject({
        accessTokenExpiresAt: null,
        eligible: true,
      });
      expect(
        await database.prisma.$transaction((tx) =>
          applyGitHubUserAuthorizationTokenCheckInTransaction(
            tx,
            observed,
            "valid",
          ),
        ),
      ).toBe(true);
      expect((await authorization()).revokedAt).toBeNull();
      expect(
        await database.prisma.$transaction((tx) =>
          applyGitHubUserAuthorizationTokenCheckInTransaction(
            tx,
            observed,
            "invalid",
          ),
        ),
      ).toBe(true);
      expect(
        await database.store.read(actor.userId, env.GITHUB_APP_SLUG),
      ).toMatchObject({ state: "reconnect-required" });
      expect((await authorization()).revokedAt).not.toBeNull();
    });

    it("finds provider revocation by the SCM grant while leaving the User's native sign-in field absent", async () => {
      await completeGitHubConnection(await authorize(), dependencies);
      const before = await database.identitySnapshot();
      expect(
        (
          await database.prisma.user.findUniqueOrThrow({
            where: { id: actor.userId },
          })
        ).githubUserId,
      ).toBeNull();
      const observed = await readGitHubUserAuthorizationTokenSnapshot(
        database.prisma,
        123n,
        env.GITHUB_APP_SLUG,
      );
      expect(observed).not.toBeNull();
      expect(observed?.eligible).toBe(true);
      if (observed === null) throw new Error("native_grant_snapshot_required");
      expect(
        await database.prisma.$transaction((tx) =>
          applyGitHubUserAuthorizationTokenCheckInTransaction(
            tx,
            observed,
            "invalid",
          ),
        ),
      ).toBe(true);
      expect(
        await database.store.read(actor.userId, env.GITHUB_APP_SLUG),
      ).toMatchObject({ state: "reconnect-required" });
      const revoked = await authorization();
      await completeGitHubConnection(
        await authorize(revoked.revision),
        dependencies,
      );
      expect(
        await revokeGitHubUserAuthorization({
          prisma: database.prisma,
          githubUserId: "123",
          env,
        }),
      ).toBe(true);
      expect((await authorization()).revokedAt).not.toBeNull();
      expect(await database.identitySnapshot()).toBe(before);
    });
  },
);
