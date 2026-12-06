import { performance } from "node:perf_hooks";

export interface FixtureDeadline {
  readonly signal: AbortSignal;
  remaining(capMs?: number): number;
  wait<T>(operation: () => Promise<T>): Promise<T>;
}

/** One deadline for this fixture phase, including HTTP, SQL and browser waits. */
export async function withDeadline<T>(
  timeoutMs: number,
  operation: (deadline: FixtureDeadline) => Promise<T>,
): Promise<T> {
  const controller = new globalThis.AbortController();
  const failure = new Error("PR Monitor fixture phase deadline exceeded");
  const until = performance.now() + timeoutMs;
  const timer = setTimeout(() => controller.abort(failure), timeoutMs);
  const deadline: FixtureDeadline = {
    signal: controller.signal,
    remaining(capMs = Number.POSITIVE_INFINITY) {
      const remaining = until - performance.now();
      if (controller.signal.aborted || remaining <= 0) {
        controller.abort(failure);
        throw failure;
      }
      return Math.min(capMs, Math.max(1, Math.floor(remaining)));
    },
    async wait(action) {
      deadline.remaining();
      let rejectAborted: () => void = () => {};
      const aborted = new Promise<never>((_resolve, reject) => {
        rejectAborted = () => reject(failure);
        controller.signal.addEventListener("abort", rejectAborted, {
          once: true,
        });
      });
      try {
        const pending = Promise.resolve().then(() => {
          deadline.remaining();
          return action();
        });
        const result = await Promise.race([pending, aborted]);
        deadline.remaining();
        return result;
      } finally {
        controller.signal.removeEventListener("abort", rejectAborted);
      }
    },
  };
  try {
    return await deadline.wait(() => operation(deadline));
  } finally {
    clearTimeout(timer);
  }
}

/** A failed close must not skip another resource or the final receipt. */
export async function cleanupFixture(
  steps: readonly (readonly [string, () => unknown | Promise<unknown>])[],
  onFailure: (step: string) => void,
): Promise<void> {
  for (const [name, close] of steps) {
    try {
      await close();
    } catch {
      onFailure(name);
    }
  }
}
