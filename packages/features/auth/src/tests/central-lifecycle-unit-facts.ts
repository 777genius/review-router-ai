import type {
  CentralLifecycleEvent,
  CentralLifecycleStatus,
} from "../domain/central-lifecycle";
import type { CentralLifecycleObservation } from "../domain/central-lifecycle-observation";

export const lifecycleUnitScope = Object.freeze({
  authorityId: "TEST-authority",
  authorityIncarnation: "TEST-incarnation",
  consumerId: "TEST-immutable-consumer",
});

/** Fixed, valid protocol values for portable unit ownership cases only. */
export function lifecycleUnitEvent(): CentralLifecycleEvent {
  return {
    ...lifecycleUnitScope,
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
}

/** A fixed public-status snapshot, without any database or live authority. */
export function lifecycleUnitStatus(): CentralLifecycleStatus {
  return {
    ...lifecycleUnitScope,
    accountId: lifecycleUnitEvent().accountId,
    eligibility: "active",
    accountRevision: 1n,
    securityEpoch: 1n,
    attachmentGeneration: 1n,
    authenticationCutoff: new Date(0),
    reattachmentCutoff: new Date(0),
    observedAt: new Date(100_000),
    validUntil: new Date(101_000),
  };
}

/** A deterministic ownership barrier; it never advances a real clock or sleeps. */
export function lifecycleUnitBarrier() {
  let resolve = (): void => {
    throw new Error("Barrier is not initialized");
  };
  const promise = new Promise<void>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

/** The unit owner supplies its live predicate explicitly; no network proof is claimed. */
export function lifecycleUnitObservation(
  valid: () => boolean = () => true,
): CentralLifecycleObservation {
  return { status: lifecycleUnitStatus(), expiresAt: new Date(101_000), valid };
}
