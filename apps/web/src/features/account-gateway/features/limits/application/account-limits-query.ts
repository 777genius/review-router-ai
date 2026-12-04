import { ACCOUNT_LIMITS_OBSERVATION_TTL_MS } from "@reviewrouter/features-provider-accounts/account-limits";
import type {
  AccountLimitsView,
  AccountsResult,
  AccountView,
} from "../../../public";
import type { QueryClient } from "@tanstack/react-query";

export const accountLimitsKey = (scope: string, connectionId: string) =>
  ["account-limits", scope, connectionId] as const;
export const accountLimitsScope = (context: string, workspaceId?: string) =>
  `${workspaceId ? `workspace:${workspaceId}` : "personal"}:${context.split(".")[0] ?? ""}`;

/** A refreshed observation stays current for the domain observation TTL. */
export const ACCOUNT_LIMITS_AUTO_REFRESH_COOLDOWN_MS =
  ACCOUNT_LIMITS_OBSERVATION_TTL_MS;
const autoRefreshAttempts = new Map<string, number>();

/**
 * Opening an account may refresh its quota without a click. Remounts, tab
 * switches and failed attempts in this browser tab still reach the provider at
 * most once per account generation and cooldown; explicit refresh is unaffected.
 */
export function claimAccountLimitsAutoRefresh(
  scope: string,
  connectionId: string,
  displayToken: string,
  now = Date.now(),
): boolean {
  for (const [key, attemptedAt] of autoRefreshAttempts)
    if (now - attemptedAt >= ACCOUNT_LIMITS_AUTO_REFRESH_COOLDOWN_MS)
      autoRefreshAttempts.delete(key);
  const key = JSON.stringify([scope, connectionId, displayToken]);
  if (autoRefreshAttempts.has(key)) return false;
  autoRefreshAttempts.set(key, now);
  return true;
}

/** Latest observation time of each window of a snapshot, by window label. */
function windowObservations(view: AccountLimitsView): Map<string, number> {
  const observed = new Map<string, number>();
  if (view.status !== "snapshot") return observed;
  for (const window of view.windows) {
    const at = window.observedAt ? Date.parse(window.observedAt) : NaN;
    if (Number.isFinite(at))
      observed.set(
        window.label,
        Math.max(at, observed.get(window.label) ?? -Infinity),
      );
  }
  return observed;
}

/** Whether any window of `after` was observed later than in `before`. */
export function hasNewerObservation(
  before: AccountLimitsView,
  after: AccountLimitsView,
): boolean {
  const previous = windowObservations(before);
  return [...windowObservations(after)].some(
    ([label, at]) => at > (previous.get(label) ?? -Infinity),
  );
}

/**
 * Result of a refresh that reached the cache: the snapshot it installed and
 * whether the source reported any newer window observation. Undefined when a
 * newer view or another account lifetime made the result irrelevant.
 */
/** Move the server projection into its sole interactive cache before storing inventory. */
export function extractAccountLimits<
  T extends { accounts: readonly AccountView[] },
>(
  client: QueryClient,
  scope: string,
  result: AccountsResult<T>,
): AccountsResult<T> {
  if (result.status !== "ok") return result;
  return {
    ...result,
    value: {
      ...result.value,
      accounts: result.value.accounts.map((account) => {
        const { limits, ...inventory } = account;
        if (limits) {
          const key = accountLimitsKey(scope, account.connectionId);
          const prior =
            client.getQueryData<AccountsResult<AccountLimitsView>>(key);
          if (
            prior?.status !== "ok" ||
            prior.value.displayToken !== limits.displayToken ||
            // A later inventory read can still carry an older saved
            // observation; it must not replace a newer refreshed one.
            (prior.value.fetchedAt < limits.fetchedAt &&
              !hasNewerObservation(limits, prior.value))
          ) {
            void client.cancelQueries({ queryKey: key, exact: true });
            client.setQueryData(key, { status: "ok", value: limits });
          }
        }
        return inventory;
      }),
    },
  };
}

export async function removeAccountLimits(
  client: QueryClient,
  scope: string,
  connectionId?: string,
) {
  const queryKey = connectionId
    ? accountLimitsKey(scope, connectionId)
    : (["account-limits", scope] as const);
  await client.cancelQueries({
    queryKey,
    ...(connectionId ? { exact: true } : {}),
  });
  client.removeQueries({ queryKey, ...(connectionId ? { exact: true } : {}) });
}

/** Release an old view without evicting another mounted view of the same account. */
export function releaseAccountLimits(
  client: QueryClient,
  scope: string,
  connectionId?: string,
) {
  queueMicrotask(() => {
    const queryKey = connectionId
      ? accountLimitsKey(scope, connectionId)
      : (["account-limits", scope] as const);
    for (const query of client.getQueryCache().findAll({ queryKey })) {
      if (query.getObserversCount() === 0) {
        void client.cancelQueries({ queryKey: query.queryKey, exact: true });
        client.removeQueries({ queryKey: query.queryKey, exact: true });
      }
    }
  });
}

export async function removeAccountLimitsForConnection(
  client: QueryClient,
  connectionId: string,
) {
  const queries = client.getQueryCache().findAll({
    predicate: (query) =>
      query.queryKey[0] === "account-limits" &&
      query.queryKey[2] === connectionId,
  });
  await Promise.all(
    queries.map((query) =>
      client.cancelQueries({ queryKey: query.queryKey, exact: true }),
    ),
  );
  for (const query of queries)
    client.removeQueries({ queryKey: query.queryKey, exact: true });
}
