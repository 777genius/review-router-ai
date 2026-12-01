import {
  CentralLifecycleFailure,
  assertCentralLifecycleScope,
  consumeCentralLifecycle,
  copyCentralLifecycleScope,
  type CentralLifecycleAuthorityPort,
  type CentralLifecycleDeliveryPort,
  type CentralLifecycleStorePort,
} from "@reviewrouter/features-auth/central-session";

export interface CentralLifecycleWorker {
  runMaintenance(): Promise<"idle" | "acknowledged" | "not-configured">;
  close(): Promise<void>;
}

export interface OwnedCentralLifecycleAuthority extends CentralLifecycleAuthorityPort {
  close(): Promise<void>;
}

export interface OwnedCentralLifecycleDelivery extends CentralLifecycleDeliveryPort {
  close(): Promise<void>;
}

/** Checked-in native construction has no central authority activation or deployment policy. */
export function createNativeCentralLifecycleWorker(): CentralLifecycleWorker {
  return {
    async runMaintenance() {
      return "not-configured";
    },
    async close() {},
  };
}

/**
 * One retained delivery owns its network and database work through actual settlement.
 * Empty polls do not erase a prior unresolved delivery failure; only a committed,
 * broker-confirmed delivery clears it. Host observation budgets never release ownership.
 */
export function createCentralLifecycleWorker(input: {
  readonly authority: OwnedCentralLifecycleAuthority;
  readonly delivery: OwnedCentralLifecycleDelivery;
  readonly store: CentralLifecycleStorePort;
  readonly signal: AbortSignal;
}): CentralLifecycleWorker {
  const scope = copyCentralLifecycleScope(input.store.scope);
  assertCentralLifecycleScope(scope, input.authority.scope);
  assertCentralLifecycleScope(scope, input.delivery.scope);
  const stop = new AbortController();
  const signal = AbortSignal.any([input.signal, stop.signal]);
  let pending: Promise<"idle" | "acknowledged"> | undefined;
  let closing: Promise<void> | undefined;
  let unresolved: CentralLifecycleFailure | undefined;

  async function consume(): Promise<"idle" | "acknowledged"> {
    try {
      const result = await consumeCentralLifecycle({
        authority: input.authority,
        delivery: input.delivery,
        store: input.store,
        signal,
      });
      if (result === "acknowledged") unresolved = undefined;
      if (result === "idle" && unresolved !== undefined) throw unresolved;
      return result;
    } catch (error) {
      // Only this closed public category reaches the existing worker diagnostics.
      unresolved = new CentralLifecycleFailure(
        error instanceof CentralLifecycleFailure
          ? error.reason
          : "delivery-incomplete",
      );
      throw unresolved;
    }
  }

  return {
    runMaintenance() {
      if (closing !== undefined || signal.aborted) {
        return Promise.reject(
          new CentralLifecycleFailure("delivery-incomplete"),
        );
      }
      pending ??= consume().finally(() => {
        pending = undefined;
      });
      return pending;
    },
    close() {
      closing ??= (async () => {
        stop.abort();
        const resources = await Promise.allSettled([
          input.delivery.close(),
          input.authority.close(),
        ]);
        // The batch owner reports the actual failed delivery. Close still joins it.
        await pending?.catch(() => undefined);
        if (resources.some((result) => result.status === "rejected")) {
          throw new CentralLifecycleFailure("delivery-incomplete");
        }
      })();
      return closing;
    },
  };
}
