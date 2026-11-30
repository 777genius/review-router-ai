import { bestEffortDiagnostic, ownErrorData } from "@reviewrouter/shared";
import type { Logger } from "./index";

const stages = [
  "unknown",
  "outbox_handler",
  "outbox_settlement",
  "repository_read",
  "rollout_read",
  "pull_request_list",
  "workflow_read",
  "pull_request_read",
  "attempt_create",
  "dispatch_refresh",
  "dispatch_send",
  "dispatch_record",
  "dispatch_failure_record",
] as const;
export type FailureDiagnosticStage = (typeof stages)[number];
const events = [
  "outbox.handler_failed",
  "outbox.failure_settled",
  "conflict_review.operation_failed",
] as const;

export type FailureDiagnosticContext = Readonly<{
  event: (typeof events)[number];
  stage: FailureDiagnosticStage;
  occurredAt: string;
  outboxEventId: string;
  attempts: number;
  maxAttempts: number;
  sourceRevision?: string;
  retryable?: boolean;
  intendedDisposition?: "retry" | "dead_letter";
  settlement?: "retry_wait" | "dead_letter" | "stale_claim";
  durationMs?: number;
}>;

export type GitHubWebhookFailureDiagnosticContext = Readonly<{
  phase: "unknown" | "verify" | "parse" | "process";
  occurredAt: string;
  deliveryHash?: string;
  eventName?: string;
  action?: string;
}>;

const webhookActions = {
  installation: [
    "created",
    "deleted",
    "suspend",
    "unsuspend",
    "new_permissions_accepted",
  ],
  installation_repositories: ["added", "removed"],
  github_app_authorization: ["revoked"],
  repository: [
    "archived",
    "created",
    "deleted",
    "edited",
    "privatized",
    "publicized",
    "renamed",
    "transferred",
    "unarchived",
  ],
  pull_request: [
    "assigned",
    "auto_merge_disabled",
    "auto_merge_enabled",
    "closed",
    "converted_to_draft",
    "demilestoned",
    "dequeued",
    "edited",
    "enqueued",
    "labeled",
    "locked",
    "milestoned",
    "opened",
    "ready_for_review",
    "reopened",
    "review_request_removed",
    "review_requested",
    "synchronize",
    "unassigned",
    "unlabeled",
    "unlocked",
  ],
  push: ["push"],
} as const;

const sqlStates = new Set([
  "42501",
  "40001",
  "40P01",
  "23505",
  "23503",
  "08001",
  "08006",
  "57014",
  "53300",
]);
const transportCodes = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "ECONNREFUSED",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/**
 * Closed, bounded projection. Error prose, URLs, stacks, payloads and arbitrary
 * attributes never leave this boundary. Correlation IDs come only from the
 * stored outbox event, not from provider content or exception attributes.
 */
export function projectFailureDiagnostic(
  error: unknown,
  context: FailureDiagnosticContext,
): Readonly<Record<string, string | number | boolean>> {
  const read = (key: string) => ownErrorData(context, key);
  const record: Record<string, string | number | boolean> = {
    schema: "reviewrouter.failure.v1",
    service: "worker",
    event: allowed(read("event"), events) ?? "outbox.handler_failed",
    stage: allowed(read("stage"), stages) ?? "unknown",
    ...classifyFailure(error),
  };
  const timestamp = read("occurredAt");
  if (
    typeof timestamp === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(timestamp) &&
    Number.isFinite(Date.parse(timestamp))
  )
    record.occurredAt = timestamp;
  const eventId = read("outboxEventId");
  if (typeof eventId === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(eventId)) {
    record.outboxEventId = eventId;
  }
  const revision = read("sourceRevision");
  if (typeof revision === "string" && /^[a-f0-9]{40,64}$/.test(revision)) {
    record.sourceRevision = revision;
  }
  for (const key of ["attempts", "maxAttempts", "durationMs"] as const) {
    const value = read(key);
    if (
      typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value >= 0 &&
      value <= 86_400_000
    ) {
      record[key] = value;
    }
  }
  const retryable = read("retryable");
  if (typeof retryable === "boolean") record.retryable = retryable;
  const disposition = allowed(read("intendedDisposition"), [
    "retry",
    "dead_letter",
  ]);
  if (disposition !== undefined) record.intendedDisposition = disposition;
  const settlement = allowed(read("settlement"), [
    "retry_wait",
    "dead_letter",
    "stale_claim",
  ]);
  if (settlement !== undefined) record.settlement = settlement;
  return Object.freeze(record);
}

