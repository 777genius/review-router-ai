// Small safe keys: scoped stable user/workspace locator; no signature or secret.
export const pageKey = (scope: string, cursor: string | null) =>
  ["gateway-accounts", scope, "page", cursor] as const;
/** Same-tab signal: a view saved or dismissed a connection of this owner. */
export const operationsChangedEvent = "rr-account-operations-changed";
export const announceOperationsChanged = (storageKey: string) =>
  window.dispatchEvent(
    new CustomEvent(operationsChangedEvent, { detail: storageKey }),
  );
export const operationKey = (scope: string, nonce: string) =>
  ["gateway-accounts", scope, "operation", nonce] as const;
export const noncePattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function savedNonces(key: string): string[] {
  const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
  if (
    !Array.isArray(saved) ||
    saved.length > 8 ||
    !saved.every((n) => typeof n === "string" && noncePattern.test(n))
  )
    throw new Error();
  return [...new Set(saved as string[])];
}
// A connect started while viewing a workspace records that workspace with its
// nonce. Only that workspace may receive it automatically; nonces without a
// record (rename, reconnect, requests from before this record) never attach.
export function savedConnectWorkspaces(
  key: string,
  nonces: readonly string[],
): Record<string, string> {
  const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? "{}");
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  return Object.fromEntries(
    nonces.flatMap((nonce) => {
      const workspaceId = (saved as Record<string, unknown>)[nonce];
      return typeof workspaceId === "string" && workspaceId.length <= 160
        ? [[nonce, workspaceId] as const]
        : [];
    }),
  );
}
/** An unconfirmed request this old is no longer checked and hides itself. */
export const staleUnconfirmedMs = 10 * 60_000;
// When each saved request started, so a stale unconfirmed one can be hidden.
// Requests from before this record have no time and count as old.
export function savedStartTimes(
  key: string,
  nonces: readonly string[],
): Record<string, number> {
  const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? "{}");
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  return Object.fromEntries(
    nonces.flatMap((nonce) => {
      const at = (saved as Record<string, unknown>)[nonce];
      return typeof at === "number" && Number.isSafeInteger(at) && at > 0
        ? [[nonce, at] as const]
        : [];
    }),
  );
}

/** Reconnect targets are non-secret row identifiers; only retained nonces apply. */
export function savedReconnectTargets(
  key: string,
  nonces: readonly string[],
): Record<string, string> {
  const raw = sessionStorage.getItem(key) ?? "{}";
  let saved: unknown;
  try {
    saved = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  return Object.fromEntries(
    nonces.flatMap((nonce) => {
      const id = (saved as Record<string, unknown>)[nonce];
      return typeof id === "string" && id.length > 0 && id.length <= 160
        ? [[nonce, id] as const]
        : [];
    }),
  );
}

export function savedStartTimesFor(
  times: Record<string, number>,
  nonces: readonly string[],
): Record<string, number> {
  return Object.fromEntries(
    nonces.flatMap((nonce) =>
      times[nonce] === undefined ? [] : [[nonce, times[nonce]] as const],
    ),
  );
}
