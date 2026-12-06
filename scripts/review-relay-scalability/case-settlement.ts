/** Vitest may report a timeout before the callback and its cleanup settle. */
export function createSettledLoadCaseRunner() {
  let pending: Promise<void> | null = null;
  let previousSignal: AbortSignal | null = null;
  let interrupted = false;
  return {
    async run(
      signal: AbortSignal,
      runCase: () => Promise<void>,
    ): Promise<void> {
      // Retain the signal after settlement: Vitest can detect a late timeout
      // after the callback resolves, before it schedules the next case.
      if (previousSignal?.aborted || signal.aborted) interrupted = true;
      if (interrupted)
        throw new Error("relay_load_suite_stopped_after_timeout_or_cancel");
      if (pending) throw new Error("relay_load_previous_case_not_settled");
      previousSignal = signal;
      const current = Promise.resolve().then(() => {
        if (signal.aborted)
          throw new Error("relay_load_suite_stopped_after_timeout_or_cancel");
        return runCase();
      });
      pending = current;
      try {
        await current;
      } finally {
        pending = null;
      }
    },
    async settle(): Promise<void> {
      // The original test keeps its failure. Teardown waits for its whole
      // callback, including fixture cleanup, within Vitest's existing hook budget.
      await pending?.catch(() => undefined);
    },
  };
}
