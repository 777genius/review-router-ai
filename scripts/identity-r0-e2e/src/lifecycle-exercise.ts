import assert from "node:assert/strict";
import { join, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Pool } from "pg";
import { command, type OwnedProcess } from "./process.ts";
import { incarnation } from "./config.ts";
import { lifecycleScope } from "./lifecycle-wire.ts";
import {
  readLifecycleMarkerCounts,
  type LifecycleMarkerCounts,
} from "./lifecycle-markers.ts";
import type { OrdinaryLifecycleBroker } from "./lifecycle-nats.ts";

export const ordinaryLifecycleCases = [
  "actual-worker-attached-status-ack",
  "lifecycle-apply-before-ack",
  "suspended-web-denied-before-original-deadline",
  "unacknowledged-commit-redelivered",
  "completed-replay-no-extra-status",
  "active-reconciliation-preserves-revocation",
  "reordered-delivery-preserves-floor",
] as const;

export interface OrdinaryLifecycleExerciseInput {
  readonly worker: OwnedProcess;
  readonly workerLog: string;
  readonly database: Pool;
  readonly producerDatabase: string;
  readonly tokenDigest: string;
  readonly assertWebDenied: () => Promise<void>;
}

export interface OrdinaryLifecycleExerciseResult {
  readonly cases: typeof ordinaryLifecycleCases;
  readonly counts: LifecycleMarkerCounts & {
    readonly brokerDeliveryAttempts: number;
  };
  readonly originalSessionFactsUnchanged: true;
}

interface SessionSnapshot {
  readonly accountId: string;
  readonly authorityId: string;
  readonly authorityIncarnation: string;
  readonly bindingId: string;
  readonly facts: string;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
  readonly now: Date;
}

interface FloorSnapshot {
  readonly accountRevision: string;
  readonly appliedAccountRevision: string | null;
  readonly statusAccountRevision: string | null;
  readonly eligibility: string | null;
  readonly consumerId: string;
  readonly facts: string;
}

interface InboxSnapshot {
  readonly eventId: string;
  readonly accountRevision: string;
  readonly kind: string;
  readonly appliedAt: Date | null;
  readonly facts: string;
}

async function session(
  database: Pool,
  tokenDigest: string,
): Promise<SessionSnapshot> {
  const result = await database.query<SessionSnapshot>(
    'SELECT b."accountId", b."authorityId", b."authorityIncarnation", s."bindingId", ' +
      '(to_jsonb(s) - \'revokedAt\')::text AS facts, s."expiresAt", s."revokedAt", ' +
      'clock_timestamp() AS now FROM "AuthSession" s JOIN "CentralAccountBinding" b ' +
      'ON b.id = s."bindingId" WHERE s."tokenDigest" = $1',
    [tokenDigest],
  );
  assert.equal(result.rows.length, 1);
  const value = result.rows[0];
  assert.ok(value !== undefined);
  assert.equal(value.authorityId, lifecycleScope.authorityId);
  assert.equal(value.authorityIncarnation, lifecycleScope.authorityIncarnation);
  assert.match(
    value.accountId,
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
  );
  assert.ok(
    Number.isFinite(value.expiresAt.getTime()) &&
      Number.isFinite(value.now.getTime()),
  );
  return value;
}

async function state(database: Pool, accountId: string) {
  const tuple = [
    lifecycleScope.authorityId,
    lifecycleScope.authorityIncarnation,
    accountId,
  ];
  const [floors, inbox] = await Promise.all([
    database.query<FloorSnapshot>(
      'SELECT "accountRevision"::text, "appliedAccountRevision"::text, ' +
        '"statusAccountRevision"::text, eligibility, "consumerId", to_jsonb(f)::text AS facts ' +
        'FROM "CentralLifecycleFloor" f WHERE "authorityId"=$1 AND "authorityIncarnation"=$2 AND "accountId"=$3',
      tuple,
    ),
    database.query<InboxSnapshot>(
      'SELECT "eventId", "accountRevision"::text, kind, "appliedAt", to_jsonb(i)::text AS facts ' +
        'FROM "CentralLifecycleInbox" i WHERE "authorityId"=$1 AND "authorityIncarnation"=$2 AND "accountId"=$3 ' +
        'ORDER BY "accountRevision", "eventId"',
      tuple,
    ),
  ]);
  assert.ok(floors.rows.length <= 1);
  const floor = floors.rows[0];
  if (floor !== undefined)
    assert.equal(floor.consumerId, lifecycleScope.consumerId);
  return { floor, inbox: inbox.rows };
}

function applied(value: Awaited<ReturnType<typeof state>>): boolean {
  return (
    value.floor !== undefined &&
    value.floor.accountRevision === value.floor.appliedAccountRevision &&
    value.floor.statusAccountRevision !== null &&
    value.inbox.length > 0 &&
    value.inbox.every((receipt) => receipt.appliedAt !== null)
  );
}

