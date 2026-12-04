import { randomBytes, randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { beginGitHubConnection } from "../application/use-cases/begin-github-connection";
import { completeGitHubConnection } from "../application/use-cases/complete-github-connection";
import type { GitHubConnectionDependencies } from "../application/ports/github-connection-port";
import { PrismaUserRepository } from "../infrastructure/prisma/prisma-user-repository";
import { PrismaInstallationWorkspaceOwnerGrant } from "../../../github-installations/src/infrastructure/prisma/prisma-installation-workspace-owner-grant";
import { consentDigest } from "../infrastructure/prisma/github-connection-records";
import { encryptServerToken } from "../infrastructure/github/token-crypto";
import {
  connectionTestEnvironment as env,
  connectionTestGate,
  createConnectionOAuthFixture,
} from "./github-connection-oauth-fixture";
import { createConnectionTestDatabase } from "./github-connection-postgres-fixture";
import { PrismaCentralLifecycleStore } from "../infrastructure/prisma/prisma-central-lifecycle-store";
import { PrismaCentralSessionStore } from "../infrastructure/prisma/prisma-central-session-store";
import { sessionFacts } from "../infrastructure/prisma/central-session-records";
import {
  centralAdmission,
  centralTestConsumerId,
} from "./central-session-postgres-fixture";
import {
  lifecycleEvent,
  lifecycleLockKey,
} from "./central-lifecycle-test-facts";

const adminUrl = process.env.AUTH_TEST_POSTGRES_ADMIN_URL;
if (process.env.GITHUB_AUTH_REQUIRE_POSTGRES === "1" && !adminUrl)
  throw new Error("github_consent_disposable_postgres_required");

describe.skipIf(!adminUrl)(
  "GitHub consent ownership and expiry interleavings",
  () => {
    let database: Awaited<ReturnType<typeof createConnectionTestDatabase>>;
    let provider: Awaited<ReturnType<typeof createConnectionOAuthFixture>>;
    let dependencies: GitHubConnectionDependencies;
    beforeAll(async () => {
      if (!adminUrl) throw new Error("disposable_postgres_required");
      database = await createConnectionTestDatabase(adminUrl);
    });
    beforeEach(async () => {
      await database.reset();
      const actor = await database.owner();
      provider = await createConnectionOAuthFixture();
      dependencies = {
        store: database.store,
        configuration: provider.configuration,
        oauth: provider.client,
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

    async function waiting(count: number, fragment: string): Promise<void> {
      await expect
        .poll(
          async () => {
            const rows = await database.sql.query<{ count: number }>(
              `SELECT count(*)::int AS count
        FROM pg_stat_activity WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE $2`,
              [database.name, "%" + fragment + "%"],
            );
            return rows.rows[0]?.count;
          },
          { timeout: 2_000, interval: 10 },
        )
        .toBe(count);
    }

    async function claimedCentralReconnect(centralAuthorityValid = () => true) {
      const currentActor = await dependencies.principals.read();
      if (!currentActor) throw new Error("actor_required");
      const issued = await database.prisma.authSession.findFirstOrThrow({
        where: { userId: currentActor.userId },
        include: { binding: { include: { user: true } } },
      });
      const actor = {
        userId: issued.userId,
        sessionId: issued.id,
        centralAuthorityValid,
      };
      dependencies = {
        ...dependencies,
        principals: {
          async read() {
            return actor;
          },
        },
      };
      await completeGitHubConnection(
        await provider.authorize(
          await beginGitHubConnection(null, dependencies),
        ),
        dependencies,
      );
      const original =
        await database.prisma.gitHubUserAuthorization.findFirstOrThrow();
      const input = await provider.authorize(
        await beginGitHubConnection(original.revision, dependencies),
      );
      const claim = await database.store.claim({
        actor,
        state: input.state,
        configuration: provider.configuration,
      });
      const grant = await provider.client.exchange({
        state: input.state,
        code: input.result.code,
        claim,
      });
      return { issued, actor, original, claim, grant };
    }

    it.each(["pending-lifecycle", "terminal-closure"] as const)(
      "keeps the prior SCM grant when %s commits before a central consent completion",
      async (denial) => {
        const { issued, original, claim, grant } =
          await claimedCentralReconnect();
        const event = lifecycleEvent(sessionFacts(issued), {
          accountRevision: issued.issuedAccountRevision + 1n,
          securityEpoch: issued.issuedSecurityEpoch + 1n,
        });
        const lifecycle = new PrismaCentralLifecycleStore(
          database.prisma,
          event,
        );
        const sessions = new PrismaCentralSessionStore(database.prisma, {
          consumerId: centralTestConsumerId,
        });
        const lock = await database.sql.connect();
        const attempts: Promise<unknown>[] = [];
        try {
          await lock.query("BEGIN");
          await lock.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
            [lifecycleLockKey(event)],
          );
          const denied =
            denial === "pending-lifecycle"
              ? lifecycle.receive(event)
              : sessions.recordClosureFence({
                  authorityId: event.authorityId,
                  authorityIncarnation: event.authorityIncarnation,
                  accountId: event.accountId,
                  closureRevision: event.accountRevision,
                  participantGeneration: event.attachmentGeneration,
                  manifestVersion: 1,
                });
          void denied.catch(() => undefined);
          attempts.push(denied);
          await waiting(1, "pg_advisory_xact_lock");
          const complete = database.store.complete(claim, grant);
          void complete.catch(() => undefined);
          attempts.push(complete);
          await waiting(2, "pg_advisory_xact_lock");
          await lock.query("COMMIT");
          await denied;
          await expect(complete).rejects.toMatchObject({
            code: "sign-in-required",
          });
          expect(
            await database.prisma.gitHubUserAuthorization.findFirstOrThrow(),
          ).toEqual(original);
          // Pending receipt alone denies, before status reconciliation revokes
          // AuthSession. Closure instead carries the durable terminal fence.
          const session = await database.prisma.authSession.findUniqueOrThrow({
            where: { id: issued.id },
          });
          expect(session.revokedAt === null).toBe(
            denial === "pending-lifecycle",
          );
        } finally {
          await lock.query("ROLLBACK");
          lock.release();
          await Promise.allSettled(attempts);
        }
      },
    );

    it("rolls back a central grant when its original live proof expires during a User lock wait", async () => {
      let proofClock = 0;
      const { actor, issued, original, claim, grant } =
        await claimedCentralReconnect(() => proofClock < 1);
      const lock = await database.sql.connect();
      let completion: Promise<void> | undefined;
      try {
        await lock.query("BEGIN");
        await lock.query('SELECT id FROM "User" WHERE id=$1 FOR UPDATE', [
          actor.userId,
        ]);
        completion = database.store.complete(claim, grant);
        void completion.catch(() => undefined);
        await waiting(1, 'FROM "User"');
        proofClock = 1;
        await lock.query("COMMIT");
        await expect(completion).rejects.toMatchObject({
          code: "sign-in-required",
        });
        expect(
          await database.prisma.gitHubUserAuthorization.findFirstOrThrow(),
        ).toEqual(original);
        expect(
          await database.prisma.authSession.findUniqueOrThrow({
            where: { id: issued.id },
          }),
        ).toMatchObject({ revokedAt: null, expiresAt: issued.expiresAt });
      } finally {
        await lock.query("ROLLBACK");
        lock.release();
        if (completion) await Promise.allSettled([completion]);
      }
    });

    it("retains the prior native SCM grant when owner adoption wins the shared lock", async () => {
      const nativeOwner = await new PrismaUserRepository(
        database.prisma,
      ).upsertExternalIdentity({
        provider: "github",
        externalUserId: "123",
        login: "consent-owner",
        primaryEmail: null,
        avatarUrl: null,
      });
      const actor = { userId: nativeOwner.userId, sessionId: randomUUID() };
      const native = {
        ...dependencies,
        principals: {
          async read() {
            return actor;
          },
        },
      };
      await completeGitHubConnection(
        await provider.authorize(await beginGitHubConnection(null, native)),
        native,
      );
      const original =
        await database.prisma.gitHubUserAuthorization.findFirstOrThrow({
          where: { userId: actor.userId },
        });
      const input = await provider.authorize(
        await beginGitHubConnection(original.revision, native),
      );
      const claim = await database.store.claim({
        actor,
        state: input.state,
        configuration: provider.configuration,
      });
      const grant = await provider.client.exchange({
        state: input.state,
        code: input.result.code,
        claim,
      });
      const sessions = new PrismaCentralSessionStore(database.prisma, {
        consumerId: centralTestConsumerId,
      });
      const reference = {
        intentDigest: randomBytes(32).toString("hex"),
        browserDigest: randomBytes(32).toString("hex"),
      };
      const expiresAt = new Date(Date.now() + 30_000);
      await sessions.beginAdoption({ ...reference, expiresAt });
      const proofStartedAt = new Date();
      await sessions.proveNativeAdoption({
        ...reference,
        githubUserId: "123",
        proofStartedAt,
        proofExpiresAt: expiresAt,
      });
      const admission = await centralAdmission(database.sql);
      const locked = connectionTestGate(),
        release = connectionTestGate();
      const attempts: Promise<unknown>[] = [];
      try {
        const adoption = sessions.withAdoption(
          admission,
          reference,
          async (transaction) => {
            await transaction.issueSession({
              userId: actor.userId,
              tokenDigest: randomBytes(32).toString("hex"),
              requestedExpiresAt: admission.sessionDeadline,
            });
            locked.open();
            await release.promise;
            return true;
          },
          () => true,
        );
        attempts.push(adoption);
        await Promise.race([locked.promise, adoption]);
        const completion = database.store.complete(claim, grant);
        void completion.catch(() => undefined);
        attempts.push(completion);
        await waiting(1, "pg_advisory_xact_lock");
        release.open();
        expect(await adoption).toBe(true);
        await expect(completion).rejects.toMatchObject({
          code: "sign-in-required",
        });
        expect(
          await database.prisma.centralAccountBinding.count({
            where: { userId: actor.userId },
          }),
        ).toBe(1);
        expect(
          await database.prisma.gitHubUserAuthorization.findUniqueOrThrow({
            where: { id: original.id },
          }),
        ).toEqual(original);
        expect(
          await database.prisma.gitHubConnectionIntent.findUniqueOrThrow({
            where: { stateDigest: claim.stateDigest },
          }),
        ).toMatchObject({ status: "claimed", completedAt: null });
      } finally {
        release.open();
        await Promise.allSettled(attempts);
      }
    });

    it.each(["consent", "sign-in"] as const)(
      "serializes a concurrent legacy sign-in with %s first, without adopting the SCM owner's identity",
      async (first) => {
        const actor = await dependencies.principals.read();
        if (!actor) throw new Error("actor_required");
        const originalUser = await database.prisma.user.findUniqueOrThrow({
          where: { id: actor.userId },
        });
        const before = await database.identitySnapshot();
        const input = await provider.authorize(
          await beginGitHubConnection(null, dependencies),
        );
        const connection = await database.sql.connect();
        const attempts: Promise<unknown>[] = [];
        const consent = () => completeGitHubConnection(input, dependencies);
        const signIn = () =>
          new PrismaUserRepository(database.prisma).upsertExternalIdentity({
            provider: "github",
            externalUserId: "123",
            login: "consent-owner",
            primaryEmail: null,
            avatarUrl: null,
          });
        try {
          await connection.query("BEGIN");
          await connection.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
            ['auth-external-identity-v1:["github","123"]'],
          );
          const start = (work: () => Promise<unknown>) => {
            const result = work();
            void result.catch(() => undefined);
            attempts.push(result);
          };
          start(first === "consent" ? consent : signIn);
          await waiting(1, "pg_advisory_xact_lock");
          start(first === "consent" ? signIn : consent);
          await waiting(2, "pg_advisory_xact_lock");
          await connection.query("COMMIT");
          const results = await Promise.allSettled(attempts);
          expect(results.map((result) => result.status)).toEqual([
            "fulfilled",
            "rejected",
          ]);
          expect(
            await database.prisma.user.findUniqueOrThrow({
              where: { id: actor.userId },
            }),
          ).toEqual(originalUser);
          expect(await database.prisma.centralAccountBinding.count()).toBe(1);
          expect(await database.prisma.authSession.count()).toBe(1);
          const owners = await database.sql.query<{
            userId: string;
          }>(`SELECT "userId" FROM "GitHubUserAuthorization" WHERE "githubUserId"=123
          UNION SELECT "userId" FROM "UserExternalIdentity" WHERE provider='github' AND "externalUserId"='123'`);
          expect(owners.rows).toHaveLength(1);
          if (first === "consent") {
            expect(owners.rows[0]?.userId).toBe(actor.userId);
            expect(await database.prisma.userExternalIdentity.count()).toBe(0);
            expect(await database.identitySnapshot()).toBe(before);
          } else {
            expect(owners.rows[0]?.userId).not.toBe(actor.userId);
            expect(await database.prisma.gitHubUserAuthorization.count()).toBe(
              0,
            );
          }
        } finally {
          await connection.query("ROLLBACK");
          connection.release();
          await Promise.allSettled(attempts);
        }
      },
    );

    it.each(["consent", "installation"] as const)(
      "serializes consent and installation enrollment with %s first, without creating a second native owner",
      async (first) => {
        const actor = await dependencies.principals.read();
        if (!actor) throw new Error("actor_required");
        const original = await database.identitySnapshot();
        const user = await database.prisma.user.findUniqueOrThrow({
          where: { id: actor.userId },
        });
        const input = await provider.authorize(
          await beginGitHubConnection(null, dependencies),
        );
        const lock = await database.sql.connect();
        const attempts: Promise<unknown>[] = [];
        const consent = () => completeGitHubConnection(input, dependencies);
        const installation = () =>
          new PrismaInstallationWorkspaceOwnerGrant(
            database.prisma,
          ).grantInstallationActorOwner({
            githubInstallationId: "1",
            githubUserId: "000123",
            githubLogin: "consent-owner",
          });
        try {
          await lock.query("BEGIN");
          await lock.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
            ['auth-external-identity-v1:["github","123"]'],
          );
          const start = (work: () => Promise<unknown>) => {
            const result = work();
            void result.catch(() => undefined);
            attempts.push(result);
          };
          start(first === "consent" ? consent : installation);
          await waiting(1, "pg_advisory_xact_lock");
          start(first === "consent" ? installation : consent);
          await waiting(2, "pg_advisory_xact_lock");
          await lock.query("COMMIT");
          const results = await Promise.allSettled(attempts);
          expect(results.map((result) => result.status)).toEqual([
            "fulfilled",
            "rejected",
          ]);
          expect(results[1]).toMatchObject({
            reason:
              first === "consent"
                ? { message: "external_identity_owner_conflict" }
                : { code: "owner-conflict" },
          });
          expect(
            await database.prisma.user.findUniqueOrThrow({
              where: { id: actor.userId },
            }),
          ).toEqual(user);
          expect(await database.prisma.centralAccountBinding.count()).toBe(1);
          expect(await database.prisma.authSession.count()).toBe(1);
          expect(await database.prisma.userExternalIdentity.count()).toBe(0);
          if (first === "consent") {
            expect(await database.identitySnapshot()).toBe(original);
            expect(await database.prisma.user.count()).toBe(1);
            expect(
              await database.prisma.user.count({
                where: { githubUserId: 123n },
              }),
            ).toBe(0);
            expect(
              await database.prisma.gitHubUserAuthorization.findFirstOrThrow(),
            ).toMatchObject({
              userId: actor.userId,
              githubUserId: 123n,
              revokedAt: null,
            });
          } else {
            const installed = await database.prisma.user.findUniqueOrThrow({
              where: { githubUserId: 123n },
            });
            expect(installed.id).not.toBe(actor.userId);
            expect(await database.prisma.user.count()).toBe(2);
            expect(
              await database.prisma.workspaceMember.findFirstOrThrow({
                where: { userId: installed.id },
              }),
            ).toMatchObject({ role: "owner" });
            expect(await database.prisma.gitHubUserAuthorization.count()).toBe(
              0,
            );
          }
        } finally {
          await lock.query("ROLLBACK");
          lock.release();
          await Promise.allSettled(attempts);
        }
      },
    );

    it("preserves a matching native owner, established SCM grant and demoted installation role", async () => {
      const actor = await dependencies.principals.read();
      if (!actor) throw new Error("actor_required");
      await database.prisma.user.update({
        where: { id: actor.userId },
        data: { githubUserId: 123n, githubLogin: "consent-owner" },
      });
      await database.prisma.workspaceMember.updateMany({
        where: { userId: actor.userId },
        data: { role: "member" },
      });
      await completeGitHubConnection(
        await provider.authorize(
          await beginGitHubConnection(null, dependencies),
        ),
        dependencies,
      );
      const grant =
        await database.prisma.gitHubUserAuthorization.findFirstOrThrow();
      const members = await database.prisma.workspaceMember.findMany();
      const installed = new PrismaInstallationWorkspaceOwnerGrant(
        database.prisma,
      );
      for (const githubUserId of ["123", "000123"]) {
        await installed.grantInstallationActorOwner({
          githubInstallationId: "1",
          githubUserId,
          githubLogin: "consent-owner",
        });
      }
      expect(await database.prisma.user.count()).toBe(1);
      expect(await database.prisma.userExternalIdentity.count()).toBe(0);
      expect(await database.prisma.centralAccountBinding.count()).toBe(1);
      expect(await database.prisma.authSession.count()).toBe(1);
      expect(await database.prisma.workspaceMember.findMany()).toEqual(members);
      expect(
        await database.prisma.gitHubUserAuthorization.findFirstOrThrow(),
      ).toEqual(grant);
    });

    it("refuses an intent that expires while awaiting its owning User lock, before code exchange", async () => {
      const actor = await dependencies.principals.read();
      if (!actor) throw new Error("actor_required");
      const input = await provider.authorize(
        await beginGitHubConnection(null, dependencies),
      );
      const stateDigest = consentDigest(input.state);
      const connection = await database.sql.connect();
      let pending: Promise<unknown> | undefined;
      try {
        await connection.query("BEGIN");
        await connection.query('SELECT id FROM "User" WHERE id=$1 FOR UPDATE', [
          actor.userId,
        ]);
        await database.sql.query(
          `UPDATE "GitHubConnectionIntent" SET "createdAt"=clock_timestamp()-interval '1 second',
        "expiresAt"=clock_timestamp()+interval '300 milliseconds' WHERE "stateDigest"=$1`,
          [stateDigest],
        );
        const live = await connection.query<{ live: boolean }>(
          `SELECT "expiresAt">clock_timestamp() AS live
        FROM "GitHubConnectionIntent" WHERE "stateDigest"=$1`,
          [stateDigest],
        );
        expect(live.rows[0]?.live).toBe(true);
        // The separate SQL update committed, while this transaction retains the
        // User lock continuously until the original, real deadline passes.
        pending = completeGitHubConnection(input, dependencies);
        void pending.catch(() => undefined);
        await waiting(1, 'FROM "User"');
        await connection.query(
          `SELECT pg_sleep(GREATEST(0,EXTRACT(EPOCH FROM ("expiresAt"-clock_timestamp())))+0.02)
        FROM "GitHubConnectionIntent" WHERE "stateDigest"=$1`,
          [stateDigest],
        );
        await connection.query("COMMIT");
        await expect(pending).rejects.toMatchObject({
          code: "intent-unavailable",
        });
        expect(provider.calls.token).toBe(0);
        expect(await database.prisma.gitHubUserAuthorization.count()).toBe(0);
        expect(
          await database.prisma.gitHubConnectionIntent.findUniqueOrThrow({
            where: { stateDigest },
          }),
        ).toMatchObject({ status: "pending" });
      } finally {
        await connection.query("ROLLBACK");
        connection.release();
        if (pending) await Promise.allSettled([pending]);
      }
    });

    it("refuses an intent that expires behind its authorization row lock without consuming the verifier or code", async () => {
      const actor = await dependencies.principals.read();
      if (!actor) throw new Error("actor_required");
      await completeGitHubConnection(
        await provider.authorize(
          await beginGitHubConnection(null, dependencies),
        ),
        dependencies,
      );
      const original =
        await database.prisma.gitHubUserAuthorization.findFirstOrThrow();
      const identities = await database.identitySnapshot();
      const input = await provider.authorize(
        await beginGitHubConnection(original.revision, dependencies),
      );
      const stateDigest = consentDigest(input.state);
      const connection = await database.sql.connect();
      let pending: Promise<unknown> | undefined;
      try {
        await connection.query("BEGIN");
        await connection.query(
          'SELECT id FROM "GitHubUserAuthorization" WHERE id=$1 FOR UPDATE',
          [original.id],
        );
        await database.sql.query(
          `UPDATE "GitHubConnectionIntent" SET "createdAt"=clock_timestamp()-interval '1 second',
          "expiresAt"=clock_timestamp()+interval '1 second' WHERE "stateDigest"=$1`,
          [stateDigest],
        );
        const intent =
          await database.prisma.gitHubConnectionIntent.findUniqueOrThrow({
            where: { stateDigest },
          });
        pending = completeGitHubConnection(input, dependencies);
        void pending.catch(() => undefined);
        await waiting(1, 'FROM "GitHubUserAuthorization"');
        const live = await connection.query<{ live: boolean }>(
          `SELECT "expiresAt">clock_timestamp() AS live
          FROM "GitHubConnectionIntent" WHERE "stateDigest"=$1`,
          [stateDigest],
        );
        expect(live.rows[0]?.live).toBe(true);
        // Hold the last row lock across the original real deadline. The code
        // exchange must not start when this unchanged grant becomes readable.
        await connection.query(
          `SELECT pg_sleep(GREATEST(0,EXTRACT(EPOCH FROM ("expiresAt"-clock_timestamp())))+0.02)
          FROM "GitHubConnectionIntent" WHERE "stateDigest"=$1`,
          [stateDigest],
        );
        const expired = await connection.query<{ expired: boolean }>(
          `SELECT "expiresAt"<=clock_timestamp() AS expired
          FROM "GitHubConnectionIntent" WHERE "stateDigest"=$1`,
          [stateDigest],
        );
        expect(expired.rows[0]?.expired).toBe(true);
        await connection.query("COMMIT");
        await expect(pending).rejects.toMatchObject({
          code: "intent-unavailable",
        });
        expect(provider.calls).toEqual({ token: 1, user: 1 });
        expect(
          await database.prisma.gitHubConnectionIntent.findUniqueOrThrow({
            where: { stateDigest },
          }),
        ).toEqual(intent);
        expect(
          await database.prisma.gitHubUserAuthorization.findUniqueOrThrow({
            where: { id: original.id },
          }),
        ).toEqual(original);
        expect(await database.identitySnapshot()).toBe(identities);
      } finally {
        await connection.query("ROLLBACK");
        connection.release();
        if (pending) await Promise.allSettled([pending]);
      }
    });

    it("requires the original S256 verifier at the actual token endpoint", async () => {
      const input = await provider.authorize(
        await beginGitHubConnection(null, dependencies),
      );
      await database.prisma.gitHubConnectionIntent.update({
        where: { stateDigest: consentDigest(input.state) },
        data: { encryptedVerifier: encryptServerToken("x".repeat(43), env) },
      });
      await expect(
        completeGitHubConnection(input, dependencies),
      ).rejects.toMatchObject({ code: "provider-unavailable" });
      expect(provider.calls).toEqual({ token: 1, user: 0 });
      expect(await database.prisma.gitHubUserAuthorization.count()).toBe(0);
    });

    it.each(["logout", "begin"] as const)(
      "retains consent-only logout denial when %s wins the generation lock",
      async (first) => {
        const actor = await dependencies.principals.read();
        if (!actor) throw new Error("actor_required");
        await completeGitHubConnection(
          await provider.authorize(
            await beginGitHubConnection(null, dependencies),
          ),
          dependencies,
        );
        const key = {
          userId_appSlug: {
            userId: actor.userId,
            appSlug: provider.configuration.appSlug,
          },
        };
        const originalGrant =
          await database.prisma.gitHubUserAuthorization.findUniqueOrThrow({
            where: key,
          });
        const binding =
          await database.prisma.centralAccountBinding.findFirstOrThrow({
            where: { userId: actor.userId },
          });
        const admission = await centralAdmission(database.sql, {
          authorityId: binding.authorityId,
          authorityIncarnation: binding.authorityIncarnation,
          accountId: binding.accountId,
        });
        let freshSessionId: string | undefined;
        const sessions = new PrismaCentralSessionStore(database.prisma, {
          consumerId: centralTestConsumerId,
        });
        await sessions.withLogin(
          admission,
          "existing-bound",
          async (transaction) => {
            const issued = await transaction.issueSession({
              userId: actor.userId,
              tokenDigest: randomBytes(32).toString("hex"),
              requestedExpiresAt: admission.sessionDeadline,
            });
            freshSessionId = issued.sessionId;
            return true;
          },
        );
        if (freshSessionId === undefined)
          throw new Error("fresh_session_required");
        const freshActor = { ...actor, sessionId: freshSessionId };
        const originalIdentity = await database.identitySnapshot();
        const sessionDigest = consentDigest(actor.sessionId);
        const lock = await database.sql.connect();
        const attempts: Promise<unknown>[] = [];
        let begin: Promise<string> | undefined;
        try {
          await lock.query("BEGIN");
          await lock.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
            ["github-consent-session-v1:" + sessionDigest],
          );
          const start = (kind: "logout" | "begin") => {
            const result =
              kind === "logout"
                ? database.store.cancelSession(actor.sessionId)
                : (begin = beginGitHubConnection(
                    originalGrant.revision,
                    dependencies,
                  ));
            void result.catch(() => undefined);
            attempts.push(result);
          };
          start(first);
          await waiting(1, "pg_advisory_xact_lock");
          start(first === "logout" ? "begin" : "logout");
          await waiting(2, "pg_advisory_xact_lock");
          await lock.query("COMMIT");
          const results = await Promise.allSettled(attempts);
          expect(results.map((result) => result.status)).toEqual(
            first === "logout"
              ? ["fulfilled", "rejected"]
              : ["fulfilled", "fulfilled"],
          );
          if (!begin) throw new Error("begin_attempt_required");
          if (first === "logout")
            await expect(begin).rejects.toMatchObject({
              code: "sign-in-required",
            });
          else {
            const callback = await provider.authorize(await begin);
            await expect(
              completeGitHubConnection(callback, dependencies),
            ).rejects.toMatchObject({ code: "sign-in-required" });
          }
          await expect(
            beginGitHubConnection(originalGrant.revision, dependencies),
          ).rejects.toMatchObject({ code: "sign-in-required" });
          expect(
            await database.prisma.gitHubConnectionIntent.count({
              where: { sessionDigest, status: { in: ["pending", "claimed"] } },
            }),
          ).toBe(0);
          expect(
            await database.prisma.gitHubUserAuthorization.findUniqueOrThrow({
              where: key,
            }),
          ).toEqual(originalGrant);
          expect(await database.identitySnapshot()).toBe(originalIdentity);
          expect(provider.calls.token).toBe(1);
          const fence =
            await database.prisma.gitHubConsentSessionFence.findUniqueOrThrow({
              where: { sessionDigest },
            });
          await database.store.cancelSession(actor.sessionId);
          expect(
            await database.prisma.gitHubConsentSessionFence.findUniqueOrThrow({
              where: { sessionDigest },
            }),
          ).toEqual(fence);

          const fresh = {
            ...dependencies,
            principals: {
              async read() {
                return freshActor;
              },
            },
          };
          const callback = await provider.authorize(
            await beginGitHubConnection(originalGrant.revision, fresh),
          );
          await expect(
            completeGitHubConnection(callback, fresh),
          ).resolves.toMatchObject({ outcome: "connected", actor: freshActor });
          expect(await database.prisma.gitHubConsentSessionFence.count()).toBe(
            1,
          );
          expect(await database.identitySnapshot()).toBe(originalIdentity);
        } finally {
          await lock.query("ROLLBACK");
          lock.release();
          await Promise.allSettled(attempts);
        }
      },
    );
  },
);
