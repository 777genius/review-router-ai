import { setTimeout as delay } from "node:timers/promises";
import { prMonitorErrorStatus } from "./errors";

export interface PrMonitorStreamPorts {
  readonly authorize: () => Promise<void>;
  readonly readRevision: () => Promise<string | null>;
  readonly signal: AbortSignal;
  /** Host/test policy only; clients cannot select these values. */
  readonly intervalMs?: number;
  readonly maxDurationMs?: number;
}

/** SSE is browser push; its host observes existing durable delivery rows every two seconds. */
export function createPrMonitorEventStream(
  ports: PrMonitorStreamPorts,
): ReadableStream<Uint8Array> {
  const lifetime = new AbortController();
  const signal = AbortSignal.any([ports.signal, lifetime.signal]);
  const encoder = new TextEncoder();
  let cancelled = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) => {
        if (!cancelled && !signal.aborted)
          controller.enqueue(
            encoder.encode(
              `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
            ),
          );
      };
      void pump(ports, signal, send).finally(() => {
        if (!cancelled) {
          cancelled = true;
          controller.close();
        }
      });
    },
    cancel() {
      cancelled = true;
      lifetime.abort();
    },
  });
}

async function pump(
  ports: PrMonitorStreamPorts,
  signal: AbortSignal,
  send: (event: string, data: unknown) => void,
): Promise<void> {
  const until = performance.now() + (ports.maxDurationMs ?? 55_000);
  let previous: string | null | undefined;
  try {
    while (!signal.aborted && performance.now() < until) {
      await ports.authorize();
      signal.throwIfAborted();
      const revision = await ports.readRevision();
      signal.throwIfAborted();
      await ports.authorize();
      signal.throwIfAborted();
      if (revision !== previous) {
        send("invalidate", { revision: revision ?? "initial" });
        previous = revision;
      } else send("heartbeat", {});
      await delay(ports.intervalMs ?? 2_000, undefined, { signal });
    }
  } catch (error) {
    if (!signal.aborted) {
      const status = prMonitorErrorStatus(error);
      send(status === 401 || status === 403 ? "denied" : "unavailable", {});
    }
  }
}
