import assert from "node:assert/strict";
import { fromBinary } from "@bufbuild/protobuf";
import { AccountLifecycleEventSchema } from "@agent-teams/identity-contracts";
import { connect, type NatsConnection } from "@nats-io/transport-node";
import {
  AckPolicy,
  DeliverPolicy,
  DiscardPolicy,
  ReplayPolicy,
  RetentionPolicy,
  StorageType,
  jetstream,
  jetstreamManager,
  type Consumer,
  type ConsumerMessages,
} from "@nats-io/jetstream";
import {
  CentralLifecycleFailure,
  type CentralLifecycleDelivery,
  type CentralLifecycleDeliveryPort,
} from "@reviewrouter/features-auth/central-session";
import {
  decodeLifecycleEvent,
  lifecycleConsumerInbox,
  lifecycleDurable,
  lifecycleScope,
  lifecycleStream,
  lifecycleSubject,
} from "./lifecycle-wire.ts";
import { writeLifecycleMarker } from "./lifecycle-markers.ts";
import { isInactiveThresholdDisabled } from "./config.ts";

/** One preprovisioned durable pull; the runtime credential cannot create or change broker resources. */
export class TestCentralLifecycleDelivery implements CentralLifecycleDeliveryPort {
  readonly scope = lifecycleScope;
  private readonly stop = new AbortController();
  private pull: ConsumerMessages | undefined;
  private pending: Promise<CentralLifecycleDelivery | undefined> | undefined;
  private closing: Promise<void> | undefined;
  private withholdFirstEligibilityAcknowledgement = true;

  private constructor(
    private readonly connection: NatsConnection,
    private readonly consumer: Consumer,
  ) {}

  static async create(input: {
    readonly address: string;
    readonly user: string;
    readonly password: string;
  }): Promise<TestCentralLifecycleDelivery> {
    const address = new URL(input.address);
    assert.equal(address.origin, "null");
    assert.equal(address.protocol, "nats:");
    assert.equal(address.hostname, "127.0.0.1");
    assert.equal(address.port, "18222");
    assert.ok(address.pathname === "" || address.pathname === "/");
    assert.equal(
      address.username + address.password + address.search + address.hash,
      "",
    );
    assert.equal(input.user, "reviewrouter-delivery");
    assert.match(input.password, /^[0-9a-f]{64}$/u);
    const connection = await connect({
      servers: input.address,
      user: input.user,
      pass: input.password,
      inboxPrefix: lifecycleConsumerInbox,
      timeout: 3_000,
      reconnect: false,
      ignoreClusterUpdates: true,
      pingInterval: 5_000,
      maxPingOut: 2,
    });
    try {
      // The restricted credential can inspect only its declared stream and durable.
      const manager = await jetstreamManager(connection, {
        timeout: 3_000,
        checkAPI: false,
      });
      const stream = (await manager.streams.info(lifecycleStream)).config;
      assert.deepEqual(stream.subjects, [lifecycleSubject]);
      assert.equal(stream.storage, StorageType.File);
      assert.equal(stream.retention, RetentionPolicy.Limits);
      assert.equal(stream.discard, DiscardPolicy.New);
      assert.equal(stream.max_msgs, 256);
      assert.equal(stream.max_bytes, 1_048_576);
      assert.equal(stream.max_msg_size, 8_192);
      assert.equal(stream.max_age, 0);
      assert.equal(stream.num_replicas, 1);
      const consumer = await jetstream(connection, {
        timeout: 3_000,
      }).consumers.get(lifecycleStream, lifecycleDurable);
      const config = (await consumer.info()).config;
      assert.equal(config.durable_name, lifecycleDurable);
      assert.equal(config.filter_subject, lifecycleSubject);
      assert.equal(config.deliver_policy, DeliverPolicy.All);
      assert.equal(config.ack_policy, AckPolicy.Explicit);
      assert.equal(config.replay_policy, ReplayPolicy.Instant);
      assert.equal(config.ack_wait, 10_000_000_000);
      assert.equal(config.max_deliver, 5);
      assert.equal(config.max_ack_pending, 16);
      assert.equal(config.max_batch, 1);
      assert.equal(config.max_bytes, 16_384);
      assert.equal(config.max_expires, 2_000_000_000);
      assert.ok(isInactiveThresholdDisabled(config.inactive_threshold));
      return new TestCentralLifecycleDelivery(connection, consumer);
    } catch {
      await connection.close();
      await connection.closed();
      throw new CentralLifecycleFailure("delivery-incomplete");
    }
  }

