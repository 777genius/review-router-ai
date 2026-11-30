import { describe, expect, it } from "vitest";
import type {
  CentralLifecycleDelivery,
  CentralLifecycleEvent,
  CentralLifecycleStorePort,
} from "@reviewrouter/features-auth/central-session";
import {
  createCentralLifecycleWorker,
  createNativeCentralLifecycleWorker,
  type OwnedCentralLifecycleAuthority,
  type OwnedCentralLifecycleDelivery,
} from "./central-lifecycle-worker-runtime";

/** Unit ownership barriers settle explicitly; they do not emulate broker or database IO. */
function barrier() {
  let resolve = (): void => {
    throw new Error("Barrier is not initialized");
  };
  const promise = new Promise<void>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

/** Public auth ports expose only the behavior needed to observe the worker's lifecycle. */
function fixture() {
  const calls: string[] = [];
  const scope = {
    authorityId: "TEST-worker-authority",
    authorityIncarnation: "TEST-worker-incarnation",
    consumerId: "TEST-worker-consumer",
  };
  const event: CentralLifecycleEvent = {
    ...scope,
    accountId: "00000000-0000-0000-0000-000000000001",
    eventId: "00000000-0000-0000-0000-000000000002",
    contractName: "identity.account.lifecycle",
    contractVersion: 1,
    kind: "attached",
    accountRevision: 1n,
    securityEpoch: 1n,
    attachmentGeneration: 1n,
    occurredAt: new Date(100_000),
  };
  const message: CentralLifecycleDelivery = {
    event,
    async acknowledgeConfirmed() {
      calls.push("ack");
    },
  };
  const authority: OwnedCentralLifecycleAuthority = {
    scope,
    async getAccountStatus() {
      calls.push("status");
      return {
        status: {
          ...scope,
          accountId: event.accountId,
          eligibility: "active",
          accountRevision: 1n,
          securityEpoch: 1n,
          attachmentGeneration: 1n,
          authenticationCutoff: new Date(0),
          reattachmentCutoff: new Date(0),
          observedAt: new Date(100_000),
          validUntil: new Date(101_000),
        },
        expiresAt: new Date(101_000),
        valid: () => true,
      };
    },
    async close() {
      calls.push("authority-close");
    },
  };
  const delivery: OwnedCentralLifecycleDelivery = {
    scope,
    async next() {
      calls.push("pull");
      return message;
    },
    async close() {
      calls.push("delivery-close");
    },
  };
  const store: CentralLifecycleStorePort = {
    scope,
    async receive() {
      calls.push("receive");
      return "pending";
    },
    async apply() {
      calls.push("apply");
    },
  };
  const controller = new AbortController();
  return {
    calls,
    message,
    controller,
    input: { authority, delivery, store, signal: controller.signal },
  };
}

describe("fixed central lifecycle worker ownership", () => {
  it("keeps the checked-in native construction unconfigured without starting any authority", async () => {
    const worker = createNativeCentralLifecycleWorker();
    await expect(worker.runMaintenance()).resolves.toBe("not-configured");
    await expect(worker.close()).resolves.toBeUndefined();
  });

  it("retains one exact pending operation across overlapping batch observations", async () => {
    const f = fixture();
    const entered = barrier();
    const release = barrier();
    f.input.delivery.next = async () => {
      f.calls.push("pull");
      entered.resolve();
      await release.promise;
      return f.message;
    };
    const worker = createCentralLifecycleWorker(f.input);
    const first = worker.runMaintenance();
    const second = worker.runMaintenance();
    try {
      expect(second).toBe(first);
      await entered.promise;
      expect(f.calls).toEqual(["pull"]);
      release.resolve();
      await expect(first).resolves.toBe("acknowledged");
      expect(f.calls).toEqual(["pull", "receive", "status", "apply", "ack"]);
    } finally {
      release.resolve();
      await first.catch(() => undefined);
      await worker.close();
    }
  });

  it("retains uncertain delivery failure through an empty poll until confirmed duplicate acknowledgement", async () => {
    const f = fixture();
    let pulls = 0;
    let acknowledgements = 0;
    let committed = false;
    f.input.delivery.next = async () => {
      f.calls.push("pull");
      pulls += 1;
      return pulls === 1 || pulls === 3 ? f.message : undefined;
    };
    f.input.store.receive = async () => {
      f.calls.push("receive");
      return committed ? "applied" : "pending";
    };
    f.input.store.apply = async () => {
      f.calls.push("apply");
      committed = true;
    };
    f.message.acknowledgeConfirmed = async () => {
      f.calls.push("ack");
      acknowledgements += 1;
      if (acknowledgements === 1)
        throw new Error("private transport response unavailable");
    };
    const worker = createCentralLifecycleWorker(f.input);
    try {
      await expect(worker.runMaintenance()).rejects.toMatchObject({
        reason: "delivery-incomplete",
      });
      expect(committed).toBe(true);
      await expect(worker.runMaintenance()).rejects.toMatchObject({
        reason: "delivery-incomplete",
      });
      expect(acknowledgements).toBe(1);
      await expect(worker.runMaintenance()).resolves.toBe("acknowledged");
      await expect(worker.runMaintenance()).resolves.toBe("idle");
      expect(acknowledgements).toBe(2);
      expect(f.calls.filter((call) => call === "status")).toHaveLength(1);
      expect(f.calls.filter((call) => call === "apply")).toHaveLength(1);
    } finally {
      await worker.close();
    }
  });

  it("aborts and joins the retained operation and both resources before close can finish", async () => {
    const f = fixture();
    const pulling = barrier();
    const releasePull = barrier();
    const deliveryClosing = barrier();
    const authorityClosing = barrier();
    const releaseDelivery = barrier();
    const releaseAuthority = barrier();
    let ownedSignal: AbortSignal | undefined;
    f.input.delivery.next = async (signal) => {
      ownedSignal = signal;
      pulling.resolve();
      await releasePull.promise;
      signal.throwIfAborted();
      return undefined;
    };
    f.input.delivery.close = async () => {
      expect(ownedSignal?.aborted).toBe(true);
      deliveryClosing.resolve();
      await releaseDelivery.promise;
    };
    f.input.authority.close = async () => {
      expect(ownedSignal?.aborted).toBe(true);
      authorityClosing.resolve();
      await releaseAuthority.promise;
    };
    const worker = createCentralLifecycleWorker(f.input);
    const operation = worker.runMaintenance();
    const settledOperation = operation.catch((error: unknown) => error);
    await pulling.promise;
    const closing = worker.close();
    expect(worker.close()).toBe(closing);
    let closed = false;
    const settledClose = closing.then(() => {
      closed = true;
    });
    try {
      await Promise.all([deliveryClosing.promise, authorityClosing.promise]);
      expect(closed).toBe(false);
      releaseDelivery.resolve();
      releaseAuthority.resolve();
      expect(closed).toBe(false);
      releasePull.resolve();
      await expect(settledOperation).resolves.toMatchObject({
        reason: "delivery-incomplete",
      });
      await settledClose;
      expect(closed).toBe(true);
      await expect(worker.runMaintenance()).rejects.toMatchObject({
        reason: "delivery-incomplete",
      });
    } finally {
      releasePull.resolve();
      releaseDelivery.resolve();
      releaseAuthority.resolve();
      await settledOperation;
      await settledClose;
    }
  });

  it("joins the other resource and reports a closed category when cleanup fails", async () => {
    const f = fixture();
    let otherClosed = false;
    f.input.delivery.close = async () => {
      throw new Error("postgresql://private-user:private-password@host/db");
    };
    f.input.authority.close = async () => {
      otherClosed = true;
    };
    const worker = createCentralLifecycleWorker(f.input);
    await expect(worker.close()).rejects.toMatchObject({
      name: "CentralLifecycleFailure",
      message: "central-lifecycle:delivery-incomplete",
    });
    expect(otherClosed).toBe(true);
  });
});
