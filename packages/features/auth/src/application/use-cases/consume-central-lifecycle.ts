import type {
  CentralLifecycleAuthorityPort,
  CentralLifecycleDeliveryPort,
  CentralLifecycleStorePort,
} from "../ports/central-lifecycle-ports";
import {
  CentralLifecycleFailure,
  assertCentralLifecycleScope,
  copyCentralLifecycleEvent,
  copyCentralLifecycleScope,
} from "../../domain/central-lifecycle";

/**
 * Own one delivery through both local transactions and confirmed acknowledgement.
 * Public authenticated IO occurs after receive commits and before apply begins;
 * duplicate completed receipts only repeat acknowledgement, never a positive lease.
 */
export async function consumeCentralLifecycle(input: {
  readonly delivery: CentralLifecycleDeliveryPort;
  readonly authority: CentralLifecycleAuthorityPort;
  readonly store: CentralLifecycleStorePort;
  readonly signal: AbortSignal;
}): Promise<"idle" | "acknowledged"> {
  const scope = copyCentralLifecycleScope(input.store.scope);
  assertCentralLifecycleScope(scope, input.delivery.scope);
  assertCentralLifecycleScope(scope, input.authority.scope);
  input.signal.throwIfAborted();
  const delivery = await input.delivery.next(input.signal);
  if (delivery === undefined) return "idle";
  const event = copyCentralLifecycleEvent(delivery.event);
  assertCentralLifecycleScope(scope, event);
  input.signal.throwIfAborted();
  const result = await input.store.receive(event);
  if (result === "pending") {
    input.signal.throwIfAborted();
    const observation = await input.authority.getAccountStatus(
      event,
      input.signal,
    );
    if (!observation.valid())
      throw new CentralLifecycleFailure("expired-status");
    input.signal.throwIfAborted();
    await input.store.apply(event, observation);
  }
  input.signal.throwIfAborted();
  await delivery.acknowledgeConfirmed(input.signal);
  return "acknowledged";
}
