import type { createPrismaClient } from "@reviewrouter/platform-db";
import {
  consumeCentralClosures,
  PrismaCentralLifecycleStore,
  PrismaCentralSessionStore,
  type CentralClosureAuthorityPort,
} from "@reviewrouter/features-auth/central-session";
import {
  createIdentityLifecycleAuthority,
  type IdentityLifecycleConfiguration,
} from "@reviewrouter/features-auth/identity/lifecycle";
import {
  createIdentityClosureAuthority,
  type IdentityClosureConfiguration,
} from "@reviewrouter/features-auth/identity/closure";
import {
  IdentityLifecycleDelivery,
  type IdentityDeliveryConfiguration,
} from "@reviewrouter/features-auth/identity/delivery";
import type {
  IdentityConnectionConfiguration,
  IdentityCredential,
  IdentityTimingPolicy,
} from "@reviewrouter/features-auth/identity/configuration";
import {
  createCentralLifecycleWorker,
  type CentralLifecycleWorker,
  type OwnedCentralLifecycleAuthority,
  type OwnedCentralLifecycleDelivery,
} from "./central-lifecycle-worker-runtime";

type OwnedCentralClosureAuthority = CentralClosureAuthorityPort & {
  close(): Promise<void>;
};

export interface ProductionWorkerIdentityTestOverrides {
  readonly connection: IdentityConnectionConfiguration;
  readonly timing: IdentityTimingPolicy;
  readonly statusCredential: IdentityCredential;
  readonly terminalCredential: IdentityCredential;
  readonly deliveryConfiguration: IdentityDeliveryConfiguration;
  readonly createAuthority: () => OwnedCentralLifecycleAuthority;
  readonly createClosure: () =>
    | OwnedCentralClosureAuthority
    | Promise<OwnedCentralClosureAuthority>;
  readonly createDelivery: () => Promise<OwnedCentralLifecycleDelivery>;
}

interface CentralIdentityLifecycleFactories {
  readonly connection: IdentityConnectionConfiguration;
  readonly createAuthority: () => OwnedCentralLifecycleAuthority;
  readonly createClosure: () =>
    | OwnedCentralClosureAuthority
    | Promise<OwnedCentralClosureAuthority>;
  readonly createDelivery: () => Promise<OwnedCentralLifecycleDelivery>;
}

/**
 * Shared construction owner used by production and the existing controlled
 * actual-host harness. The production factory below supplies HTTPS/TLS-only
 * adapters; loopback peers are supplied only by the TEST harness.
 */
async function composeCentralIdentityLifecycleWorker(
  input: {
    readonly prisma: ReturnType<typeof createPrismaClient>;
    readonly signal: AbortSignal;
  },
  factories: CentralIdentityLifecycleFactories,
): Promise<CentralLifecycleWorker> {
  input.signal.throwIfAborted();
  const stop = new AbortController();
  const signal = AbortSignal.any([input.signal, stop.signal]);
  const scope = {
    authorityId: factories.connection.authorityId,
    authorityIncarnation: factories.connection.authorityIncarnation,
    consumerId: factories.connection.consumerId,
  };
  const sessionStore = new PrismaCentralSessionStore(input.prisma, {
    consumerId: scope.consumerId,
  });
  const lifecycleStore = new PrismaCentralLifecycleStore(input.prisma, scope);
  let authority: OwnedCentralLifecycleAuthority | undefined;
  let closure: OwnedCentralClosureAuthority | undefined;
  let delivery: OwnedCentralLifecycleDelivery | undefined;
  let lifecycle: CentralLifecycleWorker | undefined;
  try {
    authority = factories.createAuthority();
    closure = await factories.createClosure();
    delivery = await factories.createDelivery();
    signal.throwIfAborted();
    lifecycle = createCentralLifecycleWorker({
      authority,
      delivery,
      store: lifecycleStore,
      signal,
    });
    let closureCursor = "";
    let pending:
      | Promise<"idle" | "acknowledged" | "not-configured">
      | undefined;
    let closing: Promise<void> | undefined;

    const run = async (): Promise<"idle" | "acknowledged"> => {
      const [lifecycleResult, closed] = await Promise.allSettled([
        lifecycle!.runMaintenance(),
        consumeCentralClosures(
          { afterAccountId: closureCursor, signal },
          { authority: closure!, store: sessionStore },
        ),
      ]);
      if (lifecycleResult.status === "rejected") throw lifecycleResult.reason;
      if (closed.status === "rejected") throw closed.reason;
      closureCursor = closed.value.nextAfterAccountId;
      return lifecycleResult.value === "acknowledged" ||
        closed.value.reported > 0
        ? "acknowledged"
        : "idle";
    };

    return {
      runMaintenance() {
        if (closing !== undefined || signal.aborted) {
          return Promise.reject(
            new Error("central_identity_worker_stopping"),
          );
        }
        pending ??= run().finally(() => {
          pending = undefined;
        });
        return pending;
      },
      close() {
        closing ??= (async () => {
          stop.abort();
          const results = await Promise.allSettled([
            lifecycle!.close(),
            closure!.close(),
          ]);
          await pending?.catch(() => undefined);
          if (results.some((result) => result.status === "rejected"))
            throw new Error("central_identity_worker_close_failed");
        })();
        return closing;
      },
    };
  } catch (error) {
    const cleanup: Promise<void>[] = [];
    if (lifecycle !== undefined) cleanup.push(lifecycle.close());
    else {
      if (authority !== undefined) cleanup.push(authority.close());
      if (delivery !== undefined) cleanup.push(delivery.close());
    }
    if (closure !== undefined) cleanup.push(closure.close());
    await Promise.allSettled(cleanup);
    throw error;
  }
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error("central_identity_configuration_missing");
  return value;
}

