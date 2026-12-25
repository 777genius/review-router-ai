import { noncePattern } from "./account-gateway-operation-state";

// These are locators, not credentials or an authorization to attach. The
// server reauthorizes every read and every workspace attachment.
export type SignInRecovery = {
  readonly nonce: string;
  readonly startedAt: number;
  readonly workspaceId?: string;
  readonly connectionId?: string;
};
const lifetimeMs = 24 * 60 * 60 * 1000;
const prefix = (scope: string) => `rr-signin-recovery:${scope}:`;
const identifier = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 160;

export function saveSignInRecovery(scope: string, record: SignInRecovery) {
  try {
    window.localStorage.setItem(
      prefix(scope) + record.nonce,
      JSON.stringify(record),
    );
  } catch {
    // Same-tab status still works if persistent storage is unavailable.
  }
}

export function removeSignInRecovery(scope: string, nonce: string) {
  try {
    window.localStorage.removeItem(prefix(scope) + nonce);
  } catch {
    // An unavailable persistent store cannot change server state.
  }
}

export function readSignInRecoveries(scope: string): SignInRecovery[] {
  const start = prefix(scope);
  const now = Date.now();
  const found: SignInRecovery[] = [];
  // Per-operation keys avoid lost writes between tabs; no shared array is rewritten.
  let keys: string[];
  try {
    keys = Array.from({ length: window.localStorage.length }, (_, i) =>
      window.localStorage.key(i),
    ).filter((key): key is string => Boolean(key?.startsWith(start)));
  } catch {
    return found;
  }
  for (const key of keys) {
    try {
      const value: unknown = JSON.parse(
        window.localStorage.getItem(key) ?? "null",
      );
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const item = value as Record<string, unknown>;
      if (
        typeof item.nonce !== "string" ||
        !noncePattern.test(item.nonce) ||
        key !== start + item.nonce
      )
        continue;
      if (
        typeof item.startedAt === "number" &&
        Number.isSafeInteger(item.startedAt) &&
        now - item.startedAt > lifetimeMs
      ) {
        window.localStorage.removeItem(key);
        continue;
      }
      if (
        typeof item.startedAt !== "number" ||
        !Number.isSafeInteger(item.startedAt) ||
        item.startedAt > now ||
        (item.workspaceId !== undefined && !identifier(item.workspaceId)) ||
        (item.connectionId !== undefined && !identifier(item.connectionId)) ||
        (item.workspaceId !== undefined && item.connectionId !== undefined)
      )
        continue;
      found.push({
        nonce: item.nonce,
        startedAt: item.startedAt,
        ...(item.workspaceId
          ? { workspaceId: item.workspaceId as string }
          : {}),
        ...(item.connectionId
          ? { connectionId: item.connectionId as string }
          : {}),
      });
    } catch {
      // A malformed locator cannot cause any server operation.
    }
  }
  return found.sort((a, b) => b.startedAt - a.startedAt).slice(0, 8);
}
