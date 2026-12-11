import { randomBytes, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CentralLoginTransactionPort } from "../application/ports/central-session-store-port";
import { PrismaCentralSessionStore } from "../infrastructure/prisma/prisma-central-session-store";
import {
  CentralSessionFailure,
  type CentralAdmissionFacts,
  type CentralLoginChoice,
  type CentralSessionFacts,
} from "../domain/central-session";
import {
  centralAdmission,
  centralTestConsumerId,
  createCentralSessionTestDatabase,
  type CentralSessionTestDatabase,
} from "./central-session-postgres-fixture";

const adminUrl = process.env.AUTH_TEST_POSTGRES_ADMIN_URL;

// Real Prisma and PG on an owned minimal prior schema plus the actual additive
// migration. Historical migrations, provider proof and production rollout are separate.
describe.skipIf(!adminUrl)("central auth persistence on PostgreSQL", () => {
  let database: CentralSessionTestDatabase;
  beforeAll(async () => {
    if (!adminUrl) throw new Error("auth_test_postgres_admin_url_required");
    database = await createCentralSessionTestDatabase(adminUrl);
  });
  beforeEach(async () => {
    await database.sql.query(`TRUNCATE "AuthSession", "CentralAccountBinding",
      "CentralClosedAccountFence", "WorkspaceMember", "Workspace",
      "UserExternalIdentity", "User" CASCADE`);
  });
  afterAll(async () => {
    await database?.close();
  });

  async function issued(
    transaction: CentralLoginTransactionPort,
  ): Promise<CentralSessionFacts> {
    const owner =
      (await transaction.findBoundUser()) ??
      (await transaction.createNewUser());
    return transaction.issueSession({
      tokenDigest: randomBytes(32).toString("hex"),
      userId: owner.userId,
      requestedExpiresAt: new Date(Date.now() + 120_000),
    });
  }

  async function login(
    admission: CentralAdmissionFacts,
    choice: CentralLoginChoice = "explicit-new",
  ): Promise<CentralSessionFacts> {
    const result: { facts?: CentralSessionFacts } = {};
    expect(
      await database.store.withLogin(admission, choice, async (transaction) => {
        result.facts = await issued(transaction);
        return true;
      }),
    ).toBe(true);
    if (result.facts === undefined) throw new Error("issued_session_required");
    return result.facts;
  }

  async function counts() {
    return {
      users: await database.prisma.user.count(),
      bindings: await database.prisma.centralAccountBinding.count(),
      sessions: await database.prisma.authSession.count(),
      workspaces: await database.prisma.workspace.count(),
      members: await database.prisma.workspaceMember.count(),
    };
  }

  async function waitForAccountLock(deadline?: Date): Promise<void> {
    await expect
      .poll(
        async () => {
          const result = await database.sql.query<{
            waiting: boolean;
            live: boolean;
          }>(
            `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
          WHERE datname=$1 AND wait_event_type='Lock'
            AND query LIKE '%pg_advisory_xact_lock%') AS waiting,
          ($2::timestamptz IS NULL OR clock_timestamp() < $2::timestamptz) AS live`,
            [database.name, deadline ?? null],
          );
          return result.rows[0];
        },
        { timeout: 2_000, interval: 10 },
      )
      .toEqual({ waiting: true, live: true });
  }

  it("concurrent explicit first logins commit one stable owner and personal workspace", async () => {
    const admission = await centralAdmission(database.sql);
    const attempts = await Promise.allSettled(
      Array.from({ length: 8 }, () => login(admission)),
    );
    const created = attempts.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    const conflicts = attempts.filter((result) => result.status === "rejected");
    expect(created).toHaveLength(1);
    expect(conflicts).toHaveLength(7);
    for (const result of conflicts) {
      if (result.status === "rejected")
        expect(result.reason).toMatchObject({ reason: "owner-conflict" });
    }
    const sessions = [
      ...created,
      ...(await Promise.all(
        conflicts.map(() => login(admission, "existing-bound")),
      )),
    ];
    expect(new Set(sessions.map((session) => session.userId)).size).toBe(1);
    expect(new Set(sessions.map((session) => session.tokenDigest)).size).toBe(
      8,
    );
    expect(await counts()).toEqual({
      users: 1,
      bindings: 1,
      sessions: 8,
      workspaces: 1,
      members: 1,
    });
    const original = sessions[0];
    if (original === undefined) throw new Error("session_required");
    await database.prisma.workspaceMember.updateMany({
      data: { role: "member" },
    });
    await database.prisma.workspace.updateMany({
      data: { name: "Chosen name" },
    });
    let ownerId: string | undefined;
    expect(
      await database.store.withLogin(
        admission,
        "existing-bound",
        async (transaction) => {
          const session = await issued(transaction);
          ownerId = session.userId;
          return true;
        },
      ),
    ).toBe(true);
    expect(ownerId).toBe(original.userId);
    expect(
      await database.prisma.workspaceMember.findFirstOrThrow(),
    ).toMatchObject({ role: "member" });
    expect(await database.prisma.workspace.findFirstOrThrow()).toMatchObject({
      name: "Chosen name",
    });
  });

  it("keeps legacy native ownership separate and never provisions on missing existing binding", async () => {
    const legacy = await database.prisma.user.create({
      data: {
        githubUserId: 123n,
        githubLogin: "legacy",
        primaryEmail: "same@example.test",
      },
    });
    await database.prisma.userExternalIdentity.create({
      data: {
        userId: legacy.id,
        provider: "github",
        externalUserId: "123",
        login: "legacy",
      },
    });
    const admission = await centralAdmission(database.sql);
    await expect(
      database.store.withLogin(admission, "existing-bound", async () => true),
    ).rejects.toMatchObject({ reason: "migration-required" });
    expect(await counts()).toEqual({
      users: 1,
      bindings: 0,
      sessions: 0,
      workspaces: 0,
      members: 0,
    });
    const session = await login(admission);
    expect(session.userId).not.toBe(legacy.id);
    expect(
      await database.prisma.user.findUniqueOrThrow({
        where: { id: legacy.id },
      }),
    ).toMatchObject({
      githubUserId: 123n,
      githubLogin: "legacy",
      primaryEmail: "same@example.test",
    });
    expect(
      await database.prisma.userExternalIdentity.findFirstOrThrow(),
    ).toMatchObject({ userId: legacy.id });
  });

  it("automatic sign-in creates one new owner for concurrent first logins and never merges an existing owner", async () => {
    const legacy = await database.prisma.user.create({
      data: {
        githubUserId: 123n,
        githubLogin: "legacy",
        primaryEmail: "same@example.test",
      },
    });
    await database.prisma.userExternalIdentity.create({
      data: {
        userId: legacy.id,
        provider: "github",
        externalUserId: "123",
        login: "legacy",
        primaryEmail: "same@example.test",
      },
    });
    const legacyBefore = await database.prisma.user.findUniqueOrThrow({
      where: { id: legacy.id },
      include: { externalIdentities: true },
    });
    const admission = await centralAdmission(database.sql);
    const sessions = await Promise.all(
      Array.from({ length: 8 }, () => login(admission, "automatic")),
    );
    const owners = new Set(sessions.map((session) => session.userId));
    expect(owners.size).toBe(1);
    expect(owners.has(legacy.id)).toBe(false);
    expect(await counts()).toEqual({
      users: 2,
      bindings: 1,
      sessions: 8,
      workspaces: 1,
      members: 1,
    });
    const created = sessions[0];
    if (created === undefined) throw new Error("session_required");

    const returning = await login(admission, "automatic");
    expect(returning.userId).toBe(created.userId);
    expect(returning.bindingId).toBe(created.bindingId);
    const another = await login(
      await centralAdmission(database.sql),
      "automatic",
    );
    expect([created.userId, legacy.id]).not.toContain(another.userId);
    expect(await counts()).toEqual({
      users: 3,
      bindings: 2,
      sessions: 10,
      workspaces: 2,
      members: 2,
    });
    expect(
      await database.prisma.centralAccountBinding.count({
        where: { userId: legacy.id },
      }),
    ).toBe(0);
    expect(
      await database.prisma.user.findUniqueOrThrow({
        where: { id: legacy.id },
        include: { externalIdentities: true },
      }),
    ).toEqual(legacyBefore);
  });

  it("automatic sign-in neither provisions nor rebinds a closed account", async () => {
    const closure = {
      closureRevision: 2n,
      participantGeneration: 1n,
      manifestVersion: 1,
    };
    const unprovisioned = await centralAdmission(database.sql);
    await database.store.recordClosureFence({ ...unprovisioned, ...closure });
    await expect(login(unprovisioned, "automatic")).rejects.toMatchObject({
      reason: "repair-required",
    });
    expect(await counts()).toEqual({
      users: 0,
      bindings: 0,
      sessions: 0,
      workspaces: 0,
      members: 0,
    });

    const admission = await centralAdmission(database.sql);
    const first = await login(admission, "automatic");
    await database.store.recordClosureFence({ ...admission, ...closure });
    await expect(login(admission, "automatic")).rejects.toMatchObject({
      reason: "repair-required",
    });
    expect(await counts()).toEqual({
      users: 1,
      bindings: 1,
      sessions: 1,
      workspaces: 1,
      members: 1,
    });
    expect(
      await database.prisma.centralAccountBinding.findUniqueOrThrow({
        where: { id: first.bindingId },
      }),
    ).toMatchObject({ userId: first.userId, closedAt: expect.any(Date) });
  });

  it("rolls back User binding workspace and session when an adapter error is swallowed", async () => {
    const admission = await centralAdmission(database.sql);
    await database.sql.query(`
      CREATE FUNCTION reject_central_session() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'TEST session failure'; END $$;
      CREATE TRIGGER reject_central_session BEFORE INSERT ON "AuthSession"
      FOR EACH ROW EXECUTE FUNCTION reject_central_session()`);
    try {
      const committed = await database.store.withLogin(
        admission,
        "explicit-new",
        async (transaction) => {
          try {
            await issued(transaction);
          } catch {
            /* Models the framework's swallowed adapter error. */
          }
          return true;
        },
      );
      expect(committed).toBe(false);
      expect(await counts()).toEqual({
        users: 0,
        bindings: 0,
        sessions: 0,
        workspaces: 0,
        members: 0,
      });
    } finally {
      await database.sql.query(
        'DROP TRIGGER reject_central_session ON "AuthSession"; DROP FUNCTION reject_central_session()',
      );
    }
    expect(
      await database.store.withLogin(
        admission,
        "explicit-new",
        async (transaction) => {
          await issued(transaction);
          return false;
        },
      ),
    ).toBe(false);
    expect(await counts()).toEqual({
      users: 0,
      bindings: 0,
      sessions: 0,
      workspaces: 0,
      members: 0,
    });
  });

  it("rolls back overlapping session issuance even when the caller catches the conflict", async () => {
    const admission = await centralAdmission(database.sql);
    expect(
      await database.store.withLogin(
        admission,
        "explicit-new",
        async (transaction) => {
          const owner = await transaction.createNewUser();
          const attempts = await Promise.allSettled(
            Array.from({ length: 2 }, () =>
              transaction.issueSession({
                tokenDigest: randomBytes(32).toString("hex"),
                userId: owner.userId,
                requestedExpiresAt: admission.sessionDeadline,
              }),
            ),
          );
          expect(
            attempts.filter((result) => result.status === "fulfilled"),
          ).toHaveLength(1);
          expect(
            attempts.filter((result) => result.status === "rejected"),
          ).toHaveLength(1);
          return true;
        },
      ),
    ).toBe(false);
    expect(await counts()).toEqual({
      users: 0,
      bindings: 0,
      sessions: 0,
      workspaces: 0,
      members: 0,
    });
  });

  it("caps original session facts and rejects older account or attachment observations", async () => {
    const admission = await centralAdmission(database.sql);
    const original = await login(admission);
    expect(original.expiresAt).toEqual(admission.sessionDeadline);
    const before = await database.prisma.authSession.findUniqueOrThrow({
      where: { id: original.sessionId },
    });
    await login(
      {
        ...admission,
        accountRevision: 2n,
        securityEpoch: 2n,
        attachmentGeneration: 2n,
      },
      "existing-bound",
    );
    let found = true;
    await database.store.withSession(async (transaction) => {
      found = (await transaction.findSession(original.tokenDigest)) !== null;
      return true;
    });
    expect(found).toBe(false);
    const after = await database.prisma.authSession.findUniqueOrThrow({
      where: { id: original.sessionId },
    });
    expect(after.revokedAt).not.toBeNull();
    expect({ ...after, revokedAt: null }).toEqual(before);
    await expect(login(admission, "existing-bound")).rejects.toMatchObject({
      reason: "stale-admission",
    });
    await expect(
      database.prisma.authSession.update({
        where: { id: original.sessionId },
        data: { expiresAt: new Date(admission.admissionExpiresAt.getTime()) },
      }),
    ).rejects.toThrow();
    await expect(
      database.prisma.authSession.update({
        where: { id: original.sessionId },
        data: { issuedSecurityEpoch: 2n },
      }),
    ).rejects.toThrow();
  });

  it("rolls back a caught adapter error that arrives during final verification", async () => {
    const admission = await centralAdmission(database.sql);
    let observe: (error: unknown) => void = () => {
      throw new Error("observer_required");
    };
    const attempted = new Promise<unknown>((resolve) => {
      observe = resolve;
    });
    const committed = await database.store.withLogin(
      admission,
      "explicit-new",
      async (transaction) => {
        await issued(transaction);
        // First microtask precedes run's initial commit check. The second runs
        // after it enters the real SQL verification await, poisoning that context.
        queueMicrotask(() => {
          queueMicrotask(() => {
            void transaction.revokeSession("invalid-digest").then(
              () => {
                observe(undefined);
              },
              (error: unknown) => {
                observe(error);
              },
            );
          });
        });
        return true;
      },
    );
    expect(await attempted).toMatchObject({ reason: "invalid-input" });
    expect(committed).toBe(false);
    expect(await counts()).toEqual({
      users: 0,
      bindings: 0,
      sessions: 0,
      workspaces: 0,
      members: 0,
    });
  });

  it("rolls back a successful adapter operation completed during final verification", async () => {
    const admission = await centralAdmission(database.sql);
    let observe: () => void = () => {
      throw new Error("verification_observer_required");
    };
    let release: () => void = () => {
      throw new Error("verification_release_required");
    };
    const entered = new Promise<void>((resolve) => {
      observe = resolve;
    });
    const continueVerification = new Promise<void>((resolve) => {
      release = resolve;
    });
    let holdVerification = false;
    const extended = database.prisma.$extends({
      query: {
        centralClosedAccountFence: {
          async findUnique({ args, query }) {
            const result = await query(args);
            if (holdVerification) {
              holdVerification = false;
              observe();
              await continueVerification;
            }
            return result;
          },
        },
      },
    });
    const state: {
      transaction?: CentralLoginTransactionPort;
      facts?: CentralSessionFacts;
    } = {};
    const pending = new PrismaCentralSessionStore(extended, {
      consumerId: centralTestConsumerId,
    }).withLogin(admission, "explicit-new", async (transaction) => {
      state.transaction = transaction;
      state.facts = await issued(transaction);
      holdVerification = true;
      return true;
    });
    try {
      await Promise.race([
        entered,
        pending.then(() => {
          throw new Error("login_completed_before_verification_barrier");
        }),
      ]);
      if (state.transaction === undefined || state.facts === undefined)
        throw new Error("issued_session_required");
      // The real verification read has already observed the unrevoked row.
      // Only its completed fence lookup is held; no SQL result is replaced.
      await state.transaction.revokeSession(state.facts.tokenDigest);
      expect(
        await state.transaction.findSession(state.facts.tokenDigest),
      ).toBeNull();
      release();
      expect(await pending).toBe(false);
    } finally {
      release();
      await Promise.allSettled([pending]);
    }
    expect(await counts()).toEqual({
      users: 0,
      bindings: 0,
      sessions: 0,
      workspaces: 0,
      members: 0,
    });
  });

  it("keeps first local revocation and refuses restoring an old session", async () => {
    const session = await login(await centralAdmission(database.sql));
    const revoke = () =>
      database.store.withSession(async (transaction) => {
        await transaction.revokeSession(session.tokenDigest);
        return true;
      });
    expect(await revoke()).toBe(true);
    const original = await database.prisma.authSession.findUniqueOrThrow({
      where: { id: session.sessionId },
    });
    expect(original.revokedAt).not.toBeNull();
    expect(await revoke()).toBe(true);
    expect(
      await database.prisma.authSession.findUniqueOrThrow({
        where: { id: session.sessionId },
      }),
    ).toEqual(original);
    await expect(
      database.prisma.authSession.update({
        where: { id: session.sessionId },
        data: { revokedAt: null },
      }),
    ).rejects.toThrow();
    await database.store.withSession(async (transaction) => {
      expect(await transaction.findSession(session.tokenDigest)).toBeNull();
      return true;
    });
  });

  it("checks the original deadline after a real account lock wait", async () => {
    const admission = await centralAdmission(database.sql);
    const blocker = await database.sql.connect();
    let pending:
      | Promise<
          | { readonly accepted: true }
          | { readonly accepted: false; readonly error: unknown }
        >
      | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [
          JSON.stringify([
            "auth-central-account-v1",
            admission.authorityId,
            admission.authorityIncarnation,
            admission.accountId,
          ]),
        ],
      );
      const result = await blocker.query<{ deadline: Date }>(
        "SELECT clock_timestamp() + interval '2 seconds' AS deadline",
      );
      const deadline = result.rows[0]?.deadline;
      if (!(deadline instanceof Date)) throw new Error("deadline_required");
      const input = {
        ...admission,
        sessionDeadline: new Date(deadline.getTime()),
      };
      pending = login(input).then(
        () => ({ accepted: true as const }),
        (error: unknown) => ({ accepted: false as const, error }),
      );
      await waitForAccountLock(deadline);
      // Mutating the caller's Date cannot reset the captured original ceiling.
      input.sessionDeadline.setTime(admission.sessionDeadline.getTime());
      await blocker.query(
        "SELECT pg_sleep(GREATEST(0, EXTRACT(EPOCH FROM ($1::timestamptz + interval '1 millisecond' - clock_timestamp()))))",
        [deadline],
      );
    } finally {
      let rollbackFailed = true;
      try {
        await blocker.query("ROLLBACK");
        rollbackFailed = false;
      } finally {
        blocker.release(rollbackFailed);
        if (pending !== undefined) await pending;
      }
    }
    if (pending === undefined) throw new Error("lock_wait_attempt_required");
    const outcome = await pending;
    expect(outcome.accepted).toBe(false);
    if (!outcome.accepted) {
      expect(outcome.error).toBeInstanceOf(CentralSessionFailure);
      expect(outcome.error).toMatchObject({ reason: "expired-admission" });
    }
    expect(await counts()).toEqual({
      users: 0,
      bindings: 0,
      sessions: 0,
      workspaces: 0,
      members: 0,
    });
  });

  it("checks expiry again after local framework response preparation before commit", async () => {
    const admission = await centralAdmission(database.sql);
    const result = await database.sql.query<{ deadline: Date }>(
      "SELECT clock_timestamp() + interval '2 seconds' AS deadline",
    );
    const deadline = result.rows[0]?.deadline;
    if (!(deadline instanceof Date)) throw new Error("deadline_required");
    await expect(
      database.store.withLogin(
        { ...admission, sessionDeadline: deadline },
        "explicit-new",
        async (transaction) => {
          const facts = await issued(transaction);
          expect(facts.expiresAt).toEqual(deadline);
          expect(
            (
              await database.sql.query<{ live: boolean }>(
                "SELECT clock_timestamp() < $1::timestamptz AS live",
                [deadline],
              )
            ).rows,
          ).toEqual([{ live: true }]);
          await database.sql.query(
            "SELECT pg_sleep(GREATEST(0, EXTRACT(EPOCH FROM ($1::timestamptz + interval '1 millisecond' - clock_timestamp()))))",
            [deadline],
          );
          return true;
        },
      ),
    ).rejects.toMatchObject({ reason: "session-not-adopted" });
    expect(await counts()).toEqual({
      users: 0,
      bindings: 0,
      sessions: 0,
      workspaces: 0,
      members: 0,
    });
  });

  it("serializes closure behind concurrent login and keeps the exact immutable fence", async () => {
    const admission = await centralAdmission(database.sql);
    let release: () => void = () => {
      throw new Error("barrier_required");
    };
    let prepared: () => void = () => {
      throw new Error("barrier_required");
    };
    const ready = new Promise<void>((resolve) => {
      prepared = resolve;
    });
    const continueLogin = new Promise<void>((resolve) => {
      release = resolve;
    });
    const state: { session?: CentralSessionFacts } = {};
    const authenticating = database.store.withLogin(
      admission,
      "explicit-new",
      async (transaction) => {
        state.session = await issued(transaction);
        prepared();
        await continueLogin;
        return true;
      },
    );
    let closing:
      | ReturnType<typeof database.store.recordClosureFence>
      | undefined;
    const reference = {
      ...admission,
      closureRevision: 2n,
      participantGeneration: 1n,
      manifestVersion: 1,
    };
    try {
      await Promise.race([
        ready,
        authenticating.then(() => {
          throw new Error("login_completed_before_barrier");
        }),
      ]);
      closing = database.store.recordClosureFence(reference);
      await waitForAccountLock();
    } finally {
      release();
      await Promise.allSettled([authenticating, closing]);
    }
    expect(await authenticating).toBe(true);
    if (closing === undefined || state.session === undefined)
      throw new Error("closure_precondition_required");
    const receipt = await closing;
    const before = await database.prisma.authSession.findUniqueOrThrow({
      where: { id: state.session.sessionId },
    });
    expect(before.revokedAt).not.toBeNull();
    expect(before.expiresAt.getTime()).toBeGreaterThan(Date.now());
    await database.store.withSession(async (transaction) => {
      expect(await transaction.findSession(before.tokenDigest)).toBeNull();
      return true;
    });
    expect(await database.store.recordClosureFence(reference)).toEqual(receipt);
    expect(
      await database.prisma.authSession.findUniqueOrThrow({
        where: { id: before.id },
      }),
    ).toEqual(before);
    await expect(
      database.store.recordClosureFence({
        ...reference,
        participantGeneration: 2n,
      }),
    ).rejects.toMatchObject({ reason: "repair-required" });
    await expect(login(admission)).rejects.toMatchObject({
      reason: "repair-required",
    });
    await expect(
      database.prisma.user.delete({ where: { id: before.userId } }),
    ).rejects.toThrow();
    await expect(
      database.prisma.centralAccountBinding.delete({
        where: { id: before.bindingId },
      }),
    ).rejects.toThrow();
    await expect(
      database.prisma.centralClosedAccountFence.deleteMany(),
    ).rejects.toThrow();
  });

  it("fences an unprovisioned account without creating a User or adopting another owner", async () => {
    const admission = await centralAdmission(database.sql);
    await database.store.recordClosureFence({
      ...admission,
      closureRevision: 2n,
      participantGeneration: 1n,
      manifestVersion: 1,
    });
    await expect(login(admission)).rejects.toMatchObject({
      reason: "repair-required",
    });
    expect(await counts()).toEqual({
      users: 0,
      bindings: 0,
      sessions: 0,
      workspaces: 0,
      members: 0,
    });
    const other = await login(await centralAdmission(database.sql));
    const stranger = await database.prisma.user.create({ data: {} });
    const binding =
      await database.prisma.centralAccountBinding.findUniqueOrThrow({
        where: { id: other.bindingId },
      });
    await expect(
      database.prisma.centralAccountBinding.update({
        where: { id: binding.id },
        data: { userId: stranger.id },
      }),
    ).rejects.toThrow();
    expect(
      await database.prisma.centralAccountBinding.findUniqueOrThrow({
        where: { id: binding.id },
      }),
    ).toEqual(binding);
  });

  it("expands a prior schema without changing legacy rows or compatible reads", async () => {
    if (!adminUrl) throw new Error("auth_test_postgres_admin_url_required");
    const id = randomUUID();
    let original: unknown;
    const snapshot = async (sql: Pool) =>
      (await sql.query('SELECT * FROM "User" ORDER BY "id"')).rows;
    const migrated = await createCentralSessionTestDatabase(
      adminUrl,
      async (sql) => {
        await sql.query(
          `INSERT INTO "User" ("id","githubUserId","githubLogin","primaryEmail","updatedAt")
        VALUES ($1,123,'legacy',NULL,clock_timestamp())`,
          [id],
        );
        original = await snapshot(sql);
      },
    );
    try {
      expect(await snapshot(migrated.sql)).toEqual(original);
      expect(
        await migrated.prisma.user.findUniqueOrThrow({ where: { id } }),
      ).toMatchObject({
        githubUserId: 123n,
        githubLogin: "legacy",
        primaryEmail: null,
      });
      expect(await migrated.prisma.centralAccountBinding.count()).toBe(0);
    } finally {
      await migrated.close();
    }
  });
});
