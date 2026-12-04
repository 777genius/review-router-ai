import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { connect, type NatsConnection } from "@nats-io/transport-node";
import { fromBinary } from "@bufbuild/protobuf";
import { AccountLifecycleEventSchema } from "@agent-teams/identity-contracts";
import {
  AckPolicy,
  DeliverPolicy,
  DiscardPolicy,
  ReplayPolicy,
  RetentionPolicy,
  StorageType,
  jetstream,
  jetstreamManager,
} from "@nats-io/jetstream";
import { TestCentralLifecycleDelivery } from "./lifecycle-delivery.ts";
import {
  startNativeNatsProcess,
  type NativeNatsProcess,
} from "./lifecycle-nats-process.ts";
import {
  decodeLifecycleEvent,
  lifecycleConsumerInbox,
  lifecycleDurable,
  lifecycleScope,
  lifecycleStream,
  lifecycleSubject,
} from "./lifecycle-wire.ts";

const inspectorInbox = "_INBOX.identity.inspect." + lifecycleScope.consumerId;
const secret = (): string => randomBytes(32).toString("hex");

export interface LifecycleBrokerObservation {
  readonly messages: number;
  readonly pending: number;
  readonly ackPending: number;
  readonly ackFloor: number;
  readonly delivered: number;
  readonly deliveryAttempts: number;
  readonly redelivered: number;
}

export interface OrdinaryLifecycleBroker {
  readonly recipient: {
    readonly consumerId: string;
    readonly serverUrl: string;
    readonly user: "identity-publisher";
    readonly password: string;
    readonly stream: string;
  };
  readonly workerEnvironment: Readonly<Record<string, string>>;
  assertRunning(): void;
  inspect(): Promise<LifecycleBrokerObservation>;
  replay(
    sequence: number,
    eventId: string,
    label: "completed-replay" | "reordered-replay",
  ): Promise<number>;
  close(): Promise<void>;
}

function user(
  name: string,
  password: string,
  publish: readonly string[],
  subscribe: readonly string[],
) {
  return {
    user: name,
    password,
    permissions: {
      publish: { allow: publish },
      subscribe: { allow: subscribe },
    },
  };
}

function configuration(
  secrets: Readonly<
    Record<"setup" | "publisher" | "consumer" | "inspector" | "other", string>
  >,
) {
  const reads = [
    "$JS.API.STREAM.INFO." + lifecycleStream,
    "$JS.API.CONSUMER.INFO." + lifecycleStream + "." + lifecycleDurable,
  ];
  return {
    accounts: {
      REVIEWROUTER_TEST: {
        jetstream: "enabled",
        users: [
          user("identity-setup", secrets.setup, [">"], [">"]),
          user(
            "identity-publisher",
            secrets.publisher,
            [lifecycleSubject],
            ["_INBOX.identity.publisher." + lifecycleScope.consumerId + ".>"],
          ),
          user(
            "reviewrouter-delivery",
            secrets.consumer,
            [
              ...reads,
              "$JS.API.CONSUMER.MSG.NEXT." +
                lifecycleStream +
                "." +
                lifecycleDurable,
              "$JS.ACK." + lifecycleStream + "." + lifecycleDurable + ".>",
              "$JS.ACK.*.*." + lifecycleStream + "." + lifecycleDurable + ".>",
            ],
            [lifecycleConsumerInbox + ".>"],
          ),
          user("reviewrouter-inspector", secrets.inspector, reads, [
            inspectorInbox + ".>",
          ]),
        ],
      },
      OTHER_TEST: {
        jetstream: "enabled",
        users: [user("other-setup", secrets.other, [">"], [">"])],
      },
    },
  };
}

async function setupConnection(
  owner: NativeNatsProcess,
  name: string,
  password: string,
  signal: AbortSignal,
): Promise<NatsConnection> {
  const deadline = performance.now() + 10_000;
  for (;;) {
    signal.throwIfAborted();
    owner.assertRunning();
    try {
      return await connect({
        servers: owner.address,
        user: name,
        pass: password,
        timeout: 500,
        reconnect: false,
        ignoreClusterUpdates: true,
      });
    } catch {
      assert.ok(
        performance.now() < deadline,
        "TEST NATS authenticated readiness expired",
      );
      await delay(50, undefined, { signal });
    }
  }
}

