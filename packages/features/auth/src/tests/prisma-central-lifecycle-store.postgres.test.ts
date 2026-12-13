import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  centralAdmission,
  centralTestConsumerId,
  createCentralSessionTestDatabase,
  type CentralSessionTestDatabase,
} from "./central-session-postgres-fixture";
import {
  issueLifecycleTestSession,
  lifecycleAccountWhere,
  lifecycleEvent,
  lifecycleLockKey,
  lifecycleObservation,
  lifecycleReceiptWhere,
} from "./central-lifecycle-test-facts";
import { PrismaCentralLifecycleStore } from "../infrastructure/prisma/prisma-central-lifecycle-store";
import { PrismaCentralSessionStore } from "../infrastructure/prisma/prisma-central-session-store";
import type { CentralLifecycleEvent } from "../domain/central-lifecycle";
import type { CentralSessionRead } from "../application/ports/central-session-store-port";

const adminUrl = process.env.AUTH_TEST_POSTGRES_ADMIN_URL;

// Actual Prisma/PG and immutable SQL172 on the owned prior schema. Public transport,
// process ownership and full migrate-deploy are exercised by the separate TEST host.
describe.skipIf(!adminUrl)(
  "ordinary central lifecycle persistence on PostgreSQL",
  () => {
    let database: CentralSessionTestDatabase;
    const scope = {
      authorityId: "identity-test",
      authorityIncarnation: "TEST_central_auth",
      consumerId: centralTestConsumerId,
    };
    let lifecycle: PrismaCentralLifecycleStore;
    beforeAll(async () => {
      if (!adminUrl) throw new Error("auth_test_postgres_admin_url_required");
      database = await createCentralSessionTestDatabase(adminUrl);
      lifecycle = new PrismaCentralLifecycleStore(database.prisma, scope);
    });
    beforeEach(async () => {
      await database.sql
        .query(`TRUNCATE "CentralLifecycleInbox", "CentralLifecycleFloor",
      "AuthSession", "CentralAccountBinding", "CentralClosedAccountFence",
      "WorkspaceMember", "Workspace", "UserExternalIdentity", "User" CASCADE`);
    });
    afterAll(async () => {
      await database?.close();
    });

    async function waiting(event: CentralLifecycleEvent): Promise<void> {
      await expect
        .poll(
          async () => {
            const rows = await database.sql.query<{ waiting: boolean }>(
              `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
         WHERE datname=$1 AND wait_event_type='Lock'
         AND query LIKE '%pg_advisory_xact_lock%') AS waiting`,
              [database.name],
            );
            return rows.rows[0]?.waiting;
          },
          { timeout: 2_000, interval: 10 },
        )
        .toBe(true);
      expect(lifecycleLockKey(event)).toContain(event.accountId);
    }

    async function local(tokenDigest: string) {
      let found: CentralSessionRead | null = null;
      await database.store.withSession(async (transaction) => {
        found = await transaction.findSession(tokenDigest);
        return true;
      });
      return found;
    }

    it("retains prebinding denial across a new store and requires status apply before first admission", async () => {
      const admission = await centralAdmission(database.sql);
      const event = lifecycleEvent(admission);
      expect(await lifecycle.receive(event)).toBe("pending");
      const restarted = new PrismaCentralSessionStore(database.prisma, {
        consumerId: centralTestConsumerId,
      });
      await expect(
        restarted.withLogin(admission, "explicit-new", async () => true),
      ).rejects.toMatchObject({ reason: "stale-admission" });
      expect(await database.prisma.user.count()).toBe(0);
      expect(await database.prisma.centralAccountBinding.count()).toBe(0);
      expect(await database.prisma.workspace.count()).toBe(0);
      expect(await database.prisma.centralLifecycleInbox.count()).toBe(1);
      const original = await lifecycleObservation(database.sql, event);
      await lifecycle.apply(event, original);
      const session = await issueLifecycleTestSession(database, admission);
      expect(session.accountId).toBe(event.accountId);
      expect(await local(session.tokenDigest)).not.toBeNull();
      expect(
        (
          await database.prisma.centralLifecycleInbox.findUniqueOrThrow({
            where: lifecycleReceiptWhere(event),
          })
        ).appliedAt,
      ).not.toBeNull();
    });

    it("does not let even a higher positive admission discharge a pending floor", async () => {
      const admission = await centralAdmission(database.sql);
      const event = lifecycleEvent(admission);
      await lifecycle.receive(event);
      await expect(
        issueLifecycleTestSession(database, {
          ...admission,
          accountRevision: 2n,
          securityEpoch: 2n,
        }),
      ).rejects.toMatchObject({ reason: "stale-admission" });
      const floor =
        await database.prisma.centralLifecycleFloor.findUniqueOrThrow({
          where: lifecycleAccountWhere(event),
        });
      expect(floor.accountRevision).toBe(1n);
      expect(floor.appliedAccountRevision).toBeNull();
      expect(floor.eligibility).toBeNull();
      expect(await database.prisma.user.count()).toBe(0);
    });

    it("requires the immutable configured consumer for admission and delivery reuse", async () => {
      const admission = await centralAdmission(database.sql);
      const event = lifecycleEvent(admission);
      await lifecycle.receive(event);
      const other = new PrismaCentralSessionStore(database.prisma, {
        consumerId: "TEST_other_consumer",
      });
      await expect(
        other.withLogin(admission, "explicit-new", async () => true),
      ).rejects.toMatchObject({ reason: "consumer-scope-conflict" });
      const wrong = new PrismaCentralLifecycleStore(database.prisma, {
        ...scope,
        consumerId: "TEST_other_consumer",
      });
      await expect(
        wrong.receive({
          ...event,
          eventId: randomUUID(),
          consumerId: "TEST_other_consumer",
        }),
      ).rejects.toMatchObject({ reason: "consumer-scope-conflict" });
      expect(await database.prisma.centralLifecycleFloor.count()).toBe(1);
      expect(await database.prisma.centralLifecycleInbox.count()).toBe(1);
    });

    it("idempotently replays the full event and rejects cross-account event-id reuse", async () => {
      const admission = await centralAdmission(database.sql);
      const event = lifecycleEvent(admission);
      await lifecycle.receive(event);
      expect(
        await lifecycle.receive({
          ...event,
          occurredAt: new Date(event.occurredAt.getTime()),
        }),
      ).toBe("pending");
      await expect(
        lifecycle.receive({ ...event, accountId: randomUUID() }),
      ).rejects.toMatchObject({ reason: "event-conflict" });
      await expect(
        lifecycle.receive({
          ...event,
          occurredAt: new Date(event.occurredAt.getTime() + 1),
        }),
      ).rejects.toMatchObject({ reason: "event-conflict" });
      await lifecycle.apply(
        event,
        await lifecycleObservation(database.sql, event),
      );
      expect(await lifecycle.receive(event)).toBe("applied");
      expect(await database.prisma.centralLifecycleInbox.count()).toBe(1);
    });

    it("accepts reordered recipient delivery without regressing its durable floor", async () => {
      const admission = await centralAdmission(database.sql, {
        accountRevision: 3n,
        securityEpoch: 2n,
        attachmentGeneration: 2n,
      });
      const latest = lifecycleEvent(admission);
      await lifecycle.receive(latest);
      const older = {
        ...latest,
        eventId: randomUUID(),
        accountRevision: 1n,
        securityEpoch: 1n,
        attachmentGeneration: 1n,
      };
      await lifecycle.receive(older);
      const floor =
        await database.prisma.centralLifecycleFloor.findUniqueOrThrow({
          where: lifecycleAccountWhere(latest),
        });
      expect([
        floor.accountRevision,
        floor.securityEpoch,
        floor.attachmentGeneration,
      ]).toEqual([3n, 2n, 2n]);
      await expect(
        lifecycle.apply(older, await lifecycleObservation(database.sql, older)),
      ).rejects.toMatchObject({ reason: "stale-status" });
      expect(
        (
          await database.prisma.centralLifecycleInbox.findUniqueOrThrow({
            where: lifecycleReceiptWhere(older),
          })
        ).appliedAt,
      ).toBeNull();
    });

    it("rejects contradictory counters at one account revision without another receipt", async () => {
      const admission = await centralAdmission(database.sql);
      const event = lifecycleEvent(admission);
      await lifecycle.receive(event);
      await expect(
        lifecycle.receive({
          ...event,
          eventId: randomUUID(),
          securityEpoch: 2n,
        }),
      ).rejects.toMatchObject({ reason: "counter-conflict" });
      expect(await database.prisma.centralLifecycleInbox.count()).toBe(1);
    });

    it("rechecks a delayed status against the newer account floor", async () => {
      const admission = await centralAdmission(database.sql);
      const event = lifecycleEvent(admission);
      await lifecycle.receive(event);
      const delayed = await lifecycleObservation(database.sql, event);
      await lifecycle.receive({
        ...event,
        eventId: randomUUID(),
        accountRevision: 2n,
        securityEpoch: 2n,
      });
      await expect(lifecycle.apply(event, delayed)).rejects.toMatchObject({
        reason: "stale-status",
      });
      const row = await database.prisma.centralLifecycleInbox.findUniqueOrThrow(
        {
          where: lifecycleReceiptWhere(event),
        },
      );
      expect(row.appliedAt).toBeNull();
    });

    it("clears pending denial with compatible ACTIVE facts without renewing original session deadlines", async () => {
      const admission = await centralAdmission(database.sql);
      const session = await issueLifecycleTestSession(database, admission);
      const before = await database.prisma.authSession.findUniqueOrThrow({
        where: { id: session.sessionId },
      });
      const event = lifecycleEvent(admission, { accountRevision: 2n });
      await lifecycle.receive(event);
      expect(await local(session.tokenDigest)).toBeNull();
      await lifecycle.apply(
        event,
        await lifecycleObservation(database.sql, event),
      );
      expect(await local(session.tokenDigest)).not.toBeNull();
      const after = await database.prisma.authSession.findUniqueOrThrow({
        where: { id: session.sessionId },
      });
      expect(after).toEqual(before);
    });

    it("never restores an old issued epoch or attachment after suspension and reactivation", async () => {
      const admission = await centralAdmission(database.sql);
      const session = await issueLifecycleTestSession(database, admission);
      const suspended = lifecycleEvent(admission, {
        accountRevision: 2n,
        securityEpoch: 2n,
      });
      await lifecycle.receive(suspended);
      await lifecycle.apply(
        suspended,
        await lifecycleObservation(database.sql, suspended, {
          eligibility: "suspended",
        }),
      );
      const revoked = await database.prisma.authSession.findUniqueOrThrow({
        where: { id: session.sessionId },
      });
      expect(revoked.revokedAt).not.toBeNull();
      const active = {
        ...suspended,
        eventId: randomUUID(),
        accountRevision: 3n,
        attachmentGeneration: 2n,
      };
      await lifecycle.receive(active);
      await lifecycle.apply(
        active,
        await lifecycleObservation(database.sql, active),
      );
      expect(await local(session.tokenDigest)).toBeNull();
      const after = await database.prisma.authSession.findUniqueOrThrow({
        where: { id: session.sessionId },
      });
      expect(after).toEqual(revoked);
    });

    it("ordinary CLOSED denies without fabricating or blocking the original terminal receipt", async () => {
      const admission = await centralAdmission(database.sql);
      const session = await issueLifecycleTestSession(database, admission);
      const event = lifecycleEvent(admission, {
        accountRevision: 2n,
        securityEpoch: 2n,
      });
      await lifecycle.receive(event);
      await lifecycle.apply(
        event,
        await lifecycleObservation(database.sql, event, {
          eligibility: "closed",
        }),
      );
      expect(await database.prisma.centralClosedAccountFence.count()).toBe(0);
      const beforeTerminal =
        await database.prisma.centralAccountBinding.findUniqueOrThrow({
          where: lifecycleAccountWhere(event),
        });
      expect(beforeTerminal.observedAccountRevision).toBe(1n);
      expect(beforeTerminal.closedAt).toBeNull();
      expect(await local(session.tokenDigest)).toBeNull();
      await expect(
        database.store.recordClosureFence({
          authorityId: event.authorityId,
          authorityIncarnation: event.authorityIncarnation,
          accountId: event.accountId,
          closureRevision: 2n,
          participantGeneration: 1n,
          manifestVersion: 1,
        }),
      ).resolves.toBeDefined();
      expect(await database.prisma.centralClosedAccountFence.count()).toBe(1);
      await expect(
        issueLifecycleTestSession(database, {
          ...admission,
          accountRevision: 3n,
          securityEpoch: 2n,
        }),
      ).rejects.toMatchObject({ reason: "repair-required" });
    });

    it("applies the ordinary CLOSED status after the terminal fence already closed the binding", async () => {
      const admission = await centralAdmission(database.sql);
      await issueLifecycleTestSession(database, admission);
      const event = lifecycleEvent(admission, {
        accountRevision: 2n,
        securityEpoch: 2n,
      });
      await lifecycle.receive(event);
      await database.store.recordClosureFence({
        authorityId: event.authorityId,
        authorityIncarnation: event.authorityIncarnation,
        accountId: event.accountId,
        closureRevision: 2n,
        participantGeneration: 1n,
        manifestVersion: 1,
      });
      await expect(
        lifecycle.apply(
          event,
          await lifecycleObservation(database.sql, event, {
            eligibility: "closed",
          }),
        ),
      ).resolves.toBeUndefined();
      const floor =
        await database.prisma.centralLifecycleFloor.findUniqueOrThrow({
          where: lifecycleAccountWhere(event),
        });
      expect(floor).toMatchObject({
        eligibility: "closed",
        appliedAccountRevision: 2n,
        securityEpoch: 2n,
      });
    });

    it("checks the original guard after an actual account lock wait despite mutated caller fields", async () => {
      const admission = await centralAdmission(database.sql);
      const event = lifecycleEvent(admission);
      await lifecycle.receive(event);
      const original = await lifecycleObservation(database.sql, event);
      let live = true;
      const observation = { ...original, valid: () => live };
      const held = await database.sql.connect();
      let pending: Promise<void> | undefined;
      try {
        await held.query("BEGIN");
        await held.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
          [lifecycleLockKey(event)],
        );
        pending = lifecycle.apply(event, observation);
        const refused = expect(pending).rejects.toMatchObject({
          reason: "expired-status",
        });
        await waiting(event);
        live = false;
        observation.valid = () => true;
        observation.expiresAt.setTime(observation.expiresAt.getTime() + 60_000);
        observation.status.validUntil.setTime(
          observation.status.validUntil.getTime() + 60_000,
        );
        await held.query("COMMIT");
        await refused;
      } finally {
        await held.query("ROLLBACK");
        held.release();
        await pending?.catch(() => undefined);
      }
      expect(
        (
          await database.prisma.centralLifecycleInbox.findUniqueOrThrow({
            where: lifecycleReceiptWhere(event),
          })
        ).appliedAt,
      ).toBeNull();
      expect(
        (
          await database.prisma.centralLifecycleFloor.findUniqueOrThrow({
            where: lifecycleAccountWhere(event),
          })
        ).appliedAccountRevision,
      ).toBeNull();
    });

    it("expires the original status budget during a real PostgreSQL account lock wait", async () => {
      const admission = await centralAdmission(database.sql);
      const event = lifecycleEvent(admission);
      await lifecycle.receive(event);
      const held = await database.sql.connect();
      let pending: Promise<void> | undefined;
      try {
        await held.query("BEGIN");
        await held.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
          [lifecycleLockKey(event)],
        );
        const clock = await database.sql.query<{ now: Date }>(
          "SELECT clock_timestamp() AS now",
        );
        const now = clock.rows[0]?.now;
        if (!(now instanceof Date)) throw new Error("database_clock_required");
        const observation = await lifecycleObservation(database.sql, event, {
          validUntil: new Date(now.getTime() + 3_000),
        });
        pending = lifecycle.apply(event, observation);
        const refused = expect(pending).rejects.toMatchObject({
          reason: "expired-status",
        });
        await waiting(event);
        expect(observation.valid()).toBe(true);
        await expect
          .poll(
            async () => {
              const rows = await database.sql.query<{ expired: boolean }>(
                "SELECT clock_timestamp() >= $1::timestamptz AS expired",
                [observation.expiresAt],
              );
              return rows.rows[0]?.expired;
            },
            { timeout: 3_500, interval: 20 },
          )
          .toBe(true);
        await held.query("COMMIT");
        await refused;
      } finally {
        await held.query("ROLLBACK");
        held.release();
        await pending?.catch(() => undefined);
      }
      expect(
        (
          await database.prisma.centralLifecycleInbox.findUniqueOrThrow({
            where: lifecycleReceiptWhere(event),
          })
        ).appliedAt,
      ).toBeNull();
    });

    it("copies status scalars and cutoff dates before awaiting the account lock", async () => {
      const admission = await centralAdmission(database.sql);
      const event = lifecycleEvent(admission);
      await lifecycle.receive(event);
      const original = await lifecycleObservation(database.sql, event);
      const status = { ...original.status };
      const observation = { ...original, status };
      const held = await database.sql.connect();
      let pending: Promise<void> | undefined;
      try {
        await held.query("BEGIN");
        await held.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
          [lifecycleLockKey(event)],
        );
        pending = lifecycle.apply(event, observation);
        const settled = expect(pending).resolves.toBeUndefined();
        await waiting(event);
        status.accountRevision = 100n;
        status.securityEpoch = 100n;
        status.authenticationCutoff.setTime(status.observedAt.getTime());
        await held.query("COMMIT");
        await settled;
      } finally {
        await held.query("ROLLBACK");
        held.release();
        await pending?.catch(() => undefined);
      }
      const floor =
        await database.prisma.centralLifecycleFloor.findUniqueOrThrow({
          where: lifecycleAccountWhere(event),
        });
      expect(floor.accountRevision).toBe(1n);
      expect(floor.securityEpoch).toBe(1n);
      expect(floor.authenticationCutoff?.getTime()).toBe(0);
    });

    it("rolls back status and local revocation if the final receipt update fails", async () => {
      const admission = await centralAdmission(database.sql);
      const session = await issueLifecycleTestSession(database, admission);
      const event = lifecycleEvent(admission, {
        accountRevision: 2n,
        securityEpoch: 2n,
      });
      await lifecycle.receive(event);
      await database.sql.query(`
      CREATE FUNCTION reject_lifecycle_apply() RETURNS trigger LANGUAGE plpgsql AS
      'BEGIN RAISE EXCEPTION ''TEST receipt failure''; END';
      CREATE TRIGGER reject_lifecycle_apply BEFORE UPDATE ON "CentralLifecycleInbox"
      FOR EACH ROW EXECUTE FUNCTION reject_lifecycle_apply()`);
      try {
        await expect(
          lifecycle.apply(
            event,
            await lifecycleObservation(database.sql, event, {
              eligibility: "suspended",
            }),
          ),
        ).rejects.toThrow();
      } finally {
        await database.sql.query(
          'DROP TRIGGER reject_lifecycle_apply ON "CentralLifecycleInbox"; DROP FUNCTION reject_lifecycle_apply()',
        );
      }
      expect(
        (
          await database.prisma.authSession.findUniqueOrThrow({
            where: { id: session.sessionId },
          })
        ).revokedAt,
      ).toBeNull();
      const floor =
        await database.prisma.centralLifecycleFloor.findUniqueOrThrow({
          where: lifecycleAccountWhere(event),
        });
      expect(floor.appliedAccountRevision).toBe(1n);
      expect(
        (
          await database.prisma.centralLifecycleInbox.findUniqueOrThrow({
            where: lifecycleReceiptWhere(event),
          })
        ).appliedAt,
      ).toBeNull();
    });

    it("enforces immutable receipt scope and a nondeleting monotonic floor in PostgreSQL", async () => {
      const admission = await centralAdmission(database.sql);
      const event = lifecycleEvent(admission);
      await lifecycle.receive(event);
      await expect(
        database.sql.query(
          'UPDATE "CentralLifecycleFloor" SET "consumerId"=$1',
          ["TEST_other"],
        ),
      ).rejects.toThrow();
      await expect(
        database.sql.query('DELETE FROM "CentralLifecycleFloor"'),
      ).rejects.toThrow();
      await expect(
        database.sql.query(
          'UPDATE "CentralLifecycleInbox" SET "accountId"=$1',
          [randomUUID()],
        ),
      ).rejects.toThrow();
      await expect(
        database.sql.query('DELETE FROM "CentralLifecycleInbox"'),
      ).rejects.toThrow();
      await lifecycle.apply(
        event,
        await lifecycleObservation(database.sql, event),
      );
      await expect(
        database.sql.query(
          'UPDATE "CentralLifecycleInbox" SET "appliedAt"=NULL, "appliedAccountRevision"=NULL',
        ),
      ).rejects.toThrow();
      await expect(
        database.sql.query(
          'UPDATE "CentralLifecycleFloor" SET "accountRevision"=0',
        ),
      ).rejects.toThrow();
    });
  },
);
