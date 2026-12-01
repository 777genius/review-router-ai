import type {
  CentralLifecycleEvent,
  CentralLifecycleScope,
} from "../../domain/central-lifecycle";
import type { CentralAccountReference } from "../../domain/central-session";
import type { CentralLifecycleObservation } from "../../domain/central-lifecycle-observation";

export interface CentralLifecycleAuthorityPort {
  readonly scope: CentralLifecycleScope;
  getAccountStatus(
    reference: CentralAccountReference,
    signal: AbortSignal,
  ): Promise<CentralLifecycleObservation>;
}

export interface CentralLifecycleStorePort {
  readonly scope: CentralLifecycleScope;
  /** Transaction one retains the immutable delivery and advances denial before external IO. */
  receive(event: CentralLifecycleEvent): Promise<"pending" | "applied">;
  /** Transaction two rechecks the original observation after locks and commits before returning. */
  apply(
    event: CentralLifecycleEvent,
    observation: CentralLifecycleObservation,
  ): Promise<void>;
}

export interface CentralLifecycleDelivery {
  readonly event: CentralLifecycleEvent;
  /** The adapter must obtain broker confirmation; an uncertain acknowledgement rejects. */
  acknowledgeConfirmed(signal: AbortSignal): Promise<void>;
}

export interface CentralLifecycleDeliveryPort {
  readonly scope: CentralLifecycleScope;
  next(signal: AbortSignal): Promise<CentralLifecycleDelivery | undefined>;
}
