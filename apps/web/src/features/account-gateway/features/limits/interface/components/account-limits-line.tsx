"use client";

import {
  AccountDiagnosisError,
  accountDiagnosisMessage,
  type AccountLimitsView,
  type AccountsResult,
} from "../../../../public";

import { createContext, useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, type QueryClient } from "@tanstack/react-query";
import { Button } from "@reviewrouter/ui";
import { RefreshCw } from "lucide-react";
import { ACCOUNT_LIMITS_OBSERVATION_TTL_MS } from "@reviewrouter/features-provider-accounts/account-limits";
import {
  accountLimitsKey,
  claimAccountLimitsAutoRefresh,
  releaseAccountLimits,
  removeAccountLimits,
} from "../../application/account-limits-query";
import {
  accountLimitsOptions,
  accountLimitsRefreshOptions,
} from "../state/account-limits-options";
import type {
  AccountLimitsRefresh,
  AccountLimitsRequest,
} from "../../application/account-limits-request";

export const AccountLimitsReadContext = createContext<{
  scope: string;
  context: string;
  workspaceId?: string | undefined;
  client: QueryClient;
  projections?: ReadonlyMap<
    string,
    {
      displayToken: string;
      status: AccountLimitsView["status"];
      fetchedAt: string;
    }
  >;
  denied?: boolean;
  removed?: ReadonlySet<string>;
  replacingBootstrap?: boolean;
  allowed?: ReadonlySet<string>;
} | null>(null);

function instant(value: string | null, local: boolean) {
  if (!value) return "unknown";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "unknown";
  if (!local)
    return `${date
      .toISOString()
      .replace("T", " ")
      .replace(/\.\d{3}Z$/, " UTC+00:00")}`;
  const offset = -date.getTimezoneOffset();
  const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0");
  const minutes = String(Math.abs(offset) % 60).padStart(2, "0");
  return `${new Intl.DateTimeFormat("en-GB", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date)} UTC${offset >= 0 ? "+" : "-"}${hours}:${minutes}`;
}
const statusText = {
  unknown: "No limits saved yet",
  unsupported: "Limits not supported",
  unavailable: "",
  restricted: "Limits visible to the owner only",
};

type LimitsWindow = Extract<
  AccountLimitsView,
  { status: "snapshot" }
>["windows"][number];

/** The compact summary: at most two known plan windows, rate limits last. */
function summaryWindows(windows: readonly LimitsWindow[]) {
  return windows
    .filter(
      (window) =>
        window.dimension === undefined ||
        window.remainingPercent !== null ||
        (window.dimension === "plan_quota" && window.resetAt !== null),
    )
    .sort(
      (left, right) =>
        Number(left.dimension === "rate_limit") -
        Number(right.dimension === "rate_limit"),
    )
    .slice(0, 2);
}

/**
 * The clock ages on screen are counted from (78, rule 2): it starts at
 * `anchor`, the server time of the read, or at mount, and ticks every second.
 * Null until mounted, so the server and the first client render agree.
 */
export function useAgeClock(anchor?: string): number | null {
  const [clock, setClock] = useState<number | null>(null);
  useEffect(() => {
    const started = Date.now();
    const base = anchor ? Date.parse(anchor) : started;
    setClock(base);
    const timer = window.setInterval(
      () => setClock(base + Date.now() - started),
      1_000,
    );
    return () => window.clearInterval(timer);
  }, [anchor]);
  return clock;
}

export function durationText(minutes: number) {
  const days = Math.floor(minutes / 1_440);
  const hours = Math.floor((minutes % 1_440) / 60);
  const remaining = minutes % 60;
  return days
    ? `${days}d${hours ? ` ${hours}h` : ""}`
    : hours
      ? `${hours}h${remaining ? ` ${remaining}m` : ""}`
      : `${remaining}m`;
}

function resetText(reset: number, now: number) {
  if (!Number.isFinite(reset)) return "Reset unknown";
  if (now >= reset) return "Reset pending";
  return `Resets in ${durationText(Math.ceil((reset - now) / 60_000))}`;
}

/**
 * The age of an observation that is no longer current, instead of an alarming
 * badge: last known values are normal, not an error. A passed reset alone is
 * already said by "Reset pending".
 */
function observationAge(window: LimitsWindow, now: number) {
  const observed = window.observedAt ? Date.parse(window.observedAt) : NaN;
  if (!Number.isFinite(observed)) return "as of unknown time";
  const age = now - observed;
  return age >= ACCOUNT_LIMITS_OBSERVATION_TTL_MS
    ? `as of ${durationText(Math.floor(age / 60_000))} ago`
    : null;
}

