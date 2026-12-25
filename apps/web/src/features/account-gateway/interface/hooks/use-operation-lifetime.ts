"use client";

import { useEffect, useRef, useState } from "react";
import type {
  AccountOperationView,
  AccountsResult,
} from "../../application/account-views";
import { staleUnconfirmedMs } from "../state/account-gateway-operation-state";

/** How long a sign-in is followed before it counts as not completed. */
export const signInWindowMs = 15 * 60_000;
/** How often an unconfirmed result is read again while it may still settle. */
export const unconfirmedRecheckMs = 15_000;

/**
 * Time-based outcome of one saved request: a sign-in that was not completed
 * in time is expired, and an unconfirmed result that stayed unconfirmed long
 * enough is hidden instead of piling up (the account list shows what really
 * exists). Also tells the host the latest known state of the request.
 */
export function useOperationLifetime({
  nonce,
  data,
  isError,
  isFetched,
  isFetching,
  startedAt,
  expiresAt,
  onState,
  dismiss,
  retainUnknown = false,
}: {
  nonce: string;
  data: AccountsResult<AccountOperationView> | undefined;
  isError: boolean;
  isFetched: boolean;
  isFetching: boolean;
  startedAt: number | undefined;
  /** When a waiting sign-in stops being followed. */
  expiresAt: number;
  onState:
    | ((nonce: string, state: AccountOperationView["state"]) => void)
    | undefined;
  dismiss(): void;
  retainUnknown?: boolean | undefined;
}): { expired: boolean } {
  const state = data?.status === "ok" ? data.value.state : undefined;
  // A failed or refused read counts as unconfirmed: it never holds the form.
  const reported = state ?? (data || isError ? "unknown" : undefined);
  useEffect(() => {
    if (reported) onState?.(nonce, reported);
  }, [nonce, reported, onState]);
  const [now, setNow] = useState(() => Date.now());
  const watching = state === "pending" || state === "unknown";
  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(() => setNow(Date.now()), unconfirmedRecheckMs);
    return () => clearInterval(timer);
  }, [watching]);
  const stale =
    !retainUnknown &&
    state === "unknown" &&
    (startedAt === undefined || now - startedAt >= staleUnconfirmedMs);
  const settledRead = isFetched && !isFetching;
  const hidStale = useRef(false);
  useEffect(() => {
    if (!stale || !settledRead || hidStale.current) return;
    hidStale.current = true;
    dismiss();
  }, [stale, settledRead, dismiss]);
  return { expired: state === "pending" && now >= expiresAt };
}
