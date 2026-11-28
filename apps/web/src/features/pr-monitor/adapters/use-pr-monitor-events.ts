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
  onInvalidate: () => void,
  onDenied: () => void,
): PrMonitorLiveState {
  const [state, setState] = useState<PrMonitorLiveState>("connecting");
  const { actorId, workspaceId, repositoryId } = scope;
  useEffect(() => {
    if (!enabled) return;
    let stream: EventSource | null = null;
    let pending: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let revision: string | null = null;
    const reconcile = () => {
      clearTimeout(pending);
      pending = setTimeout(() => {
        if (!stopped) onInvalidate();
      }, 120);
    };
    const connect = () => {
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
      const source = new EventSource(
        prMonitorEventsUrl({ actorId, workspaceId, repositoryId }),
      );
      stream = source;
      const current = () => !stopped && stream === source;
      source.addEventListener("open", () => {
        if (!current()) return;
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
      source.addEventListener("denied", () => {
        if (!current()) return;
        stopped = true;
        clearTimeout(pending);
        source.close();
        stream = null;
        onDenied();
      });
      source.addEventListener("unavailable", () => {
        if (current()) setState("reconnecting");
      });
      source.addEventListener("error", () => {
        if (!current()) return;
        setState("reconnecting");
        reconcile();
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
      stream?.close();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [actorId, workspaceId, repositoryId, enabled, onInvalidate, onDenied]);
  return state;
}
