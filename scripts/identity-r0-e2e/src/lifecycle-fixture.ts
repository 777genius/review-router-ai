import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import {
  exerciseOrdinaryLifecycle,
  ordinaryLifecycleCases,
  type OrdinaryLifecycleExerciseInput,
  type OrdinaryLifecycleExerciseResult,
} from "./lifecycle-exercise.ts";
import { prepareOrdinaryLifecycleBroker } from "./lifecycle-nats.ts";
import { lifecycleScope, lifecycleWorkloadClientId } from "./lifecycle-wire.ts";

export { ordinaryLifecycleCases };
export type { OrdinaryLifecycleExerciseInput, OrdinaryLifecycleExerciseResult };

export interface OrdinaryLifecycleFixture {
  readonly workerEnvironment: Readonly<Record<string, string>>;
  readonly identityEnvironment: Readonly<
    Record<"IDENTITY_LIFECYCLE_RECIPIENTS_JSON", string>
  >;
  readonly identityClient: Readonly<{
    kind: "workload";
    clientId: string;
    consumerId: string;
  }>;
  readonly realmClient: Readonly<Record<string, unknown>>;
  exercise(
    input: OrdinaryLifecycleExerciseInput,
  ): Promise<OrdinaryLifecycleExerciseResult>;
  close(): Promise<void>;
}

async function workloadRealmClient(producer: string, secret: string) {
  const raw = await readFile(join(producer, "deploy/keycloak/realm-test.json"));
  assert.equal(
    createHash("sha1")
      .update("blob " + raw.length + "\0")
      .update(raw)
      .digest("hex"),
    "281ba73cd3f8f179f61177c8acbf1a8526dc1204",
  );
  const realm: unknown = JSON.parse(raw.toString("utf8"));
  assert.ok(
    realm !== null &&
      typeof realm === "object" &&
      "clients" in realm &&
      Array.isArray(realm.clients),
  );
  const template: unknown = realm.clients.find(
    (value: unknown) =>
      value !== null &&
      typeof value === "object" &&
      "clientId" in value &&
      value.clientId === "gettok-test-workload",
  );
  assert.ok(
    template !== null &&
      typeof template === "object" &&
      "serviceAccountsEnabled" in template &&
      template.serviceAccountsEnabled === true &&
      "publicClient" in template &&
      template.publicClient === false &&
      "standardFlowEnabled" in template &&
      template.standardFlowEnabled === false &&
      "implicitFlowEnabled" in template &&
      template.implicitFlowEnabled === false &&
      "directAccessGrantsEnabled" in template &&
      template.directAccessGrantsEnabled === false &&
      "fullScopeAllowed" in template &&
      template.fullScopeAllowed === false &&
      "defaultClientScopes" in template &&
      "optionalClientScopes" in template &&
      "attributes" in template,
  );
  assert.deepEqual(template.defaultClientScopes, [
    "basic",
    "identity.status:read",
  ]);
  assert.deepEqual(template.optionalClientScopes, []);
  assert.deepEqual(template.attributes, {
    "oauth2.device.authorization.grant.enabled": "false",
    "oidc.ciba.grant.enabled": "false",
    "standard.token.exchange.enabled": "false",
  });
  return Object.freeze({
    ...template,
    clientId: lifecycleWorkloadClientId,
    secret,
  });
}

/**
 * One fixture owns broker bootstrap, private credentials and its actual lifecycle exercise.
 * The outer actual-host runner owns full migrate-deploy, Keycloak, Identity, Web and worker;
 * it stops those processes before closing this broker. This fixture owns no shared pool.
 */
export async function prepareOrdinaryLifecycleFixture(context: {
  readonly root: string;
  readonly producer: string;
  readonly logs: string;
  readonly signal: AbortSignal;
}): Promise<OrdinaryLifecycleFixture> {
  assert.ok(
    isAbsolute(context.root) &&
      isAbsolute(context.producer) &&
      isAbsolute(context.logs),
  );
  context.signal.throwIfAborted();
  const workloadSecret = randomBytes(32).toString("hex");
  const realmClient = await workloadRealmClient(
    context.producer,
    workloadSecret,
  );
  const broker = await prepareOrdinaryLifecycleBroker(context.signal);
  let started = false;
  let work: Promise<OrdinaryLifecycleExerciseResult> | undefined;
  let closing: Promise<void> | undefined;
  return {
    workerEnvironment: Object.freeze({
      ...broker.workerEnvironment,
      RR_R5_STATUS_CLIENT_SECRET: workloadSecret,
    }),
    identityEnvironment: Object.freeze({
      IDENTITY_LIFECYCLE_RECIPIENTS_JSON: JSON.stringify([broker.recipient]),
    }),
    identityClient: Object.freeze({
      kind: "workload",
      clientId: lifecycleWorkloadClientId,
      consumerId: lifecycleScope.consumerId,
    }),
    realmClient,
    exercise(input) {
      assert.ok(
        !started && closing === undefined,
        "A failed actual exercise cannot be retried in place",
      );
      started = true;
      work = exerciseOrdinaryLifecycle(
        {
          producer: context.producer,
          logs: context.logs,
          signal: context.signal,
          broker,
        },
        input,
      );
      return work;
    },
    close: () =>
      (closing ??= (async () => {
        await work?.catch(() => undefined);
        await broker.close();
      })()),
  };
}
