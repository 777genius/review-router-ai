import { prMonitorPullRequestNumberMax } from "../../../features/pr-monitor/domain/limits";

export class PrMonitorAccessError extends Error {
  constructor(readonly status: 400 | 401 | 403) {
    super("PR Monitor access is unavailable");
    this.name = "PrMonitorAccessError";
  }
}

export function prMonitorErrorStatus(error: unknown): 400 | 401 | 403 | 503 {
  return error instanceof PrMonitorAccessError ? error.status : 503;
}

export function requireMonitorId(value: string): void {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(value))
    throw new PrMonitorAccessError(400);
}

export function monitorInteger(
  value: string | null,
  fallback?: number,
): number {
  if (value === null && fallback !== undefined) return fallback;
  if (value === null || !/^[1-9]\d*$/.test(value))
    throw new PrMonitorAccessError(400);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > prMonitorPullRequestNumberMax)
    throw new PrMonitorAccessError(400);
  return parsed;
}
