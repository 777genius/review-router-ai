import { describe, expect, it } from "vitest";
import { consumeCentralLifecycle } from "../application/use-cases/consume-central-lifecycle";
import type {
  CentralLifecycleAuthorityPort,
  CentralLifecycleDelivery,
  CentralLifecycleDeliveryPort,
  CentralLifecycleStorePort,
} from "../application/ports/central-lifecycle-ports";
import {
  lifecycleUnitBarrier,
  lifecycleUnitEvent,
  lifecycleUnitObservation,
  lifecycleUnitScope,
} from "./central-lifecycle-unit-facts";

/** Observable port calls make transaction settlement and acknowledgement order independent. */
function fixture() {
  const calls: string[] = [];
  const controller = new AbortController();
  const observation = lifecycleUnitObservation();
  const message: CentralLifecycleDelivery = {
    event: lifecycleUnitEvent(),
    async acknowledgeConfirmed() {
      calls.push("ack");
    },
  };
  const delivery: CentralLifecycleDeliveryPort = {
    scope: lifecycleUnitScope,
    async next() {
      calls.push("pull");
      return message;
    },
  };
  const authority: CentralLifecycleAuthorityPort = {
    scope: lifecycleUnitScope,
    async getAccountStatus() {
      calls.push("status");
      return observation;
    },
  };
  const store: CentralLifecycleStorePort = {
    scope: lifecycleUnitScope,
    async receive() {
      calls.push("receive");
      return "pending";
    },
    async apply() {
      calls.push("apply");
    },
  };
  return {
    calls,
    controller,
    observation,
    message,
    input: { authority, delivery, store, signal: controller.signal },
  };
}

