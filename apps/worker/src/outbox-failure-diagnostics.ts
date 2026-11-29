import type { OutboxFailureObserverPort } from "@reviewrouter/features-outbox";
import type { ConflictReviewFailureObserverPort } from "@reviewrouter/features-conflict-review/outbox";
import {
  emitFailureDiagnostic,
  type Logger,
} from "@reviewrouter/platform-logger";

/** The only IO adapter for these observations; domain/application stay portable. */
export function createOutboxFailureDiagnostics(
  logger: Pick<Logger, "warn">,
  sourceRevision?: string,
): Readonly<{
  outbox: OutboxFailureObserverPort;
  conflict: ConflictReviewFailureObserverPort;
}> {
  const source = sourceRevision === undefined ? {} : { sourceRevision };
  return {
    outbox: {
      observeFailure: (failure) => {
        emitFailureDiagnostic(logger, failure.error, {
          event:
            failure.settlement === undefined
              ? "outbox.handler_failed"
              : "outbox.failure_settled",
          stage:
            failure.settlement === undefined
              ? "outbox_handler"
              : "outbox_settlement",
          occurredAt: failure.observedAt.toISOString(),
          outboxEventId: failure.eventId,
          attempts: failure.attempts,
          maxAttempts: failure.maxAttempts,
          retryable: failure.retryable,
          intendedDisposition: failure.intendedDisposition,
          ...(failure.settlement === undefined
            ? {}
            : { settlement: failure.settlement }),
          ...source,
        });
        return undefined;
      },
    },
    conflict: {
      observeFailure: (failure) => {
        emitFailureDiagnostic(logger, failure.error, {
          event: "conflict_review.operation_failed",
          stage: failure.stage,
          occurredAt: failure.observedAt.toISOString(),
          outboxEventId: failure.eventId,
          attempts: failure.attempts,
          maxAttempts: failure.maxAttempts,
          ...source,
        });
        return undefined;
      },
    },
  };
}
