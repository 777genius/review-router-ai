import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { connect, type NatsConnection } from "@nats-io/transport-node";
import {
  AckPolicy,
  DeliverPolicy,
  DiscardPolicy,
  ReplayPolicy,
  RetentionPolicy,
  StorageType,
  jetstreamManager,
} from "@nats-io/jetstream";
import {
  startNativeNatsProcess,
  type NativeNatsProcess,
} from "./lifecycle-nats-process.ts";
import {
  lifecycleConsumerInbox,
  lifecycleDurable,
  lifecycleScope,
  lifecycleStream,
  lifecycleSubject,
  lifecycleWorkloadClientId,
} from "./lifecycle-wire.ts";
import { TestCentralLifecycleDelivery } from "./lifecycle-delivery.ts";

export const jointGetTokOrigin = "http://127.0.0.1:18182";
export const jointGetTokCookie = "gettok-central-test";
const gettok = Object.freeze({
  consumerId: "gettok",
  deliveryUser: "gettok-delivery",
  stream: "GETTOK_IDENTITY",
  durable: "gettok_identity",
  subject: "identity.lifecycle.v1.gettok",
  inbox: "_INBOX.identity.consumer.gettok",
});
const rr = Object.freeze({
  consumerId: lifecycleScope.consumerId,
  deliveryUser: "reviewrouter-delivery",
  stream: lifecycleStream,
  durable: lifecycleDurable,
  subject: lifecycleSubject,
  inbox: lifecycleConsumerInbox,
});
const credential = (): string => randomBytes(32).toString("hex");

function account(
  scope: typeof gettok | typeof rr,
  secrets: {
    readonly setup: string;
    readonly publisher: string;
    readonly consumer: string;
    readonly inspector: string;
  },
) {
  const reads = [
    "$JS.API.STREAM.INFO." + scope.stream,
    "$JS.API.CONSUMER.INFO." + scope.stream + "." + scope.durable,
  ];
  const user = (
    suffix: string,
    password: string,
    publish: string[],
    subscribe: string[],
  ) => ({
    user:
      suffix === "delivery"
        ? scope.deliveryUser
        : scope.consumerId + "-" + suffix,
    password,
    permissions: {
      publish: { allow: publish },
      subscribe: { allow: subscribe },
    },
  });
  return {
    jetstream: "enabled",
    users: [
      user("setup", secrets.setup, [">"], [">"]),
      user(
        "publisher",
        secrets.publisher,
        [scope.subject],
        ["_INBOX.identity.publisher." + scope.consumerId + ".>"],
      ),
      user(
        "delivery",
        secrets.consumer,
        [
          ...reads,
          "$JS.API.CONSUMER.MSG.NEXT." + scope.stream + "." + scope.durable,
          "$JS.ACK." + scope.stream + "." + scope.durable + ".>",
          "$JS.ACK.*.*." + scope.stream + "." + scope.durable + ".>",
        ],
        [scope.inbox + ".>"],
      ),
      user("inspector", secrets.inspector, reads, [
        "_INBOX.identity.inspect." + scope.consumerId + ".>",
      ]),
    ],
  };
}

async function connection(
  owner: NativeNatsProcess,
  user: string,
  password: string,
  inbox: string,
  signal: AbortSignal,
): Promise<NatsConnection> {
  const deadline = performance.now() + 10_000;
  for (;;) {
    signal.throwIfAborted();
    owner.assertRunning();
    try {
      return await connect({
        servers: owner.address,
        user,
        pass: password,
        inboxPrefix: inbox,
        timeout: 500,
        reconnect: false,
        ignoreClusterUpdates: true,
      });
    } catch {
      assert.ok(performance.now() < deadline, "joint_broker_readiness_expired");
      await delay(50, undefined, { signal });
    }
  }
}