/**
 * Exercise the actual worker, public producer CLI, public Connect and real durable.
 * Only existing producer-authored broker bytes are replayed. All private tuples stay
 * inside this fixture; the returned evidence contains fixed names, counts and a boolean.
 */
export async function exerciseOrdinaryLifecycle(
  context: {
    readonly producer: string;
    readonly logs: string;
    readonly signal: AbortSignal;
    readonly broker: OrdinaryLifecycleBroker;
  },
  input: OrdinaryLifecycleExerciseInput,
): Promise<OrdinaryLifecycleExerciseResult> {
  assert.match(input.tokenDigest, /^[0-9a-f]{64}$/u);
  assert.ok(resolve(input.workerLog).startsWith(resolve(context.logs) + sep));
  const producerUrl = new URL(input.producerDatabase);
  assert.ok(["postgres:", "postgresql:"].includes(producerUrl.protocol));
  assert.ok(["127.0.0.1", "[::1]"].includes(producerUrl.hostname));
  assert.equal(producerUrl.pathname, "/identity_test");
  assert.equal(producerUrl.search + producerUrl.hash, "");
  const pid = input.worker.child.pid;
  assert.ok(pid !== undefined && pid > 0);
  const alive = (): void => {
    context.signal.throwIfAborted();
    context.broker.assertRunning();
    assert.equal(input.worker.child.pid, pid);
    assert.equal(input.worker.child.exitCode, null);
    assert.equal(input.worker.child.signalCode, null);
  };
  const waitFor = async <T>(
    observe: () => Promise<T>,
    accept: (value: T) => boolean,
  ): Promise<T> => {
    const deadline = performance.now() + 30_000;
    for (;;) {
      alive();
      const value = await observe();
      if (accept(value)) return value;
      assert.ok(
        performance.now() < deadline,
        "Actual lifecycle observation deadline expired",
      );
      await delay(50, undefined, { signal: context.signal });
    }
  };
  const original = await session(input.database, input.tokenDigest);
  assert.equal(original.revokedAt, null);
  assert.ok(original.expiresAt > original.now);
  const accountId = original.accountId;
  const observe = async () => ({
    source: await state(input.database, accountId),
    broker: await context.broker.inspect(),
    markers: await readLifecycleMarkerCounts(input.workerLog),
  });
  const initial = await waitFor(
    observe,
    (value) =>
      applied(value.source) &&
      value.source.floor?.eligibility === "active" &&
      value.broker.pending === 0 &&
      value.broker.ackPending === 0 &&
      value.markers.ackConfirmed === 1,
  );
  // The actual Web fixture uses one Keycloak user and one consumer throughout.
  assert.equal(initial.source.inbox.length, 1);
  const attached = initial.source.inbox[0];
  const initialFloor = initial.source.floor;
  assert.ok(attached !== undefined && initialFloor !== undefined);
  assert.equal(attached.kind, "attached");
  assert.equal(initial.broker.messages, 1);
  assert.equal(initial.broker.ackFloor, 1);
  assert.equal(initial.broker.deliveryAttempts, 1);
  assert.deepEqual(initial.markers, {
    statusRequest: 1,
    ackWithheld: 0,
    ackConfirmed: 1,
  });
  assert.equal(
    (await session(input.database, input.tokenDigest)).facts,
    original.facts,
  );
  const completed: string[] = [ordinaryLifecycleCases[0]];

  const transition = async (
    action: "suspend" | "enable",
    revision: string,
  ): Promise<void> => {
    alive();
    assert.match(revision, /^[1-9][0-9]{0,18}$/u);
    const output = await command(
      process.execPath,
      [
        ".test-build/packages/identity/tests/features/account/account-lifecycle.native.js",
        accountId,
        incarnation,
        action,
        revision,
      ],
      context.producer,
      join(context.logs, "r5-" + action + ".log"),
      {
        ...process.env,
        IDENTITY_TEST_DATABASE_URL: input.producerDatabase,
      },
      15_000,
      context.signal,
    );
    assert.deepEqual(JSON.parse(output), { action, committed: true });
  };

  await transition("suspend", initialFloor.accountRevision);
  const suspended = await waitFor(
    observe,
    (value) =>
      applied(value.source) &&
      value.source.floor?.eligibility === "suspended" &&
      value.markers.ackWithheld === 1,
  );
  assert.ok(suspended.source.floor !== undefined);
  assert.ok(
    BigInt(suspended.source.floor.accountRevision) >
      BigInt(initialFloor.accountRevision),
  );
  assert.equal(suspended.broker.ackFloor, initial.broker.ackFloor);
  assert.equal(suspended.broker.ackPending, 1);
  assert.equal(suspended.broker.messages, 2);
  assert.equal(suspended.broker.delivered, 2);
  assert.equal(suspended.markers.statusRequest, 2);
  assert.equal(suspended.markers.ackConfirmed, 1);
  const suspendedReceipt = suspended.source.inbox.find(
    (row) => row.accountRevision === suspended.source.floor?.accountRevision,
  );
  assert.ok(
    suspendedReceipt !== undefined && suspendedReceipt.appliedAt !== null,
  );
  completed.push(ordinaryLifecycleCases[1]);

  const denied = await session(input.database, input.tokenDigest);
  assert.equal(denied.facts, original.facts);
  assert.ok(denied.revokedAt !== null && denied.revokedAt < original.expiresAt);
  assert.ok(denied.now < original.expiresAt);
  await input.assertWebDenied();
  assert.ok(
    Date.now() < original.expiresAt.getTime(),
    "The real browser refusal must occur before the original local expiry",
  );
  completed.push(ordinaryLifecycleCases[2]);

  const redelivered = await waitFor(
    observe,
    (value) =>
      value.broker.ackFloor === 2 &&
      value.broker.pending === 0 &&
      value.broker.ackPending === 0 &&
      value.markers.ackConfirmed === 2,
  );
  assert.equal(redelivered.broker.deliveryAttempts, 3);
  assert.deepEqual(redelivered.markers, {
    statusRequest: 2,
    ackWithheld: 1,
    ackConfirmed: 2,
  });
  assert.equal(redelivered.source.floor?.facts, suspended.source.floor.facts);
  assert.deepEqual(redelivered.source.inbox, suspended.source.inbox);
  completed.push(ordinaryLifecycleCases[3]);

  const duplicateSequence = await context.broker.replay(
    2,
    suspendedReceipt.eventId,
    "completed-replay",
  );
  const duplicate = await waitFor(
    observe,
    (value) =>
      value.broker.ackFloor === duplicateSequence &&
      value.broker.pending === 0 &&
      value.broker.ackPending === 0 &&
      value.markers.ackConfirmed === 3,
  );
  assert.equal(duplicate.broker.deliveryAttempts, 4);
  assert.deepEqual(duplicate.markers, {
    statusRequest: 2,
    ackWithheld: 1,
    ackConfirmed: 3,
  });
  assert.equal(duplicate.source.floor?.facts, redelivered.source.floor?.facts);
  assert.deepEqual(duplicate.source.inbox, redelivered.source.inbox);
  assert.equal(
    (await session(input.database, input.tokenDigest)).facts,
    original.facts,
  );
  completed.push(ordinaryLifecycleCases[4]);

  await transition("enable", suspended.source.floor.accountRevision);
  const active = await waitFor(
    observe,
    (value) =>
      applied(value.source) &&
      value.source.floor?.eligibility === "active" &&
      value.broker.pending === 0 &&
      value.broker.ackPending === 0 &&
      value.markers.ackConfirmed === 4,
  );
  assert.ok(active.source.floor !== undefined);
  assert.ok(
    BigInt(active.source.floor.accountRevision) >
      BigInt(suspended.source.floor.accountRevision),
  );
  assert.deepEqual(active.markers, {
    statusRequest: 3,
    ackWithheld: 1,
    ackConfirmed: 4,
  });
  const afterActivation = await session(input.database, input.tokenDigest);
  assert.equal(afterActivation.facts, original.facts);
  assert.equal(
    afterActivation.revokedAt?.getTime(),
    denied.revokedAt.getTime(),
  );
  await input.assertWebDenied();
  completed.push(ordinaryLifecycleCases[5]);

  const reorderedSequence = await context.broker.replay(
    1,
    attached.eventId,
    "reordered-replay",
  );
  const reordered = await waitFor(
    observe,
    (value) =>
      value.broker.ackFloor === reorderedSequence &&
      value.broker.pending === 0 &&
      value.broker.ackPending === 0 &&
      value.markers.ackConfirmed === 5,
  );
  assert.equal(reordered.broker.deliveryAttempts, 6);
  assert.deepEqual(reordered.markers, {
    statusRequest: 3,
    ackWithheld: 1,
    ackConfirmed: 5,
  });
  assert.equal(reordered.source.floor?.facts, active.source.floor.facts);
  assert.deepEqual(reordered.source.inbox, active.source.inbox);
  assert.equal(reordered.source.inbox.length, 3);
  const final = await session(input.database, input.tokenDigest);
  assert.equal(final.facts, original.facts);
  assert.equal(final.revokedAt?.getTime(), denied.revokedAt.getTime());
  completed.push(ordinaryLifecycleCases[6]);
  alive();
  assert.deepEqual(completed, ordinaryLifecycleCases);
  return {
    cases: ordinaryLifecycleCases,
    counts: {
      ...reordered.markers,
      brokerDeliveryAttempts: reordered.broker.deliveryAttempts,
    },
    originalSessionFactsUnchanged: true,
  };
}
