import type {
  PullRequestPage,
  PullRequestSnapshot,
  ReaderError,
  ReaderErrorKind,
  ReaderResult,
} from "@pr-monitor/core";

export interface PrMonitorScope {
  readonly actorId: string;
  readonly workspaceId: string;
  readonly repositoryId: string;
}
export interface PrMonitorRepository {
  readonly id: string;
  readonly owner: string;
  readonly name: string;
  readonly fullName: string;
}

export const prMonitorRepositoryKey = (scope: PrMonitorScope, seedId: string) =>
  [
    "pr-monitor",
    scope.actorId,
    scope.workspaceId,
    seedId,
    scope.repositoryId,
  ] as const;
export const prMonitorListKey = (scope: PrMonitorScope, seedId: string) =>
  [...prMonitorRepositoryKey(scope, seedId), "list"] as const;
export const prMonitorSnapshotKey = (
  scope: PrMonitorScope,
  seedId: string,
  number: number | null,
) => [...prMonitorRepositoryKey(scope, seedId), "snapshot", number] as const;

const messages: Record<ReaderErrorKind, string> = {
  unauthorized:
    "GitHub could not authenticate this connection. Check the GitHub App installation.",
  forbidden:
    "The GitHub App cannot read this repository. Check its installation and permissions.",
  not_found:
    "This pull request or repository is no longer available to the GitHub App.",
  rate_limited:
    "GitHub has temporarily limited requests. Updates will resume after the retry time.",
  offline:
    "GitHub could not be reached. Your last successful observations are retained.",
  invalid_response:
    "GitHub returned incomplete data. Try refreshing in a moment.",
  invalid_request: "Choose a repository and a valid pull request.",
  aborted: "The request was cancelled.",
  unknown: "Pull requests could not be loaded. Try refreshing in a moment.",
};

/** Carries only approved public copy, never a response body or provider diagnostic. */
export class PrMonitorRequestError extends Error {
  constructor(
    readonly status: number,
    readonly readerError: ReaderError | null = null,
  ) {
    super("Pull requests are unavailable");
    this.name = "PrMonitorRequestError";
  }
}
export const isPrMonitorAccessFailure = (error: unknown): boolean =>
  error instanceof PrMonitorRequestError &&
  [401, 403, 409].includes(error.status);
export const isPrMonitorScopeMismatch = (error: unknown): boolean =>
  error instanceof PrMonitorRequestError && error.status === 409;

export function safePrMonitorError(error: unknown): ReaderError {
  if (error instanceof PrMonitorRequestError && error.readerError) {
    const { kind, retryAt } = error.readerError;
    return {
      kind: Object.hasOwn(messages, kind) ? kind : "unknown",
      message: Object.hasOwn(messages, kind)
        ? messages[kind]
        : messages.unknown,
      retryAt:
        typeof retryAt === "string" && Number.isFinite(Date.parse(retryAt))
          ? retryAt
          : null,
    };
  }
  return { kind: "unknown", message: messages.unknown, retryAt: null };
}

export function unwrapPrMonitorResult<T>(
  result: ReaderResult<T>,
  missingPull = false,
): T {
  if (!result || typeof result !== "object" || typeof result.ok !== "boolean")
    throw new PrMonitorRequestError(503);
  if (!result.ok) throw readerFailure(result.error, missingPull);
  return result.value;
}

function readerFailure(
  error: ReaderError,
  missingPull = false,
): PrMonitorRequestError {
  const safe = safePrMonitorError(new PrMonitorRequestError(502, error));
  const status =
    missingPull && safe.kind === "not_found"
      ? 404
      : accessWasLost(safe.kind)
        ? 403
        : 502;
  return new PrMonitorRequestError(status, safe);
}

const accessWasLost = (
  kind: string,
): kind is "unauthorized" | "forbidden" | "not_found" =>
  kind === "unauthorized" || kind === "forbidden" || kind === "not_found";

export function prMonitorRetryDelay(error: unknown, now = Date.now()): number {
  const deadline = safePrMonitorError(error).retryAt;
  return deadline ? Math.max(0, Date.parse(deadline) - now) : 0;
}
export function prMonitorPollDelay(error: unknown, now = Date.now()): number {
  return Math.min(
    2_147_483_647,
    Math.max(30_000, prMonitorRetryDelay(error, now)),
  );
}

async function read<T>(
  path: string,
  scope: PrMonitorScope,
  parameters: Record<string, string>,
  signal: AbortSignal,
): Promise<T> {
  const query = new URLSearchParams({
    workspaceId: scope.workspaceId,
    repositoryId: scope.repositoryId,
    ...parameters,
  });
  const response = await fetch(`${path}?${query}`, {
    signal,
    cache: "no-store",
    credentials: "same-origin",
  });
  if (!response.ok) throw new PrMonitorRequestError(response.status);
  const payload = (await response.json()) as {
    scope?: Partial<PrMonitorScope>;
    result: ReaderResult<T>;
  } | null;
  if (
    !payload?.scope ||
    payload.scope.actorId !== scope.actorId ||
    payload.scope.workspaceId !== scope.workspaceId ||
    payload.scope.repositoryId !== scope.repositoryId
  )
    throw new PrMonitorRequestError(409);
  return unwrapPrMonitorResult(
    payload.result,
    path === "/api/dashboard/pr-monitor/snapshot",
  );
}

export const fetchPrMonitorList = (
  scope: PrMonitorScope,
  page: number,
  signal: AbortSignal,
): Promise<PullRequestPage> =>
  read("/api/dashboard/pr-monitor", scope, { page: String(page) }, signal);
export async function fetchPrMonitorSnapshot(
  scope: PrMonitorScope,
  number: number,
  signal: AbortSignal,
): Promise<PullRequestSnapshot> {
  const snapshot = await read<PullRequestSnapshot>(
    "/api/dashboard/pr-monitor/snapshot",
    scope,
    { number: String(number) },
    signal,
  );
  for (const issue of snapshot.issues) {
    // Missing historical attempts/jobs are partial observations. But the host
    // requires a verified repository-scoped grant for Actions, checks, pull
    // requests and statuses. An explicit denial after that grant cannot prove
    // continued access, even in an otherwise optional observation section.
    if (issue.code === "unauthorized" || issue.code === "forbidden")
      throw readerFailure({
        kind: issue.code,
        message: issue.message,
        retryAt: issue.retryAt,
      });
  }
  return snapshot;
}
export function prMonitorEventsUrl(scope: PrMonitorScope): string {
  return `/api/dashboard/pr-monitor/events?${new URLSearchParams({ actorId: scope.actorId, workspaceId: scope.workspaceId, repositoryId: scope.repositoryId })}`;
}