async function realmClients(
  producer: string,
  secrets: {
    readonly rrWorkload: string;
    readonly gettokHuman: string;
    readonly gettokWorkload: string;
    readonly gettokTerminal: string;
  },
) {
  const bytes = await readFile(
    join(producer, "deploy/keycloak/realm-test.json"),
  );
  assert.equal(
    createHash("sha1")
      .update("blob " + bytes.length + "\0")
      .update(bytes)
      .digest("hex"),
    "281ba73cd3f8f179f61177c8acbf1a8526dc1204",
  );
  const realm: unknown = JSON.parse(bytes.toString("utf8"));
  assert.ok(
    realm !== null &&
      typeof realm === "object" &&
      "clients" in realm &&
      Array.isArray(realm.clients),
  );
  const templates: readonly unknown[] = realm.clients;
  const select = (clientId: string): Record<string, unknown> => {
    const matches: unknown[] = templates.filter(
      (item: unknown) =>
        item !== null &&
        typeof item === "object" &&
        "clientId" in item &&
        item.clientId === clientId,
    );
    assert.equal(matches.length, 1);
    const value = matches[0];
    assert.ok(value !== null && typeof value === "object");
    return value as Record<string, unknown>;
  };
  const human = select("gettok-test-bff");
  const workload = select("gettok-test-workload");
  const terminal = select("gettok-test-terminal");
  assert.equal(human.standardFlowEnabled, true);
  assert.equal(human.directAccessGrantsEnabled, false);
  assert.equal(human.publicClient, false);
  assert.equal(workload.standardFlowEnabled, false);
  assert.equal(workload.serviceAccountsEnabled, true);
  assert.deepEqual(workload.defaultClientScopes, [
    "basic",
    "identity.status:read",
  ]);
  assert.equal(terminal.standardFlowEnabled, false);
  assert.equal(terminal.serviceAccountsEnabled, true);
  return {
    realmClient: {
      ...workload,
      clientId: lifecycleWorkloadClientId,
      secret: secrets.rrWorkload,
    },
    gettokRealmClients: [
      {
        ...human,
        secret: secrets.gettokHuman,
        redirectUris: [jointGetTokOrigin + "/api/v1/auth/central/callback"],
        webOrigins: [jointGetTokOrigin],
      },
      { ...workload, secret: secrets.gettokWorkload },
      { ...terminal, secret: secrets.gettokTerminal },
    ],
  };
}

/**
 * One broker owns two fixed, account-isolated consumer namespaces. The actual
 * application credentials can consume only their existing durable; only this
 * disposable setup owner provisions resources. Existing seven-case R5 fixtures
 * and their fault/replay behavior remain separate and unchanged.
 */
