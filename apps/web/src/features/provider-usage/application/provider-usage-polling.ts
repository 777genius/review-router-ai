import type { ProviderUsageReport } from "./provider-usage-model";

/**
 * A call without a full report after this long keeps that state: one Gateway
 * request is capped at an hour (relay `requestTimeoutMs`) and native
 * reconciliation follows within minutes. Older ones stop the polling.
 */
const USAGE_PENDING_POLL_WINDOW_MS = 60 * 60 * 1000;

/** Poll only while a recent call may still receive or revise its report. */
export function hasFreshPendingUsage(
  report: Pick<ProviderUsageReport, "latestPendingAt">,
  now = Date.now(),
): boolean {
  return (
    report.latestPendingAt !== null &&
    now - Date.parse(report.latestPendingAt) < USAGE_PENDING_POLL_WINDOW_MS
  );
}