async function provision(connection: NatsConnection, name: string) {
  const manager = await jetstreamManager(connection, { timeout: 3_000 });
  await manager.streams.add({
    name,
    subjects: [lifecycleSubject],
    storage: StorageType.File,
    retention: RetentionPolicy.Limits,
    discard: DiscardPolicy.New,
    max_msgs: 256,
    max_bytes: 1_048_576,
    max_msg_size: 8_192,
    max_age: 0,
    duplicate_window: 60_000_000_000,
    num_replicas: 1,
  });
  return manager;
}

/**
 * Own one disposable official broker and exact account-isolated resources.
 * Runtime credentials cannot provision, mutate, inspect another stream or publish events.
 * Replay reads an already stored producer payload unchanged under the fixture-only setup role.
 */
export async function prepareOrdinaryLifecycleBroker(
  signal: AbortSignal,
): Promise<OrdinaryLifecycleBroker> {
  const secrets = {
    setup: secret(),
    publisher: secret(),
    consumer: secret(),
    inspector: secret(),
    other: secret(),
  };
  const owner = await startNativeNatsProcess(configuration(secrets), signal);
  const provisioning: NatsConnection[] = [];
  let inspector: NatsConnection | undefined;
  let acquired = false;
  try {
    const setup = await setupConnection(
      owner,
      "identity-setup",
      secrets.setup,
      signal,
    );
    provisioning.push(setup);
    const manager = await provision(setup, lifecycleStream);
    await manager.consumers.add(lifecycleStream, {
      durable_name: lifecycleDurable,
      filter_subject: lifecycleSubject,
      deliver_policy: DeliverPolicy.All,
      ack_policy: AckPolicy.Explicit,
      replay_policy: ReplayPolicy.Instant,
      ack_wait: 10_000_000_000,
      max_deliver: 5,
      max_ack_pending: 16,
      max_batch: 1,
      max_bytes: 16_384,
      max_expires: 2_000_000_000,
      inactive_threshold: 0,
      num_replicas: 1,
    });
    const other = await setupConnection(
      owner,
      "other-setup",
      secrets.other,
      signal,
    );
    provisioning.push(other);
    const foreign = await provision(other, "OTHER_IDENTITY_TEST");
    const foreignAck = await jetstream(other).publish(
      lifecycleSubject,
      new Uint8Array([1]),
      {
        msgID: "reviewrouter-account-isolation-control",
        timeout: 3_000,
        retries: 1,
        expect: { streamName: "OTHER_IDENTITY_TEST" },
      },
    );
    assert.equal(foreignAck.stream, "OTHER_IDENTITY_TEST");
    assert.equal(
      (await foreign.streams.info("OTHER_IDENTITY_TEST")).state.messages,
      1,
    );
    assert.equal(
      (await manager.streams.info(lifecycleStream)).state.messages,
      0,
    );

    inspector = await connect({
      servers: owner.address,
      user: "reviewrouter-inspector",
      pass: secrets.inspector,
      inboxPrefix: inspectorInbox,
      timeout: 3_000,
      reconnect: false,
      ignoreClusterUpdates: true,
    });
    const inspection = await jetstreamManager(inspector, {
      timeout: 3_000,
      checkAPI: false,
    });
    await inspection.streams.info(lifecycleStream);
    await assert.rejects(inspection.streams.info("OTHER_IDENTITY_TEST"));
    const runtime = await connect({
      servers: owner.address,
      user: "reviewrouter-delivery",
      pass: secrets.consumer,
      inboxPrefix: lifecycleConsumerInbox,
      timeout: 3_000,
      reconnect: false,
      ignoreClusterUpdates: true,
    });
    provisioning.push(runtime);
    const runtimeManager = await jetstreamManager(runtime, {
      timeout: 3_000,
      checkAPI: false,
    });
    await runtimeManager.consumers.info(lifecycleStream, lifecycleDurable);
    await assert.rejects(runtimeManager.streams.info("OTHER_IDENTITY_TEST"));
    // Qualify cancellation between fetch creation and iterator startup against
    // the same restricted native consumer used by the real Web run.
    const delivery = await TestCentralLifecycleDelivery.create({
      address: owner.address,
      user: "reviewrouter-delivery",
      password: secrets.consumer,
    });
    const cancelled = new AbortController();
    const receiving = delivery.next(cancelled.signal);
    cancelled.abort();
    let cancellationTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all([
          assert.rejects(receiving, { reason: "delivery-incomplete" }),
          delivery.close(),
        ]),
        new Promise<never>((_resolve, reject) => {
          cancellationTimer = setTimeout(
            () => reject(new Error("TEST delivery cancellation did not join")),
            3_000,
          );
        }),
      ]);
    } finally {
      clearTimeout(cancellationTimer);
    }

    let closing: Promise<void> | undefined;
    const privateWork = new Set<Promise<unknown>>();
    const ownedInspector = inspector;
    const retained = <T>(work: Promise<T>): Promise<T> => {
      privateWork.add(work);
      return work.finally(() => {
        privateWork.delete(work);
      });
    };
    const assertOpen = (): void => {
      signal.throwIfAborted();
      assert.equal(closing, undefined, "TEST broker owner is closing");
      owner.assertRunning();
    };
    const inspect = (): Promise<LifecycleBrokerObservation> => {
      assertOpen();
      return retained(
        (async () => {
          const [stream, consumer] = await Promise.all([
            inspection.streams.info(lifecycleStream),
            inspection.consumers.info(lifecycleStream, lifecycleDurable),
          ]);
          const value = {
            messages: stream.state.messages,
            pending: consumer.num_pending,
            ackPending: consumer.num_ack_pending,
            ackFloor: consumer.ack_floor.stream_seq,
            delivered: consumer.delivered.stream_seq,
            deliveryAttempts: consumer.delivered.consumer_seq,
            redelivered: consumer.num_redelivered,
          };
          assert.ok(
            Object.values(value).every(
              (item) => Number.isSafeInteger(item) && item >= 0,
            ),
          );
          return Object.freeze(value);
        })(),
      );
    };
    const replay = (
      sequence: number,
      eventId: string,
      label: "completed-replay" | "reordered-replay",
    ): Promise<number> => {
      assertOpen();
      assert.ok(Number.isSafeInteger(sequence) && sequence > 0);
      assert.match(
        eventId,
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
      );
      assert.ok(label === "completed-replay" || label === "reordered-replay");
      return retained(
        (async () => {
          const connection = await setupConnection(
            owner,
            "identity-setup",
            secrets.setup,
            signal,
          );
          try {
            const selected = await jetstreamManager(connection, {
              timeout: 3_000,
            });
            const original = await selected.streams.getMessage(
              lifecycleStream,
              { seq: sequence },
            );
            assert.ok(original !== null, "TEST replay message is missing");
            assert.equal(original.subject, lifecycleSubject);
            assert.ok(
              original.data.length > 0 && original.data.length <= 4_096,
            );
            assert.equal(
              decodeLifecycleEvent(
                fromBinary(AccountLifecycleEventSchema, original.data),
              ).eventId,
              eventId,
            );
            const ack = await jetstream(connection).publish(
              lifecycleSubject,
              original.data,
              {
                msgID: "reviewrouter-" + label,
                timeout: 3_000,
                retries: 1,
                expect: { streamName: lifecycleStream },
              },
            );
            assert.equal(ack.stream, lifecycleStream);
            assert.equal(ack.duplicate, false);
            assert.ok(Number.isSafeInteger(ack.seq) && ack.seq > sequence);
            return ack.seq;
          } finally {
            await connection.close();
            assert.equal(await connection.closed(), undefined);
          }
        })(),
      );
    };
    owner.assertRunning();
    acquired = true;
    return {
      recipient: {
        consumerId: lifecycleScope.consumerId,
        serverUrl: owner.address,
        user: "identity-publisher",
        password: secrets.publisher,
        stream: lifecycleStream,
      },
      workerEnvironment: {
        RR_R5_NATS_URL: owner.address,
        RR_R5_NATS_USER: "reviewrouter-delivery",
        RR_R5_NATS_PASSWORD: secrets.consumer,
        REVIEW_ROUTER_WORKER_IDLE_MS: "250",
        REVIEW_ROUTER_WORKER_BUSY_MS: "250",
        REVIEW_ROUTER_WORKER_ERROR_MS: "250",
      },
      assertRunning: owner.assertRunning,
      inspect,
      replay,
      close: () =>
        (closing ??= (async () => {
          const results = await Promise.allSettled([...privateWork]);
          await ownedInspector.close();
          const closed = await ownedInspector.closed();
          await owner.stop();
          assert.equal(closed, undefined);
          assert.ok(
            results.every((result) => result.status === "fulfilled"),
            "TEST broker work settled before shutdown",
          );
        })()),
    };
  } finally {
    const results = await Promise.allSettled(
      provisioning.map(async (connection) => {
        await connection.close();
        assert.equal(await connection.closed(), undefined);
      }),
    );
    const failed = results.some((result) => result.status === "rejected");
    if (!acquired || failed) {
      await inspector?.close();
      await inspector?.closed();
      await owner.stop();
    }
    assert.equal(
      failed,
      false,
      "TEST setup connections close before custody transfer",
    );
  }
}
