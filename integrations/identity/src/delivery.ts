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
  copyCentralLifecycleScope,
  type CentralLifecycleDelivery,
  type CentralLifecycleDeliveryPort,
} from "@reviewrouter/features-auth/central-session";
import {
  IdentityIntegrationFailure,
  requireConfiguration,
  type IdentityScope,
} from "./configuration.ts";
import { decodeEvent } from "./wire.ts";

export interface IdentityDeliveryConfiguration extends IdentityScope {
  readonly address: string;
  readonly user: string;
  readonly password: string;
  readonly stream: string;
  readonly durable: string;
  readonly transportSecurity?: "tls" | "loopback-test";
}

/** Consumes a preprovisioned recipient-scoped durable; never creates broker resources. */
export class IdentityLifecycleDelivery implements CentralLifecycleDeliveryPort {
  readonly scope;
  private readonly stop = new AbortController();
  private pull: ConsumerMessages | undefined;
  private pending: Promise<CentralLifecycleDelivery | undefined> | undefined;
  private closing: Promise<void> | undefined;
  private readonly subject: string;

  private constructor(
    config: IdentityDeliveryConfiguration,
    private readonly connection: NatsConnection,
    private readonly consumer: Consumer,
  ) {
    this.scope = Object.freeze(copyCentralLifecycleScope(config));
    this.subject = "identity.lifecycle.v1." + this.scope.consumerId;
  }

  static async create(
    config: IdentityDeliveryConfiguration,
  ): Promise<IdentityLifecycleDelivery> {
    const scope = copyCentralLifecycleScope(config);
    const address = new URL(config.address);
    requireConfiguration(
      address.username === "" &&
        address.password === "" &&
        address.search === "" &&
        address.hash === "" &&
        (address.pathname === "" || address.pathname === "/") &&
        (config.transportSecurity === "loopback-test"
          ? address.protocol === "nats:" &&
            (address.hostname === "127.0.0.1" || address.hostname === "[::1]")
          : (config.transportSecurity === undefined ||
              config.transportSecurity === "tls") &&
            address.protocol === "tls:") &&
        /^[A-Za-z0-9_-]{1,128}$/u.test(config.stream) &&
        /^[A-Za-z0-9_-]{1,128}$/u.test(config.durable) &&
        config.user.length > 0 &&
        config.password.length > 0 &&
        config.password.length <= 4_096,
    );
    const subject = "identity.lifecycle.v1." + scope.consumerId;
    const connection = await connect({
      servers: config.address,
      tls:
        config.transportSecurity === "loopback-test"
          ? null
          : { rejectUnauthorized: true },
      user: config.user,
      pass: config.password,
      inboxPrefix: "_INBOX.identity.consumer." + scope.consumerId,
      timeout: 3_000,
      reconnect: true,
      maxReconnectAttempts: -1,
      ignoreClusterUpdates: true,
      pingInterval: 5_000,
      maxPingOut: 2,
    });
    try {
      const manager = await jetstreamManager(connection, {
        timeout: 3_000,
        checkAPI: false,
      });
      const stream = (await manager.streams.info(config.stream)).config;
      requireConfiguration(
        stream.subjects.length === 1 &&
          stream.subjects[0] === subject &&
          stream.storage === StorageType.File &&
          stream.retention === RetentionPolicy.Limits &&
          stream.discard === DiscardPolicy.New &&
          stream.max_age === 0 &&
          stream.max_msgs > 0 &&
          stream.max_bytes > 0 &&
          stream.max_msg_size > 0 &&
          stream.max_msg_size <= 8_192,
      );
      const consumer = await jetstream(connection, {
        timeout: 3_000,
      }).consumers.get(config.stream, config.durable);
      const policy = (await consumer.info()).config;
      requireConfiguration(
        policy.durable_name === config.durable &&
          policy.filter_subject === subject &&
          (policy.filter_subjects === undefined ||
            policy.filter_subjects.length === 0) &&
          policy.deliver_policy === DeliverPolicy.All &&
          policy.ack_policy === AckPolicy.Explicit &&
          policy.replay_policy === ReplayPolicy.Instant &&
          (policy.ack_wait ?? 0) > 0 &&
          (policy.max_deliver ?? 0) > 0 &&
          (policy.max_ack_pending ?? 0) > 0 &&
          policy.max_batch === 1 &&
          policy.max_bytes === 16_384 &&
          policy.max_expires === 2_000_000_000 &&
          (policy.inactive_threshold === undefined ||
            policy.inactive_threshold === 0),
      );
      return new IdentityLifecycleDelivery(config, connection, consumer);
    } catch {
      await connection.close();
      await connection.closed();
      throw new CentralLifecycleFailure("delivery-incomplete");
    }
  }

