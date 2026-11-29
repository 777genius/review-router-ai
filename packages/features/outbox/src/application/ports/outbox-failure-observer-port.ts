export type OutboxFailureObservation = Readonly<{
  eventId: string;
  attempts: number;
  maxAttempts: number;
  observedAt: Date;
  error: unknown;
  retryable: boolean;
  intendedDisposition: "retry" | "dead_letter";
  settlement?: "retry_wait" | "dead_letter" | "stale_claim";
}>;

/** Synchronous, best-effort observation; never owns a retry or settlement. */
export interface OutboxFailureObserverPort {
  observeFailure(observation: OutboxFailureObservation): undefined;
}