export function AccountLimitsLine({
  scope,
  context,
  connectionId,
  workspaceId,
  client,
  initialData,
  blocked = false,
  expectedDisplayToken,
  expectedStatus,
  expectedFetchedAt,
  refresh: refreshLimits,
}: AccountLimitsRequest & {
  scope: string;
  client: QueryClient;
  refresh: AccountLimitsRefresh;
  initialData?: AccountLimitsView | undefined;
  blocked?: boolean;
  expectedDisplayToken?: string | undefined;
  expectedStatus?: AccountLimitsView["status"] | undefined;
  expectedFetchedAt?: string | undefined;
}) {
  const reading = useRef(false);
  const initialRefresh = useRef<string | null>(null);
  const refresh = useMutation(
    accountLimitsRefreshOptions(
      scope,
      { context, connectionId, workspaceId },
      client,
      refreshLimits,
    ),
    client,
  );
  const mutateRefresh = refresh.mutate;
  const refreshCurrent = useCallback(() => {
    if (reading.current) return;
    reading.current = true;
    mutateRefresh(undefined, {
      onSettled: () => {
        reading.current = false;
      },
    });
  }, [mutateRefresh]);
  const query = useQuery(
    {
      ...accountLimitsOptions(
        scope,
        { context, connectionId, workspaceId },
        client,
      ),
      // Inventory survives tab unmounts, but its extracted limits are released.
      // Recover a missing projection through the authorized cached-read route;
      // this never probes the provider or retries an existing observation.
      enabled:
        Boolean(context) &&
        !blocked &&
        !initialData &&
        expectedStatus !== "restricted" &&
        expectedStatus !== "unsupported" &&
        client.getQueryData(accountLimitsKey(scope, connectionId)) ===
          undefined,
      ...(initialData
        ? {
            initialData: {
              status: "ok",
              value: initialData,
            } as AccountsResult<AccountLimitsView>,
          }
        : {}),
    },
    client,
  );
  const cachedView = query.data?.status === "ok" ? query.data.value : null;
  const changed =
    expectedDisplayToken !== undefined &&
    cachedView?.displayToken !== expectedDisplayToken &&
    (!cachedView ||
      !expectedFetchedAt ||
      cachedView.fetchedAt <= expectedFetchedAt);
  const view = changed ? null : cachedView;
  const fetchedAt = view?.fetchedAt;
  // A source with quota-only refresh (today Codex, which has no background
  // collector) refreshes once when the card opens showing missing or old
  // limits. Sources without it stay cached-only. Judged as the card opens,
  // by the domain's stale flag computed at that read (one owner of the rule).
  const outdatedWhenRead =
    view?.status === "snapshot" &&
    summaryWindows(view.windows).some((window) => window.stale);
  const refreshOnOpen =
    view?.refreshAvailable === true &&
    ((view.status === "unknown" && view.reason === "missing_snapshot") ||
      outdatedWhenRead);
  const displayToken = view?.displayToken;
  useEffect(() => {
    if (
      !context ||
      blocked ||
      !refreshOnOpen ||
      !displayToken ||
      initialRefresh.current === displayToken
    )
      return;
    initialRefresh.current = displayToken;
    if (!claimAccountLimitsAutoRefresh(scope, connectionId, displayToken))
      return;
    refreshCurrent();
  }, [
    context,
    blocked,
    refreshOnOpen,
    displayToken,
    scope,
    connectionId,
    refreshCurrent,
  ]);
  const clock = useAgeClock(fetchedAt);
  // Local times only after mount, so the server and first client render agree.
  const local = clock !== null;
  useEffect(() => {
    if (blocked) void removeAccountLimits(client, scope, connectionId);
  }, [blocked, client, scope, connectionId]);
  useEffect(
    () => () => {
      releaseAccountLimits(client, scope, connectionId);
    },
    [client, scope, connectionId],
  );
  if (blocked)
    return (
      <p className="mt-2 text-xs text-slate-400">
        Limits unavailable while connection changes
      </p>
    );
  const now = clock ?? (view ? Date.parse(view.fetchedAt) : 0);
  const denied =
    query.data &&
    query.data.status !== "ok" &&
    query.data.status !== "unavailable";
  if (denied) return null;
  const restricted =
    view?.status === "restricted" ||
    (changed && expectedStatus === "restricted");
  const unsupported =
    view?.status === "unsupported" ||
    (changed && expectedStatus === "unsupported");
  const unavailable =
    view?.status === "unavailable" ||
    (changed && expectedStatus === "unavailable");
  return (
    <div
      className="mt-2 flex min-w-0 items-start gap-2 text-xs text-slate-400"
      aria-label="Account limits"
    >
      <div className="min-w-0 flex-1 space-y-2">
        {view?.status === "snapshot" ? (
          <>
            {summaryWindows(view.windows).map((window, index) => {
              const reset = window.resetAt ? Date.parse(window.resetAt) : NaN;
              const age = observationAge(window, now);
              return (
                <div
                  key={`${window.label}:${index}`}
                  className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5"
                >
                  <span className="min-w-4 shrink-0">{window.label}</span>
                  <span className="min-w-20 font-semibold tabular-nums text-slate-100">
                    {window.remainingPercent === null
                      ? window.dimension === "plan_quota"
                        ? "Remaining not reported"
                        : "Remaining unknown"
                      : `${window.remainingPercent}% left`}
                  </span>
                  {window.remainingPercent !== null ? (
                    <div
                      role="progressbar"
                      aria-label={`${window.label} remaining`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={window.remainingPercent}
                      aria-valuetext={`${window.remainingPercent}% remaining${window.usedPercent === null ? "" : `; ${window.usedPercent}% used`}`}
                      className="h-1 w-16 shrink-0 overflow-hidden rounded-full bg-slate-700 sm:w-20"
                    >
                      <div
                        className={
                          window.remainingPercent <= 5
                            ? "h-full bg-rose-400"
                            : window.remainingPercent <= 20
                              ? "h-full bg-amber-400"
                              : "h-full bg-cyan-400"
                        }
                        style={{ width: `${window.remainingPercent}%` }}
                      />
                    </div>
                  ) : null}
                  <span className="whitespace-nowrap tabular-nums">
                    {resetText(reset, now)}
                  </span>
                  {age ? (
                    <span className="whitespace-nowrap tabular-nums">
                      {age}
                    </span>
                  ) : null}
                </div>
              );
            })}
            <details>
              <summary className="w-fit cursor-pointer rounded text-slate-500 hover:text-slate-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300/70">
                Details
              </summary>
              <div className="mt-2 space-y-2 break-words">
                <p>
                  {view.scope === "subscription" ? "Subscription" : "Account"}{" "}
                  limits
                  {" · "}shared across all activity
                </p>
                <p>Ready describes the connection, not its remaining quota.</p>
                {view.windows.map((window, index) => (
                  <div key={`${window.label}:${index}`} className="space-y-1">
                    <p>
                      {window.label}
                      {" · "}
                      {window.usedPercent === null
                        ? "Used unknown"
                        : `${window.usedPercent}% used`}
                    </p>
                    {window.dimension ? (
                      <p>
                        {window.dimension === "rate_limit"
                          ? "Rate limit"
                          : "Plan quota"}
                        {window.unit && window.unit !== "unknown"
                          ? ` · ${window.unit}`
                          : ""}
                      </p>
                    ) : null}
                    <p>Reset: {instant(window.resetAt, local)}</p>
                    <p>As of: {instant(window.observedAt, local)}</p>
                  </div>
                ))}
              </div>
            </details>
          </>
        ) : (
          <p>
            {restricted
              ? statusText.restricted
              : unsupported
                ? statusText.unsupported
                : unavailable
                  ? null
                  : view
                    ? statusText[view.status]
                    : statusText.unknown}
          </p>
        )}
        {query.isError || query.data?.status === "unavailable" ? (
          <p role="status">Could not reload saved limits.</p>
        ) : null}
        {refresh.data?.newer === false &&
        // Only beside the snapshot that refresh installed, not a later one.
        refresh.data.displayToken === view?.displayToken &&
        refresh.data.fetchedAt === view.fetchedAt &&
        outdatedWhenRead ? (
          // A refresh whose newest observation is no newer than before must
          // say so instead of leaving only an old "as of" age.
          <p role="status">
            Refresh returned no newer limits. Try again later, or reconnect the
            account if this keeps happening.
          </p>
        ) : null}
        {refresh.isError ? (
          <p role="status">
            {accountDiagnosisMessage(
              refresh.error instanceof AccountDiagnosisError
                ? refresh.error.diagnosis
                : undefined,
            )}{" "}
            Saved observations are unchanged.
          </p>
        ) : null}
      </div>
      {context && !restricted && !unsupported ? (
        <Button
          variant="ghost"
          size="sm"
          className="size-8 min-h-8 rounded-lg p-0 text-slate-400"
          aria-label={
            view?.refreshAvailable ? "Refresh limits" : "Reload saved limits"
          }
          title={
            view?.refreshAvailable
              ? "Fetch current limits without running a model."
              : "Reload the saved snapshot. Does not contact the provider."
          }
          disabled={query.isFetching || refresh.isPending}
          onClick={() => {
            if (view?.refreshAvailable) {
              refreshCurrent();
              return;
            }
            if (reading.current) return;
            reading.current = true;
            void query.refetch().finally(() => {
              reading.current = false;
            });
          }}
        >
          <RefreshCw
            aria-hidden="true"
            className={`size-3.5${query.isFetching || refresh.isPending ? " motion-safe:animate-spin" : ""}`}
          />
        </Button>
      ) : null}
    </div>
  );
}