export async function prepareJointConsumerFixture(
  producer: string,
  signal: AbortSignal,
) {
  const secrets = [rr, gettok].map(() => ({
    setup: credential(),
    publisher: credential(),
    consumer: credential(),
    inspector: credential(),
  }));
  const rrSecrets = secrets[0];
  const gettokSecrets = secrets[1];
  assert.ok(rrSecrets !== undefined && gettokSecrets !== undefined);
  const clients = {
    rrWorkload: credential(),
    gettokHuman: credential(),
    gettokWorkload: credential(),
    gettokTerminal: credential(),
  };
  const realm = await realmClients(producer, clients);
  const owner = await startNativeNatsProcess(
    {
      accounts: {
        REVIEWROUTER_TEST: account(rr, rrSecrets),
        GETTOK_TEST: account(gettok, gettokSecrets),
      },
    },
    signal,
  );
  const inspectors: {
    scope: typeof rr | typeof gettok;
    connection: NatsConnection;
  }[] = [];
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> =>
    (closing ??= (async () => {
      const results = await Promise.allSettled(
        inspectors.map(async (entry) => {
          await entry.connection.close();
          assert.equal(await entry.connection.closed(), undefined);
        }),
      );
      const stopped = await Promise.allSettled([owner.stop()]);
      const failed = [...results, ...stopped].flatMap((result) =>
        result.status === "rejected" ? [result.reason] : [],
      );
      if (failed.length)
        throw new AggregateError(failed, "joint_broker_cleanup_failed");
    })());
  try {
    for (const [index, scope] of [rr, gettok].entries()) {
      const selected = secrets[index];
      assert.ok(selected !== undefined);
      const setup = await connection(
        owner,
        scope.consumerId + "-setup",
        selected.setup,
        "_INBOX.identity.joint.setup." + scope.consumerId,
        signal,
      );
      let primary: { error: unknown } | undefined;
      try {
        const manager = await jetstreamManager(setup, { timeout: 3_000 });
        await manager.streams.add({
          name: scope.stream,
          subjects: [scope.subject],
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
        await manager.consumers.add(scope.stream, {
          durable_name: scope.durable,
          filter_subject: scope.subject,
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
      } catch (error) {
        primary = { error };
      } finally {
        const result = await Promise.allSettled([
          (async () => {
            await setup.close();
            assert.equal(await setup.closed(), undefined);
          })(),
        ]);
        if (primary === undefined && result[0]?.status === "rejected")
          primary = { error: result[0].reason };
      }
      if (primary !== undefined) throw primary.error;
      inspectors.push({
        scope,
        connection: await connection(
          owner,
          scope.consumerId + "-inspector",
          selected.inspector,
          "_INBOX.identity.inspect." + scope.consumerId,
          signal,
        ),
      });
    }
    // Admit the same restricted RR adapter before starting either application.
    // This construction and close do not pull or acknowledge broker messages.
    const delivery = await TestCentralLifecycleDelivery.create({
      address: owner.address,
      user: rr.deliveryUser,
      password: rrSecrets.consumer,
    });
    await delivery.close();
    const recipients = [rr, gettok].map((scope, index) => ({
      consumerId: scope.consumerId,
      serverUrl: owner.address,
      user: scope.consumerId + "-publisher",
      password: secrets[index]?.publisher,
      stream: scope.stream,
    }));
    assert.ok(recipients.every((item) => typeof item.password === "string"));
    return {
      ...realm,
      identityClient: {
        kind: "workload" as const,
        clientId: lifecycleWorkloadClientId,
        consumerId: lifecycleScope.consumerId,
      },
      identityEnvironment: {
        IDENTITY_LIFECYCLE_RECIPIENTS_JSON: JSON.stringify(recipients),
      },
      gettokIdentityClients: [
        {
          kind: "human",
          clientId: "gettok-test-bff",
          consumerId: "gettok",
          providerControlPolicyId: "gettok-ordinary-login",
          policyVersion: "1",
        },
        {
          kind: "workload",
          clientId: "gettok-test-workload",
          consumerId: "gettok",
        },
        {
          kind: "terminal-workload",
          clientId: "gettok-test-terminal",
          consumerId: "gettok",
        },
      ],
      workerEnvironment: {
        RR_R5_NATS_URL: owner.address,
        RR_R5_NATS_USER: rr.deliveryUser,
        RR_R5_NATS_PASSWORD: rrSecrets.consumer,
        RR_R5_STATUS_CLIENT_SECRET: clients.rrWorkload,
        REVIEW_ROUTER_WORKER_IDLE_MS: "250",
        REVIEW_ROUTER_WORKER_BUSY_MS: "250",
        REVIEW_ROUTER_WORKER_ERROR_MS: "250",
      },
      gettokEnvironment: {
        GETTOK_NATIVE_ORIGIN: jointGetTokOrigin,
        IDENTITY_TEST_CLIENT_SECRET: clients.gettokHuman,
        IDENTITY_TEST_WORKLOAD_SECRET: clients.gettokWorkload,
        IDENTITY_TEST_TERMINAL_SECRET: clients.gettokTerminal,
        GETTOK_NATIVE_NATS_URL: owner.address,
        GETTOK_NATIVE_NATS_USER: gettok.deliveryUser,
        GETTOK_NATIVE_NATS_PASSWORD: gettokSecrets.consumer,
        GETTOK_NATIVE_NATS_STREAM: gettok.stream,
        GETTOK_NATIVE_NATS_DURABLE: gettok.durable,
      },
      assertRunning: owner.assertRunning,
      async inspect() {
        signal.throwIfAborted();
        assert.equal(closing, undefined);
        owner.assertRunning();
        return Promise.all(
          inspectors.map(async (entry) => {
            const manager = await jetstreamManager(entry.connection, {
              timeout: 3_000,
              checkAPI: false,
            });
            const consumer = await manager.consumers.info(
              entry.scope.stream,
              entry.scope.durable,
            );
            const result = {
              consumer: entry.scope.consumerId,
              pending: consumer.num_pending,
              ackPending: consumer.num_ack_pending,
              deliveries: consumer.delivered.consumer_seq,
            };
            assert.ok(
              [result.pending, result.ackPending, result.deliveries].every(
                (item) => Number.isSafeInteger(item) && item >= 0,
              ),
            );
            return result;
          }),
        );
      },
      close,
    };
  } catch (error) {
    const cleanup = await Promise.allSettled([close()]);
    const errors = cleanup.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    throw errors.length
      ? new AggregateError([error, ...errors], "joint_broker_start_failed")
      : error;
  }
}