function positiveInteger(name: string, maximum: number): number {
  const value = Number(required(name));
  if (!Number.isSafeInteger(value) || value <= 0 || value > maximum)
    throw new Error("central_identity_configuration_invalid");
  return value;
}

function nonNegativeInteger(name: string, maximum: number): number {
  const value = Number(required(name));
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum)
    throw new Error("central_identity_configuration_invalid");
  return value;
}

function scope(): IdentityConnectionConfiguration {
  const value: IdentityConnectionConfiguration = {
    endpoint: required("IDENTITY_ENDPOINT"),
    issuer: required("IDENTITY_ISSUER"),
    authorityId: required("IDENTITY_AUTHORITY_ID"),
    authorityIncarnation: required("IDENTITY_AUTHORITY_INCARNATION"),
    consumerId: required("IDENTITY_CONSUMER_ID"),
    requestTimeoutMs: positiveInteger("IDENTITY_REQUEST_TIMEOUT_MS", 10_000),
    transportSecurity: "https",
  };
  if (value.consumerId !== "reviewrouter")
    throw new Error("central_identity_consumer_mismatch");
  return value;
}

function credential(prefix: string): IdentityCredential {
  return {
    clientId: required(prefix + "_CLIENT_ID"),
    clientSecret: required(prefix + "_CLIENT_SECRET"),
  };
}

/** Explicit production worker construction; no TEST materialization or selector flag. */
export async function createProductionWorkerIdentityLifecycle(
  input: {
    readonly prisma: ReturnType<typeof createPrismaClient>;
    readonly signal: AbortSignal;
  },
  testOverrides?: ProductionWorkerIdentityTestOverrides,
): Promise<CentralLifecycleWorker> {
  input.signal.throwIfAborted();
  if (testOverrides !== undefined && process.env.NODE_ENV !== "test")
    throw new Error("central_identity_test_overrides_forbidden");
  const connection = testOverrides?.connection ?? scope();
  if (
    testOverrides === undefined &&
    connection.consumerId !== "reviewrouter"
  )
    throw new Error("central_identity_consumer_mismatch");
  if (
    testOverrides !== undefined &&
    connection.transportSecurity !== "loopback-test"
  )
    throw new Error("central_identity_test_transport_invalid");
  const timing: IdentityTimingPolicy = testOverrides?.timing ?? {
    maximumStatusAgeMs: positiveInteger(
      "IDENTITY_MAXIMUM_STATUS_AGE_MS",
      60_000,
    ),
    clockUncertaintyMs: nonNegativeInteger(
      "IDENTITY_CLOCK_UNCERTAINTY_MS",
      59_999,
    ),
  };
  const workerStatus =
    testOverrides?.statusCredential ?? credential("IDENTITY_WORKER_STATUS");
  const terminal =
    testOverrides?.terminalCredential ?? credential("IDENTITY_TERMINAL");
  if (
    workerStatus.clientId === terminal.clientId ||
    workerStatus.clientSecret === terminal.clientSecret
  )
    throw new Error("central_identity_client_separation_invalid");
  const lifecycleConfiguration: IdentityLifecycleConfiguration = {
    ...connection,
    ...timing,
    statusCredential: workerStatus,
  };
  const closureConfiguration: IdentityClosureConfiguration = {
    ...connection,
    terminalCredential: terminal,
  };
  const deliveryConfiguration: IdentityDeliveryConfiguration =
    testOverrides?.deliveryConfiguration ?? {
      authorityId: connection.authorityId,
      authorityIncarnation: connection.authorityIncarnation,
      consumerId: connection.consumerId,
      address: required("IDENTITY_LIFECYCLE_NATS_URL"),
      user: required("IDENTITY_LIFECYCLE_NATS_USER"),
      password: required("IDENTITY_LIFECYCLE_NATS_PASSWORD"),
      stream: required("IDENTITY_LIFECYCLE_NATS_STREAM"),
      durable: required("IDENTITY_LIFECYCLE_NATS_DURABLE"),
      transportSecurity: "tls",
    };
  if (
    testOverrides !== undefined &&
    deliveryConfiguration.transportSecurity !== "loopback-test"
  )
    throw new Error("central_identity_test_transport_invalid");
  if (
    deliveryConfiguration.authorityId !== connection.authorityId ||
    deliveryConfiguration.authorityIncarnation !==
      connection.authorityIncarnation ||
    deliveryConfiguration.consumerId !== connection.consumerId
  )
    throw new Error("central_identity_delivery_scope_mismatch");

  return composeCentralIdentityLifecycleWorker(input, {
    connection,
    createAuthority:
      testOverrides?.createAuthority ??
      (() => createIdentityLifecycleAuthority(lifecycleConfiguration)),
    createClosure:
      testOverrides?.createClosure ??
      (() => createIdentityClosureAuthority(closureConfiguration)),
    createDelivery:
      testOverrides?.createDelivery ??
      (() => IdentityLifecycleDelivery.create(deliveryConfiguration)),
  });
}