describe("ordinary central lifecycle transaction and acknowledgement ownership", () => {
  it("waits for both transaction commits around public status IO before acknowledging", async () => {
    const f = fixture();
    const received = lifecycleUnitBarrier();
    const releaseReceive = lifecycleUnitBarrier();
    const applying = lifecycleUnitBarrier();
    const releaseApply = lifecycleUnitBarrier();
    let receiptCommitted = false;
    let applyCommitted = false;
    f.input.store.receive = async (event) => {
      expect(event).toEqual(f.message.event);
      expect(event).not.toBe(f.message.event);
      f.calls.push("receive-start");
      received.resolve();
      await releaseReceive.promise;
      receiptCommitted = true;
      f.calls.push("receive-commit");
      return "pending";
    };
    f.input.authority.getAccountStatus = async (reference, signal) => {
      expect(receiptCommitted).toBe(true);
      expect(applyCommitted).toBe(false);
      expect(reference.accountId).toBe(f.message.event.accountId);
      expect(signal).toBe(f.controller.signal);
      f.calls.push("status");
      return f.observation;
    };
    f.input.store.apply = async (_event, observation) => {
      expect(observation).toBe(f.observation);
      f.calls.push("apply-start");
      applying.resolve();
      await releaseApply.promise;
      applyCommitted = true;
      f.calls.push("apply-commit");
    };
    f.message.acknowledgeConfirmed = async () => {
      expect(applyCommitted).toBe(true);
      f.calls.push("ack");
    };
    const operation = consumeCentralLifecycle(f.input);
    try {
      await received.promise;
      expect(f.calls).toEqual(["pull", "receive-start"]);
      releaseReceive.resolve();
      await applying.promise;
      expect(f.calls).toEqual([
        "pull",
        "receive-start",
        "receive-commit",
        "status",
        "apply-start",
      ]);
      releaseApply.resolve();
      await expect(operation).resolves.toBe("acknowledged");
      expect(f.calls).toEqual([
        "pull",
        "receive-start",
        "receive-commit",
        "status",
        "apply-start",
        "apply-commit",
        "ack",
      ]);
    } finally {
      releaseReceive.resolve();
      releaseApply.resolve();
      await operation.catch(() => undefined);
    }
  });

  it("acknowledges an already applied immutable receipt without another status or apply call", async () => {
    const f = fixture();
    f.input.store.receive = async () => {
      f.calls.push("receive");
      return "applied";
    };
    await expect(consumeCentralLifecycle(f.input)).resolves.toBe(
      "acknowledged",
    );
    expect(f.calls).toEqual(["pull", "receive", "ack"]);
  });

  it("does not issue public status IO or acknowledge after receive fails", async () => {
    const f = fixture();
    const refusal = new Error("retained-receipt-refusal");
    f.input.store.receive = async () => {
      f.calls.push("receive");
      throw refusal;
    };
    await expect(consumeCentralLifecycle(f.input)).rejects.toBe(refusal);
    expect(f.calls).toEqual(["pull", "receive"]);
  });

  it("retains pending denial without apply or acknowledgement when status IO fails", async () => {
    const f = fixture();
    const unavailable = new Error("status-unavailable");
    f.input.authority.getAccountStatus = async () => {
      f.calls.push("status");
      throw unavailable;
    };
    await expect(consumeCentralLifecycle(f.input)).rejects.toBe(unavailable);
    expect(f.calls).toEqual(["pull", "receive", "status"]);
  });

  it("refuses expired original status evidence before the second transaction", async () => {
    const f = fixture();
    f.observation.valid = () => false;
    await expect(consumeCentralLifecycle(f.input)).rejects.toThrow(
      "expired-status",
    );
    expect(f.calls).toEqual(["pull", "receive", "status"]);
  });

  it("does not acknowledge a refused second transaction", async () => {
    const f = fixture();
    const refusal = new Error("newer-floor-refusal");
    f.input.store.apply = async () => {
      f.calls.push("apply");
      throw refusal;
    };
    await expect(consumeCentralLifecycle(f.input)).rejects.toBe(refusal);
    expect(f.calls).toEqual(["pull", "receive", "status", "apply"]);
  });

  it("keeps an applied commit unacknowledged when cancellation wins before acknowledgement", async () => {
    const f = fixture();
    const stopping = new Error("owned-host-stopping");
    f.input.store.apply = async () => {
      f.calls.push("apply-commit");
      f.controller.abort(stopping);
    };
    await expect(consumeCentralLifecycle(f.input)).rejects.toBe(stopping);
    expect(f.calls).toEqual(["pull", "receive", "status", "apply-commit"]);
  });

  it("preserves a committed receipt and propagates an uncertain acknowledgement", async () => {
    const f = fixture();
    const uncertain = new Error("ack-confirmation-unavailable");
    f.message.acknowledgeConfirmed = async () => {
      f.calls.push("ack-attempt");
      throw uncertain;
    };
    await expect(consumeCentralLifecycle(f.input)).rejects.toBe(uncertain);
    expect(f.calls).toEqual([
      "pull",
      "receive",
      "status",
      "apply",
      "ack-attempt",
    ]);
  });

  it("refuses changed construction scope before pull and foreign delivered scope before SQL", async () => {
    const construction = fixture();
    construction.input.authority = {
      ...construction.input.authority,
      scope: { ...lifecycleUnitScope, consumerId: "another-consumer" },
    };
    await expect(consumeCentralLifecycle(construction.input)).rejects.toThrow(
      "scope-conflict",
    );
    expect(construction.calls).toEqual([]);

    const delivered = fixture();
    delivered.input.delivery.next = async () => {
      delivered.calls.push("pull");
      return {
        ...delivered.message,
        event: { ...delivered.message.event, consumerId: "another-consumer" },
      };
    };
    await expect(consumeCentralLifecycle(delivered.input)).rejects.toThrow(
      "scope-conflict",
    );
    expect(delivered.calls).toEqual(["pull"]);
  });

  it("reports an empty poll without creating a receipt, status request or acknowledgement", async () => {
    const f = fixture();
    f.input.delivery.next = async () => {
      f.calls.push("pull");
      return undefined;
    };
    await expect(consumeCentralLifecycle(f.input)).resolves.toBe("idle");
    expect(f.calls).toEqual(["pull"]);
  });
});