export function emitFailureDiagnostic(
  logger: Pick<Logger, "warn">,
  error: unknown,
  context: FailureDiagnosticContext,
): void {
  bestEffortDiagnostic(() =>
    logger.warn(
      "ReviewRouter failure diagnostic",
      projectFailureDiagnostic(error, context),
    ),
  );
}

/** The HTTP adapter supplies correlation only after signature and payload validation. */
export function projectGitHubWebhookFailureDiagnostic(
  error: unknown,
  context: GitHubWebhookFailureDiagnosticContext,
): Readonly<Record<string, string | number | boolean>> {
  const read = (key: string) => ownErrorData(context, key);
  const record: Record<string, string | number | boolean> = {
    schema: "reviewrouter.failure.v1",
    service: "api",
    event: "github_webhook.processing_failed",
    code: "github_webhook_processing_failed",
    phase: allowed(read("phase"), ["verify", "parse", "process"]) ?? "unknown",
    ...classifyFailure(error),
  };
  const timestamp = read("occurredAt");
  if (
    typeof timestamp === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(timestamp) &&
    Number.isFinite(Date.parse(timestamp))
  )
    record.occurredAt = timestamp;
  if (record.phase === "process") {
    const hash = read("deliveryHash");
    if (typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash)) {
      record.deliveryHash = hash;
    }
    const eventName = allowed(read("eventName"), Object.keys(webhookActions));
    if (eventName !== undefined) {
      record.eventName = eventName;
      const action = allowed(
        read("action"),
        webhookActions[eventName as keyof typeof webhookActions],
      );
      if (action !== undefined) record.action = action;
    }
  }
  return Object.freeze(record);
}

export function emitGitHubWebhookFailureDiagnostic(
  logger: Pick<Logger, "error">,
  error: unknown,
  context: GitHubWebhookFailureDiagnosticContext,
): void {
  bestEffortDiagnostic(() =>
    logger.error(
      "GitHub webhook processing failed",
      projectGitHubWebhookFailureDiagnostic(error, context),
    ),
  );
}

function classifyFailure(error: unknown): Record<string, string | number> {
  const meta = ownErrorData(error, "meta");
  const candidates = [
    error,
    meta,
    ownErrorData(error, "cause"),
    ownErrorData(error, "response"),
  ];
  let httpStatus: number | undefined;
  let nonErrorStatus: number | undefined;
  let sqlState: string | undefined;
  let transportCode: string | undefined;
  for (const candidate of candidates) {
    for (const field of ["httpStatus", "status", "statusCode"]) {
      const status = ownErrorData(candidate, field);
      if (
        typeof status === "number" &&
        Number.isInteger(status) &&
        status >= 100 &&
        status <= 599
      ) {
        if (status >= 400) httpStatus ??= status;
        else if (field === "status") nonErrorStatus ??= status;
      }
    }
    const code = ownErrorData(candidate, "code");
    if (typeof code === "string") {
      if (sqlState === undefined && sqlStates.has(code)) sqlState = code;
      if (transportCode === undefined && transportCodes.has(code))
        transportCode = code;
    }
  }
  // Prisma 7's PostgreSQL adapter preserves SQLSTATE on this exact own-data
  // path for model operations. Never walk arbitrary causes or read error prose.
  const adapterCause = ownErrorData(
    ownErrorData(meta, "driverAdapterError"),
    "cause",
  );
  const originalCode = ownErrorData(adapterCause, "originalCode");
  if (
    sqlState === undefined &&
    typeof originalCode === "string" &&
    sqlStates.has(originalCode)
  ) {
    sqlState = originalCode;
  }
  httpStatus ??= nonErrorStatus;
  const category =
    sqlState === "42501"
      ? "permission_denied"
      : sqlState !== undefined
        ? "database"
        : httpStatus === 429
          ? "rate_limited"
          : httpStatus === 401 || httpStatus === 403
            ? "access_denied"
            : httpStatus !== undefined && httpStatus >= 500
              ? "dependency_unavailable"
              : httpStatus !== undefined && httpStatus >= 400
                ? "dependency_rejected"
                : transportCode !== undefined
                  ? "transport"
                  : "unknown";
  return {
    category,
    ...(httpStatus === undefined ? {} : { httpStatus }),
    ...(sqlState === undefined ? {} : { sqlState }),
    ...(transportCode === undefined ? {} : { transportCode }),
  };
}

function allowed(
  value: unknown,
  values: readonly string[],
): string | undefined {
  return typeof value === "string" && values.includes(value)
    ? value
    : undefined;
}

export { classifyFailure };
