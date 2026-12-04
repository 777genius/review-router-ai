import type { createPrismaClient } from "@reviewrouter/platform-db";
import {
  consumeCentralClosures,
  PrismaCentralLifecycleStore,
  PrismaCentralSessionStore,
} from "@reviewrouter/features-auth/central-session";
import {
  createIdentityClosureAuthority,
  createIdentityLifecycleAuthority,
  IdentityLifecycleDelivery,
  type IdentityClosureConfiguration,
  type IdentityConnectionConfiguration,
  type IdentityCredential,
  type IdentityDeliveryConfiguration,
  type IdentityLifecycleConfiguration,
  type IdentityTimingPolicy,
} from "@reviewrouter/features-auth/identity";
import type {
  CentralClosureAuthorityPort,
  CentralLifecycleAuthorityPort,
  CentralLifecycleDeliveryPort,
} from "@reviewrouter/features-auth/central-session";
import {
  createCentralLifecycleWorker,
  type CentralLifecycleWorker,
} from "./central-lifecycle-worker-runtime";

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

type OwnedClosureAuthority = CentralClosureAuthorityPort & {
  close(): Promise<void>;
};
type OwnedLifecycleAuthority = CentralLifecycleAuthorityPort & {
  close(): Promise<void>;
};
type OwnedLifecycleDelivery = CentralLifecycleDeliveryPort & {
  close(): Promise<void>;
};

export interface ProductionWorkerIdentityOverrides {
  /** Loopback is accepted only through this explicit TEST construction seam. */
  readonly connection?: IdentityConnectionConfiguration;
  readonly timing?: IdentityTimingPolicy;
  readonly statusCredential?: IdentityCredential;
  readonly terminalCredential?: IdentityCredential;
  readonly deliveryConfiguration?: IdentityDeliveryConfiguration;
  readonly createAuthority?: (
    configuration: IdentityLifecycleConfiguration,
  ) => OwnedLifecycleAuthority;
  readonly createClosure?: (
    configuration: IdentityClosureConfiguration,
  ) => OwnedClosureAuthority;
  readonly createDelivery?: (
    configuration: IdentityDeliveryConfiguration,
  ) => Promise<OwnedLifecycleDelivery>;
}

function scope() {
  const value = {
    endpoint: required("IDENTITY_ENDPOINT"),
    issuer: required("IDENTITY_ISSUER"),
    authorityId: required("IDENTITY_AUTHORITY_ID"),
    authorityIncarnation: required("IDENTITY_AUTHORITY_INCARNATION"),
    consumerId: required("IDENTITY_CONSUMER_ID"),
    requestTimeoutMs: positiveInteger("IDENTITY_REQUEST_TIMEOUT_MS", 10_000),
    transportSecurity: "https" as const,
  };
  if (value.consumerId !== "reviewrouter")
    throw new Error("central_identity_consumer_mismatch");
  return value satisfies IdentityConnectionConfiguration;
}

function credential(prefix: string): IdentityCredential {
  return {
    clientId: required(prefix + "_CLIENT_ID"),
    clientSecret: required(prefix + "_CLIENT_SECRET"),
  };
}

/**
 * Explicit production worker construction; no TEST materialization or selector
 * flag.
 */
export async function createProductionWorkerIdentityLifecycle(
  input: {
    readonly prisma: ReturnType<typeof createPrismaClient>;
    readonly signal: AbortSignal;
  },
  overrides: ProductionWorkerIdentityOverrides = {},
): Promise<CentralLifecycleWorker> {
  input.signal.throwIfAborted();
  const connection = overrides.connection ?? scope();
  if (
    connection.consumerId !== "reviewrouter" &&
    connection.transportSecurity !== "loopback-test"
  )
    throw new Error("central_identity_consumer_mismatch");
  const timing = overrides.timing ?? {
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
    overrides.statusCredential ?? credential("IDENTITY_WORKER_STATUS");
  const terminal =
    overrides.terminalCredential ?? credential("IDENTITY_TERMINAL");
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
  const closureConfiguration = {
    ...connection,
    terminalCredential: terminal,
  };
  const deliveryConfiguration: IdentityDeliveryConfiguration =
    overrides.deliveryConfiguration ?? {
      ...connection,
      address: required("IDENTITY_LIFECYCLE_NATS_URL"),
      user: required("IDENTITY_LIFECYCLE_NATS_USER"),
      password: required("IDENTITY_LIFECYCLE_NATS_PASSWORD"),
      stream: required("IDENTITY_LIFECYCLE_NATS_STREAM"),
      durable: required("IDENTITY_LIFECYCLE_NATS_DURABLE"),
      transportSecurity: "tls",
    };

  const sessionStore = new PrismaCentralSessionStore(input.prisma, {
    consumerId: connection.consumerId,
  });
  const lifecycleStore = new PrismaCentralLifecycleStore(input.prisma, {
    authorityId: connection.authorityId,
    authorityIncarnation: connection.authorityIncarnation,
    consumerId: connection.consumerId,
  });
  const authority =
    overrides.createAuthority?.(lifecycleConfiguration) ??
    createIdentityLifecycleAuthority(lifecycleConfiguration);
  const closure =
    overrides.createClosure?.(closureConfiguration) ??
    createIdentityClosureAuthority(closureConfiguration);
  let delivery: IdentityLifecycleDelivery | undefined;
  let lifecycle: CentralLifecycleWorker | undefined;
  try {
    delivery =
      (await overrides.createDelivery?.(deliveryConfiguration)) ??
      (await IdentityLifecycleDelivery.create(deliveryConfiguration));
    input.signal.throwIfAborted();
    lifecycle = createCentralLifecycleWorker({
      authority,
      delivery,
      store: lifecycleStore,
      signal: input.signal,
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
          { afterAccountId: closureCursor, signal: input.signal },
          { authority: closure, store: sessionStore },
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
        if (closing !== undefined || input.signal.aborted)
          return Promise.reject(
            new Error("central_identity_worker_stopping"),
          );
        pending ??= run().finally(() => {
          pending = undefined;
        });
        return pending;
      },
      close() {
        closing ??= (async () => {
          const results = await Promise.allSettled([
            lifecycle!.close(),
            closure.close(),
          ]);
          await pending?.catch(() => undefined);
          if (results.some((result) => result.status === "rejected"))
            throw new Error("central_identity_worker_close_failed");
        })();
        return closing;
      },
    };
  } catch (error) {
    await Promise.allSettled([
      lifecycle?.close(),
      authority.close(),
      closure.close(),
      delivery?.close(),
    ]);
    throw error;
  }
}
