import { Prisma } from "@prisma/client";
import { isDatabaseAcquisitionTimeout } from "../../packages/platform/db/src/database-availability";

const phases = [
  "review_v2.recovery",
  "review_v2.execution_recovery",
  "review_v2.intents",
  "review_v2.due",
  "review_v2.due_item",
  "review_v2.publication",
  "review_v2.publication_item",
  "review_v2.publication_defer",
  "review_v2.publication_wakeup",
  "review_v2.progress_promotion",
  "review_v2.progress_publication",
] as const;
const messages = [
  "load_worker_failed",
  "load_worker_returned_failures",
  "load_worker_readiness_deadline_reached",
  "review_v2_e2e_worker_did_not_settle",
  "review_v2_e2e_worker_closed",
  "review_completion_advance_failed",
  "review_completion_process_claim_lost_locked_row",
  "review_completion_process_missing_after_transition",
  "review_completion_process_missing_after_wake",
  "review_completion_process_create_or_wake_contention",
  "review_completion_snapshot_without_publication_attempt",
  "review_completion_snapshot_facts_unavailable",
  "review_completion_snapshot_publication_not_successful",
  "review_completion_snapshot_projection_unavailable",
  "review_snapshot_v2_transaction_retry_exhausted",
  "review_snapshot_v2_cas_race",
  "publication_executor_unexpected_failure",
] as const;
const prismaCodes = [
  "P2002",
  "P2003",
  "P2010",
  "P2024",
  "P2025",
  "P2028",
  "P2034",
  "P2039",
] as const;
const names = [
  "Error",
  "TypeError",
  "RangeError",
  "AssertionError",
  "AbortError",
  "PrismaClientKnownRequestError",
  "PrismaClientUnknownRequestError",
  "DriverAdapterError",
] as const;

function allowed<T extends readonly string[]>(value: unknown, values: T) {
  return typeof value === "string" && values.includes(value)
    ? (value as T[number])
    : "unclassified";
}
function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : undefined;
}
function sqlState(value: unknown): "40001" | "40P01" | null {
  return value === "40001" || value === "40P01" ? value : null;
}

export function summarizeWorkerFailure(input: {
  phase: unknown;
  safeErrorSummary: unknown;
}) {
  return {
    phase: allowed(input.phase, phases),
    code: allowed(input.safeErrorSummary, messages),
  };
}

export type WorkerErrorSummary = {
  name: (typeof names)[number] | "unclassified";
  code:
    | (typeof messages)[number]
    | (typeof prismaCodes)[number]
    | "database_acquisition_timeout"
    | "database_connection_timeout"
    | "transaction_write_conflict"
    | "unclassified";
  sqlState: "40001" | "40P01" | null;
  cause: WorkerErrorSummary | null;
};

/** Observation only, never a retry predicate. No free-form exception text escapes;
 * a root error contains at most two cause nodes, including for cyclic chains. */
export function summarizeWorkerError(error: unknown): WorkerErrorSummary {
  function summarize(value: unknown, depth: number): WorkerErrorSummary {
    const result: WorkerErrorSummary = {
      name: "unclassified",
      code: "unclassified",
      sqlState: null,
      cause: null,
    };
    if (!(value instanceof Error)) return result;
    result.name = allowed(value.name, names);
    result.code = allowed(value.message, messages);
    if (value instanceof Prisma.PrismaClientKnownRequestError) {
      result.code = allowed(value.code, prismaCodes);
      if (value.code === "P2010" || value.code === "P2039") {
        const adapterCause = record(
          record(value.meta?.driverAdapterError)?.cause,
        );
        result.sqlState =
          sqlState(value.meta?.code) ?? sqlState(adapterCause?.originalCode);
      }
    } else if (value.name === "DriverAdapterError") {
      const cause = record(value.cause);
      if (cause?.kind === "TransactionWriteConflict")
        result.code = "transaction_write_conflict";
      result.sqlState = sqlState(cause?.originalCode);
    }
    if (isDatabaseAcquisitionTimeout(value))
      result.code = "database_acquisition_timeout";
    // pg-pool emits this exact message when a new connection times out. Keep
    // it distinct from queue acquisition; this observation never enables retry.
    if (value.message === "Connection terminated due to connection timeout")
      result.code = "database_connection_timeout";
    if (depth < 2 && value.cause instanceof Error)
      result.cause = summarize(value.cause, depth + 1);
    return result;
  }
  return summarize(error, 0);
}
