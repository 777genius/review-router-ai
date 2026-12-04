import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CentralAdoptionReference } from "../application/ports/central-adoption-store-port";
import type { CentralLoginTransactionPort } from "../application/ports/central-session-store-port";
import type {
  CentralAdmissionFacts,
  CentralSessionFacts,
} from "../domain/central-session";
import { PrismaCentralSessionStore } from "../infrastructure/prisma/prisma-central-session-store";
import {
  centralAdmission,
  centralTestConsumerId,
} from "./central-session-postgres-fixture";
import { createConnectionTestDatabase } from "./github-connection-postgres-fixture";

const adminUrl = process.env.AUTH_TEST_POSTGRES_ADMIN_URL;
const digest = () => randomBytes(32).toString("hex");

describe.skipIf(!adminUrl)(
  "explicit existing-owner adoption on PostgreSQL",
  () => {
    let database: Awaited<ReturnType<typeof createConnectionTestDatabase>>;
    let store: PrismaCentralSessionStore;
    beforeAll(async () => {
      if (!adminUrl) throw new Error("auth_test_postgres_admin_url_required");
      database = await createConnectionTestDatabase(adminUrl);
      store = new PrismaCentralSessionStore(database.prisma, {
        consumerId: centralTestConsumerId,
      });
    });
    beforeEach(async () => database.reset());
    afterAll(async () => database?.close());

    async function time(): Promise<Date> {
      const result = await database.sql.query<{ now: Date }>(
        "SELECT clock_timestamp() AS now",
      );
      const now = result.rows[0]?.now;
      if (now === undefined) throw new Error("database_time_required");
      return now;
    }

    async function owner(githubUserId = 101n) {
      const user = await database.prisma.user.create({
        data: {
          githubUserId,
          githubLogin: "legacy",
          primaryEmail: "shared@example.test",
        },
      });
      await database.prisma.userExternalIdentity.create({
        data: {
          userId: user.id,
          provider: "github",
          externalUserId: githubUserId.toString(),
          login: "legacy",
        },
      });
      return user;
    }

    async function begin(milliseconds = 30_000) {
      const reference = { intentDigest: digest(), browserDigest: digest() };
      const expiresAt = new Date((await time()).getTime() + milliseconds);
      await store.beginAdoption({ ...reference, expiresAt });
      return { ...reference, expiresAt };
    }

    async function proof(githubUserId = 101n, milliseconds = 30_000) {
      const intent = await begin(milliseconds);
      await store.proveNativeAdoption({
        ...intent,
        githubUserId: githubUserId.toString(),
        proofStartedAt: await time(),
        proofExpiresAt: intent.expiresAt,
      });
      return intent;
    }

    async function issue(transaction: CentralLoginTransactionPort) {
      const bound = await transaction.findBoundUser();
      if (bound === null) throw new Error("bound_owner_required");
      return transaction.issueSession({
        userId: bound.userId,
        tokenDigest: digest(),
        requestedExpiresAt: new Date(Date.now() + 60_000),
      });
    }

    async function adopt(
      reference: CentralAdoptionReference,
      admission: CentralAdmissionFacts,
    ) {
      let session: CentralSessionFacts | undefined;
      expect(
        await store.withAdoption(
          admission,
          reference,
          async (transaction) => {
            session = await issue(transaction);
            return true;
          },
          () => true,
        ),
      ).toBe(true);
      if (session === undefined) throw new Error("session_not_issued");
      return session;
    }

    async function assets() {
      return Promise.all([
        database.prisma.user.findMany({ orderBy: { id: "asc" } }),
        database.prisma.userExternalIdentity.findMany({
          orderBy: { id: "asc" },
        }),
        database.prisma.workspace.findMany({ orderBy: { id: "asc" } }),
        database.prisma.workspaceMember.findMany({ orderBy: { id: "asc" } }),
        database.prisma.gitHubInstallation.findMany({
          orderBy: { id: "asc" },
        }),
        database.prisma.workspaceEntitlement.findMany({
          orderBy: { id: "asc" },
        }),
        database.prisma.repositoryConnection.findMany({
          orderBy: { id: "asc" },
        }),
        database.prisma.gitHubUserAuthorization.findMany({
          orderBy: { id: "asc" },
        }),
      ]);
    }

    it("preserves assets and grants without restoring removed membership on adoption or returning login", async () => {
      const user = await owner();
      const personal = await database.prisma.workspace.create({
        data: {
          personalOwnerUserId: user.id,
          slug: "retained-personal",
          name: "Chosen workspace",
        },
      });
      const shared = await database.prisma.workspace.create({
        data: { slug: "shared", name: "Shared" },
      });
      const removed = await database.prisma.workspace.create({
        data: { slug: "removed-shared", name: "Removed membership workspace" },
      });
      await database.prisma.workspaceEntitlement.createMany({
        data: [
          {
            workspaceId: personal.id,
            plan: "free_beta",
            status: "active",
            limits: { repositories: 5, reviews: 100 },
            flags: { auditLog: true },
          },
          {
            workspaceId: shared.id,
            plan: "team",
            status: "active",
            limits: { repositories: 50, reviews: 1_000 },
            flags: { auditLog: true, scmConnections: true },
          },
          {
            workspaceId: removed.id,
            plan: "legacy",
            status: "suspended",
            limits: { repositories: 2, reviews: 10 },
            flags: { auditLog: false },
          },
        ],
      });
      await database.prisma.workspaceMember.create({
        data: { userId: user.id, workspaceId: shared.id, role: "admin" },
      });
      const removedMembership = await database.prisma.workspaceMember.create({
        data: { userId: user.id, workspaceId: removed.id, role: "member" },
      });
      await database.prisma.workspaceMember.delete({
        where: { id: removedMembership.id },
      });
      const installation = await database.prisma.gitHubInstallation.create({
        data: {
          workspaceId: shared.id,
          githubInstallationId: 91_010_100n,
          accountLogin: "legacy",
          accountType: "Organization",
          repositorySelection: "selected",
          status: "active",
        },
      });
      await database.prisma.repositoryConnection.create({
        data: {
          workspaceId: shared.id,
          installationId: installation.id,
          githubRepositoryId: 91_020_100n,
          externalRepositoryId: "legacy-repository-101",
          owner: "legacy",
          name: "review-router",
          fullName: "legacy/review-router",
          defaultBranch: "main",
          visibility: "private",
          setupStatus: "configured",
          selected: true,
        },
      });
      await database.prisma.gitHubUserAuthorization.create({
        data: {
          userId: user.id,
          githubUserId: 101n,
          githubLogin: "legacy",
          appSlug: "test-app",
          encryptedAccessToken: "TEST_retained_ciphertext",
          revision: 7,
        },
      });
      const retained = await assets();
      const intent = await proof();
      expect(await store.readAdoption(intent)).toEqual({
        userId: user.id,
        expiresAt: intent.expiresAt,
      });
      const admission = await centralAdmission(database.sql);
      const session = await adopt(intent, admission);
      expect(session.userId).toBe(user.id);
      expect(await store.readAdoption(intent)).toBeNull();
      const outcome =
        await database.prisma.centralAdoptionIntent.findUniqueOrThrow({
          where: { intentDigest: intent.intentDigest },
        });
      expect(outcome).toMatchObject({
        userId: user.id,
        bindingId: session.bindingId,
        sessionId: session.sessionId,
        consumedAt: expect.any(Date),
      });
      expect(
        await store.withLogin(
          admission,
          "existing-bound",
          async (transaction) => {
            expect((await issue(transaction)).userId).toBe(user.id);
            return true;
          },
        ),
      ).toBe(true);
      expect(await assets()).toEqual(retained);
      expect(
        await database.prisma.workspaceMember.findMany({
          where: { userId: user.id },
          select: { workspaceId: true, role: true },
        }),
      ).toEqual([{ workspaceId: shared.id, role: "admin" }]);
      expect(
        await database.prisma.workspaceMember.findFirst({
          where: { id: removedMembership.id },
        }),
      ).toBeNull();
      expect(
        await database.prisma.gitHubInstallation.findFirst({
          where: { id: installation.id },
        }),
      ).toMatchObject({
        githubInstallationId: 91_010_100n,
        repositorySelection: "selected",
        status: "active",
      });
      expect(
        await database.prisma.repositoryConnection.findFirst({
          where: { workspaceId: shared.id, fullName: "legacy/review-router" },
        }),
      ).toMatchObject({
        installationId: installation.id,
        githubRepositoryId: 91_020_100n,
        setupStatus: "configured",
        selected: true,
      });
      await expect(adopt(intent, admission)).rejects.toMatchObject({
        reason: "owner-conflict",
      });
      expect(await database.prisma.authSession.count()).toBe(2);
      expect(
        await database.prisma.centralAdoptionIntent.findUniqueOrThrow({
          where: { intentDigest: intent.intentDigest },
        }),
      ).toEqual(outcome);
    });

    it("rejects missing proof, browser changes, unknown native IDs and conflicting identity history", async () => {
      const user = await owner();
      const intent = await begin();
      const admission = await centralAdmission(database.sql);
      await expect(adopt(intent, admission)).rejects.toMatchObject({
        reason: "intent-unavailable",
      });
      const native = {
        ...intent,
        githubUserId: "101",
        proofStartedAt: await time(),
        proofExpiresAt: intent.expiresAt,
      };
      await expect(
        store.proveNativeAdoption({ ...native, browserDigest: digest() }),
      ).rejects.toMatchObject({ reason: "intent-unavailable" });
      await expect(
        store.proveNativeAdoption({ ...native, githubUserId: "202" }),
      ).rejects.toMatchObject({ reason: "migration-required" });
      const other = await database.prisma.user.create({
        data: { primaryEmail: user.primaryEmail },
      });
      await database.prisma.userExternalIdentity.update({
        where: {
          provider_externalUserId: {
            provider: "github",
            externalUserId: "101",
          },
        },
        data: { userId: other.id },
      });
      await expect(store.proveNativeAdoption(native)).rejects.toMatchObject({
        reason: "owner-conflict",
      });
      await database.prisma.userExternalIdentity.update({
        where: {
          provider_externalUserId: {
            provider: "github",
            externalUserId: "101",
          },
        },
        data: { userId: user.id, externalUserId: "202" },
      });
      await expect(store.proveNativeAdoption(native)).rejects.toMatchObject({
        reason: "owner-conflict",
      });
      expect(await database.prisma.centralAccountBinding.count()).toBe(0);
      expect(await database.prisma.authSession.count()).toBe(0);
      expect(await database.prisma.workspace.count()).toBe(0);
    });

    it("rolls back intent consumption, binding and session when delivery declines", async () => {
      await owner();
      const intent = await proof();
      const admission = await centralAdmission(database.sql);
      expect(
        await store.withAdoption(
          admission,
          intent,
          async (transaction) => {
            await issue(transaction);
            return false;
          },
          () => true,
        ),
      ).toBe(false);
      expect(await database.prisma.centralAccountBinding.count()).toBe(0);
      expect(await database.prisma.authSession.count()).toBe(0);
      expect(await store.readAdoption(intent)).not.toBeNull();
      await expect(
        adopt({ ...intent, browserDigest: digest() }, admission),
      ).rejects.toMatchObject({ reason: "intent-unavailable" });
      await adopt(intent, admission);
    });

    it("serializes competing central accounts for one native owner and retains the winning receipt", async () => {
      await owner();
      const intents = [await proof(), await proof()];
      const admissions = [
        await centralAdmission(database.sql),
        await centralAdmission(database.sql),
      ];
      const outcomes = await Promise.allSettled(
        intents.map((intent, index) => {
          const admission = admissions[index];
          if (admission === undefined) throw new Error("admission_required");
          return adopt(intent, admission);
        }),
      );
      expect(
        outcomes.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(1);
      expect(
        outcomes.filter((result) => result.status === "rejected"),
      ).toHaveLength(1);
      for (const outcome of outcomes) {
        if (outcome.status === "rejected")
          expect(outcome.reason).toMatchObject({ reason: "owner-conflict" });
      }
      expect(await database.prisma.centralAccountBinding.count()).toBe(1);
      expect(await database.prisma.authSession.count()).toBe(1);
      expect(
        await database.prisma.centralAdoptionIntent.count({
          where: { consumedAt: { not: null } },
        }),
      ).toBe(1);
    });

    it("serializes closure with adoption and rejects a retired owner or already closed account", async () => {
      await owner();
      const intent = await proof();
      const admission = await centralAdmission(database.sql);
      let entered = (): void => {
        throw new Error("gate_required");
      };
      let release = (): void => {
        throw new Error("gate_required");
      };
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const finish = new Promise<void>((resolve) => {
        release = resolve;
      });
      const adopting = store.withAdoption(
        admission,
        intent,
        async (transaction) => {
          await issue(transaction);
          entered();
          await finish;
          return true;
        },
        () => true,
      );
      let settled: Promise<unknown> = Promise.allSettled([adopting]);
      try {
        await Promise.race([
          started,
          adopting.then(() => {
            throw new Error("adoption_finished_before_gate");
          }),
        ]);
        const closure = store.recordClosureFence({
          ...admission,
          closureRevision: 2n,
          participantGeneration: 1n,
          manifestVersion: 1,
        });
        settled = Promise.allSettled([adopting, closure]);
        await expect
          .poll(
            async () => {
              const waiting = await database.sql.query<{ waiting: boolean }>(
                "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock' AND query LIKE '%pg_advisory_xact_lock%') AS waiting",
                [database.name],
              );
              return waiting.rows[0]?.waiting;
            },
            { timeout: 2_000, interval: 10 },
          )
          .toBe(true);
        release();
        expect(await adopting).toBe(true);
        await closure;
      } finally {
        release();
        await settled;
      }
      expect(
        await database.prisma.authSession.findFirstOrThrow(),
      ).toMatchObject({ revokedAt: expect.any(Date) });
      const retained =
        await database.prisma.centralAdoptionIntent.findFirstOrThrow();
      expect(retained.consumedAt).not.toBeNull();
      const later = await begin();
      await expect(
        store.proveNativeAdoption({
          ...later,
          githubUserId: "101",
          proofStartedAt: await time(),
          proofExpiresAt: later.expiresAt,
        }),
      ).rejects.toMatchObject({ reason: "owner-conflict" });
      await owner(202n);
      const blocked = await proof(202n);
      await expect(adopt(blocked, admission)).rejects.toMatchObject({
        reason: "repair-required",
      });
      expect(await database.prisma.centralAccountBinding.count()).toBe(1);
    });

    it("rechecks the original native deadline at commit and cleans expired unconsumed intents", async () => {
      await owner();
      const admission = await centralAdmission(database.sql);
      const intent = await proof(101n, 2_000);
      let issuedSession = false,
        observedExpiryAfterIssue = false;
      await expect(
        store.withAdoption(
          admission,
          intent,
          async (transaction) => {
            await issue(transaction);
            issuedSession = true;
            await expect
              .poll(async () => (await time()) >= intent.expiresAt, {
                timeout: 3_000,
                interval: 20,
              })
              .toBe(true);
            observedExpiryAfterIssue = true;
            return true;
          },
          () => true,
        ),
      ).rejects.toMatchObject({ reason: "expired-admission" });
      expect(issuedSession).toBe(true);
      expect(observedExpiryAfterIssue).toBe(true);
      expect(await database.prisma.centralAccountBinding.count()).toBe(0);
      expect(await database.prisma.authSession.count()).toBe(0);
      expect(await store.readAdoption(intent)).toBeNull();
      await begin();
      expect(
        await database.prisma.centralAdoptionIntent.findUnique({
          where: { intentDigest: intent.intentDigest },
        }),
      ).toBeNull();
    });

    it("rolls back when original proof validity ends during final SQL verification", async () => {
      await owner();
      const intent = await proof();
      const admission = await centralAdmission(database.sql);
      let valid = true,
        holdVerification = false;
      const key = 710_041;
      const extended = database.prisma.$extends({
        query: {
          authSession: {
            async findUnique({ args, query }) {
              const row = await query(args);
              if (holdVerification) {
                holdVerification = false;
                // Hold a completed genuine final read without replacing its data.
                await database.sql.query(
                  "SELECT 1 AS native_adoption_final_verification FROM pg_advisory_xact_lock($1)",
                  [key],
                );
              }
              return row;
            },
          },
        },
      });
      let pending: Promise<unknown> | undefined;
      const blocker = await database.sql.connect();
      try {
        await blocker.query("SELECT pg_advisory_lock($1)", [key]);
        pending = new PrismaCentralSessionStore(extended, {
          consumerId: centralTestConsumerId,
        })
          .withAdoption(
            admission,
            intent,
            async (transaction) => {
              await issue(transaction);
              holdVerification = true;
              return true;
            },
            () => valid,
          )
          .then(
            (value) => ({ value }),
            (error: unknown) => ({ error }),
          );
        await expect
          .poll(
            async () => {
              const observation = await database.sql.query<{
                waiting: boolean;
                wallDeadlineLive: boolean;
              }>(
                "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE '%native_adoption_final_verification%') AS waiting, clock_timestamp()<$2 AS \"wallDeadlineLive\"",
                [database.name, intent.expiresAt],
              );
              return observation.rows[0];
            },
            { timeout: 2_000, interval: 10 },
          )
          .toEqual({ waiting: true, wallDeadlineLive: true });
        valid = false;
        await blocker.query("SELECT pg_advisory_unlock($1)", [key]);
        expect(await pending).toMatchObject({
          error: { reason: "stale-admission" },
        });
      } finally {
        // End this disposable session before joining work that may await its lock.
        blocker.release(true);
        await pending;
      }
      expect(await database.prisma.centralAccountBinding.count()).toBe(0);
      expect(await database.prisma.authSession.count()).toBe(0);
      expect(await store.readAdoption(intent)).not.toBeNull();
    });
  },
);