  next(signal: AbortSignal): Promise<CentralLifecycleDelivery | undefined> {
    if (this.pending !== undefined || this.closing !== undefined)
      return Promise.reject(new CentralLifecycleFailure("delivery-incomplete"));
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
    // The broker pull expiry pauses during reconnect; this read still settles.
    const reading = AbortSignal.any([active, AbortSignal.timeout(3_000)]);
    reading.throwIfAborted();
    const messages = await this.consumer.fetch({
      max_messages: 1,
      expires: 2_000,
    });
    this.pull = messages;
    let abortClose: Promise<void | Error> | undefined;
    const abort = () => {
      abortClose ??= messages.close();
    };
    reading.addEventListener("abort", abort, { once: true });
    if (reading.aborted) abort();
    let delivery: CentralLifecycleDelivery | undefined;
    let failure: CentralLifecycleFailure | undefined;
    try {
      // A cancelled fetch still needs to drain the client's queued stop.
      for await (const message of messages) {
        reading.throwIfAborted();
        if (
          message.subject !== this.subject ||
          message.data.length === 0 ||
          message.data.length > 4_096
        )
          throw new CentralLifecycleFailure("invalid-evidence");
        const event = decodeEvent(
          fromBinary(AccountLifecycleEventSchema, message.data),
          this.scope,
        );
        let attempted = false;
        delivery = Object.freeze({
          event,
          async acknowledgeConfirmed(ackSignal: AbortSignal): Promise<void> {
            if (attempted)
              throw new CentralLifecycleFailure("delivery-incomplete");
            attempted = true;
            ackSignal.throwIfAborted();
            active.throwIfAborted();
            try {
              if (!(await message.ackAck({ timeout: 3_000 })))
                throw new CentralLifecycleFailure("delivery-incomplete");
              ackSignal.throwIfAborted();
              active.throwIfAborted();
            } catch {
              throw new CentralLifecycleFailure("delivery-incomplete");
            }
          },
        });
        break;
      }
      if (delivery === undefined) reading.throwIfAborted();
    } catch (error) {
      failure = new CentralLifecycleFailure(
        error instanceof CentralLifecycleFailure
          ? error.reason
          : error instanceof IdentityIntegrationFailure &&
              error.reason === "invalid-evidence"
            ? "invalid-evidence"
            : "delivery-incomplete",
      );
    } finally {
      reading.removeEventListener("abort", abort);
      const results = await Promise.allSettled([
        messages.close(),
        messages.closed(),
        abortClose,
      ]);
      this.pull = undefined;
      if (
        failure === undefined &&
        results.some(
          (result) =>
            result.status === "rejected" || result.value instanceof Error,
        )
      )
        failure = new CentralLifecycleFailure("delivery-incomplete");
    }
    if (failure === undefined && reading.aborted)
      failure = new CentralLifecycleFailure("delivery-incomplete");
    if (failure !== undefined) throw failure;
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
      if (closed instanceof Error || pullClosed instanceof Error)
        throw new CentralLifecycleFailure("delivery-incomplete");
    })();
    return this.closing;
  }
}
