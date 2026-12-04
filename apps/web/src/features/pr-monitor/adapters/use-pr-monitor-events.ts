"use client";

import { useEffect, useState } from "react";
import { prMonitorEventsUrl, type PrMonitorScope } from "./pr-monitor-api";

export type PrMonitorLiveState =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "paused";

/** Events are invalidation hints. Authorized HTTP reads remain the only data source. */
export function usePrMonitorEvents(
  scope: PrMonitorScope,
  enabled: boolean,
  onInvalidate: () => boolean | Promise<boolean>,
  onDenied: () => void,
) {
  const [state, setState] = useState<PrMonitorLiveState>("connecting");
  const [reconciledRevision, setReconciledRevision] = useState<string | null>(
    null,
  );
  const { actorId, workspaceId, repositoryId } = scope;
  useEffect(() => {
    if (!enabled) return;
    let stream: EventSource | null = null;
    let pending: ReturnType<typeof setTimeout> | undefined;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    let probeTimer: ReturnType<typeof setTimeout> | undefined;
    let probeController: AbortController | undefined;
    const stopProbe = () => {
      clearTimeout(probeTimer);
      probeController?.abort();
      probeController = undefined;
    };
    let failures = 0;
    let stopped = false;
    let revision: string | null = null;
    const reconcile = () => {
      clearTimeout(pending);
      pending = setTimeout(() => {
        if (stopped) return;
        const dispatched = revision;
        void (async () => onInvalidate())().then(
          (completed) => {
            if (completed && !stopped && revision === dispatched)
              setReconciledRevision(dispatched);
          },
          () => {
            // Failed reconciliation must not publish a completion.
          },
        );
      }, 120);
    };
    const connect = () => {
      clearTimeout(reconnect);
      stopProbe();
      stream?.close();
      stream = null;
      if (document.hidden) {
        setState("paused");
        return;
      }
      if (typeof EventSource === "undefined") {
        setState("reconnecting");
        return;
      }
      setState("connecting");
      const url = prMonitorEventsUrl({ actorId, workspaceId, repositoryId });
      const source = new EventSource(url);
      stream = source;
      const current = () => !stopped && stream === source;
      const deny = () => {
        if (!current()) return;
        stopped = true;
        clearTimeout(pending);
        clearTimeout(reconnect);
        stopProbe();
        source.close();
        stream = null;
        onDenied();
      };
      // A live SSE request retains its original cookies. Probe current local
      // authority with a fresh request every two seconds, independently of the
      // GitHub Retry-After deadline. Transport failures retry; they do not prove
      // that the signed-in actor lost access.
      const scheduleProbe = () => {
        probeTimer = setTimeout(async () => {
          if (!current()) return;
          const controller = new AbortController();
          probeController = controller;
          const timeout = setTimeout(() => controller.abort(), 5_000);
          try {
            const response = await fetch(url, {
              method: "HEAD",
              credentials: "same-origin",
              cache: "no-store",
              signal: controller.signal,
            });
            if (
              !controller.signal.aborted &&
              (response.status === 401 || response.status === 403)
            )
              deny();
          } catch {
            // Transient transport failures do not establish access loss.
          } finally {
            clearTimeout(timeout);
            if (probeController === controller) {
              probeController = undefined;
              if (current()) scheduleProbe();
            }
          }
        }, 2_000);
      };
      scheduleProbe();
      source.addEventListener("open", () => {
        if (!current()) return;
        failures = 0;
        setState("connected");
        reconcile();
      });
      source.addEventListener("invalidate", (event) => {
        if (
          !current() ||
          !(event instanceof MessageEvent) ||
          typeof event.data !== "string" ||
          event.data.length > 1024
        )
          return;
        try {
          const value = JSON.parse(event.data) as { revision?: unknown } | null;
          if (
            typeof value?.revision !== "string" ||
            value.revision.length > 256 ||
            value.revision === revision
          )
            return;
          revision = value.revision;
          reconcile();
        } catch {
          /* Ignore malformed hints; periodic reads still reconcile. */
        }
      });
      source.addEventListener("denied", deny);
      source.addEventListener("unavailable", () => {
        if (current()) setState("reconnecting");
      });
      source.addEventListener("error", () => {
        if (!current()) return;
        setState("reconnecting");
        reconcile();
        // CONNECTING already retries natively; terminal HTTP failures such as
        // 503 leave CLOSED streams that need a bounded replacement.
        if (source.readyState === EventSource.CLOSED) {
          stream = null;
          stopProbe();
          source.close();
          reconnect = setTimeout(
            () => {
              if (!stopped) connect();
            },
            Math.min(30_000, 1000 * 2 ** Math.min(failures++, 5)),
          );
        }
      });
    };
    const visibility = () => {
      clearTimeout(pending);
      if (!stopped) connect();
    };
    connect();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      stopped = true;
      clearTimeout(pending);
      clearTimeout(reconnect);
      stopProbe();
      stream?.close();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [actorId, workspaceId, repositoryId, enabled, onInvalidate, onDenied]);
  return { state, reconciledRevision };
}