  next(signal: AbortSignal): Promise<CentralLifecycleDelivery | undefined> {
    if (this.pending !== undefined || this.closing !== undefined) {
      return Promise.reject(new CentralLifecycleFailure("delivery-incomplete"));
    }
    const work = this.read(signal).finally(() => {
      this.pending = undefined;
    });
    this.pending = work;
    return work;
  }

  private async read(
    signal: AbortSignal,
  ): Promise<CentralLifecycleDelivery | undefined> {
    const active = AbortSignal.any([signal, this.stop.signal]);
    active.throwIfAborted();
    const messages = await this.consumer.fetch({
      max_messages: 1,
      expires: 2_000,
    });
    this.pull = messages;
    let abortClose: Promise<void | Error> | undefined;
    const abort = (): void => {
      abortClose ??= messages.close();
    };
    active.addEventListener("abort", abort, { once: true });
    if (active.aborted) abort();
    let delivery: CentralLifecycleDelivery | undefined;
    let failure: CentralLifecycleFailure | undefined;
    let cleanupFailure: CentralLifecycleFailure | undefined;
    try {
      active.throwIfAborted();
      for await (const message of messages) {
        active.throwIfAborted();
        if (
          message.subject !== lifecycleSubject ||
          message.data.length < 1 ||
          message.data.length > 4_096
        ) {
          throw new CentralLifecycleFailure("invalid-evidence");
        }
        const event = decodeLifecycleEvent(
          fromBinary(AccountLifecycleEventSchema, message.data),
        );
        let attempted = false;
        const withhold = (): boolean => {
          if (
            event.kind !== "eligibility-changed" ||
            message.redelivered ||
            !this.withholdFirstEligibilityAcknowledgement
          )
            return false;
          this.withholdFirstEligibilityAcknowledgement = false;
          return true;
        };
        delivery = Object.freeze({
          event,
          async acknowledgeConfirmed(ackSignal: AbortSignal): Promise<void> {
            if (attempted)
              throw new CentralLifecycleFailure("delivery-incomplete");
            attempted = true;
            ackSignal.throwIfAborted();
            active.throwIfAborted();
            // Explicit TEST fault occurs only after the use case has committed apply.
            // It suppresses the first ACK; it does not simulate a lost server reply.
            if (withhold()) {
              await writeLifecycleMarker("ackWithheld");
              throw new CentralLifecycleFailure("delivery-incomplete");
            }
            try {
              if (!(await message.ackAck({ timeout: 3_000 }))) {
                throw new CentralLifecycleFailure("delivery-incomplete");
              }
              ackSignal.throwIfAborted();
              active.throwIfAborted();
              await writeLifecycleMarker("ackConfirmed");
            } catch {
              throw new CentralLifecycleFailure("delivery-incomplete");
            }
          },
        });
        break;
      }
      if (delivery === undefined) active.throwIfAborted();
    } catch (error) {
      failure = new CentralLifecycleFailure(
        error instanceof CentralLifecycleFailure
          ? error.reason
          : "delivery-incomplete",
      );
    } finally {
      // Settle the owned pull before returning or throwing. Cleanup failure must
      // not replace the original delivery reason.
      active.removeEventListener("abort", abort);
      const results = await Promise.allSettled([
        messages.close(),
        messages.closed(),
        abortClose,
      ]);
      this.pull = undefined;
      if (
        results.some(
          (result) =>
            result.status === "rejected" || result.value instanceof Error,
        )
      ) {
        cleanupFailure = new CentralLifecycleFailure("delivery-incomplete");
      }
    }
    if (failure !== undefined) throw failure;
    if (cleanupFailure !== undefined) throw cleanupFailure;
    return delivery;
  }

  close(): Promise<void> {
    this.closing ??= (async () => {
      this.stop.abort();
      const pulling = this.pull?.close();
      await this.connection.close();
      await this.pending?.catch(() => undefined);
      const closed = await this.connection.closed();
      const pullClosed = await pulling;
      if (closed instanceof Error || pullClosed instanceof Error) {
        throw new CentralLifecycleFailure("delivery-incomplete");
      }
    })();
    return this.closing;
  }
}
