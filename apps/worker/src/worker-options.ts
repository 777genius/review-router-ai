import type { ProcessOutboxBatchResult } from "@reviewrouter/features-outbox";

export function emptyOutboxBatchResult(): ProcessOutboxBatchResult {
  return {
    recoveredStale: 0,
    claimed: 0,
    processed: 0,
    retried: 0,
    deadLettered: 0,
    staleClaims: 0,
  };
}

export function readPositiveIntegerEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.floor(value);
}
