import { setTimeout as delay } from "node:timers/promises";
import { prMonitorErrorStatus } from "./errors";

// Keep a five-second cleanup margin below the route's 60-second limit.
export const prMonitorStreamDurationMs = 55_000;

export interface PrMonitorStreamPorts {
  readonly authorize: (signal: AbortSignal) => Promise<void>;
  readonly readRevision: (signal: AbortSignal) => Promise<string | null>;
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
  let cleanup = () => {};
  const duration = ports.maxDurationMs ?? prMonitorStreamDurationMs;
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
      const finish = () => {
        if (cancelled) return;
        cancelled = true;
        cleanup();
        lifetime.abort();
        controller.close();
      };
      const timer = setTimeout(finish, duration);
      cleanup = () => {
        clearTimeout(timer);
        ports.signal.removeEventListener("abort", finish);
      };
      ports.signal.addEventListener("abort", finish, { once: true });
      if (ports.signal.aborted) finish();
      else void pump(ports, signal, send).finally(finish);
    },
    cancel() {
      cancelled = true;
      cleanup();
      lifetime.abort();
    },
  });
}

/** Stop waiting for a port immediately when the stream is cancelled or expires. */
function awaitWithAbort<T>(
  operation: () => Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  signal.throwIfAborted();
  let onAbort: () => void = () => undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  const pending = Promise.resolve().then(() => {
    signal.throwIfAborted();
    return operation();
  });
  return Promise.race([pending, aborted]).finally(() => {
    signal.removeEventListener("abort", onAbort);
  });
}

async function pump(
  ports: PrMonitorStreamPorts,
  signal: AbortSignal,
  send: (event: string, data: unknown) => void,
): Promise<void> {
  const until =
    performance.now() + (ports.maxDurationMs ?? prMonitorStreamDurationMs);
  let previous: string | null | undefined;
  try {
    while (!signal.aborted && performance.now() < until) {
      const revision = await awaitWithAbort(
        () => ports.readRevision(signal),
        signal,
      );
      signal.throwIfAborted();
      await awaitWithAbort(() => ports.authorize(signal), signal);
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
