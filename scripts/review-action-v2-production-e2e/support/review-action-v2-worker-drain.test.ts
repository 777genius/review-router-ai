import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drainReviewActionV2Worker } from "./review-action-v2-worker-drain.js";

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout", "performance"],
  });
  vi.setSystemTime(new Date("2026-11-25T12:00:00.000Z"));
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

function fixture() {
  const cancellation = new AbortController();
  const runMaintenance = vi.fn(async () => undefined);
  const hasActiveCompletion = vi.fn(async () => true);
  const nextEligibleAt = vi.fn(async (): Promise<Date | null> => null);
  const closed = new Error("review_v2_e2e_worker_closed");
  return {
    runMaintenance,
    hasActiveCompletion,
    nextEligibleAt,
    closed,
    close: () => cancellation.abort(closed),
    run: (
      maxPasses = 12,
      options: { readonly retryDeadlineAtMs?: number } = {},
    ) =>
      drainReviewActionV2Worker(
        {
          runMaintenance,
          hasActiveCompletion,
          nextEligibleAt,
          signal: cancellation.signal,
          ...options,
        },
        maxPasses,
      ),
  };
}

describe("Review v2 E2E worker drain", () => {
  it.each([874, 2_594, 5_000])(
    "waits for a deferred retry in %i ms before spending another pass",
    async (delayMs) => {
      const worker = fixture();
      worker.hasActiveCompletion
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false);
      worker.nextEligibleAt.mockResolvedValue(new Date(Date.now() + delayMs));

      const pending = worker.run();
      await vi.advanceTimersByTimeAsync(delayMs - 1);
      expect(worker.runMaintenance).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(1);

      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toBe(true);
      expect(worker.runMaintenance).toHaveBeenCalledTimes(2);
      expect(worker.nextEligibleAt).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("waits for a 20-second persisted retry within the caller's 30-second deadline", async () => {
    const worker = fixture();
    worker.hasActiveCompletion
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    worker.nextEligibleAt.mockResolvedValue(new Date(Date.now() + 20_000));

    const pending = worker.run(12, {
      retryDeadlineAtMs: performance.now() + 30_000,
    });
    await vi.advanceTimersByTimeAsync(19_999);
    expect(worker.runMaintenance).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBe(true);
    expect(worker.runMaintenance).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects a 20-second retry without a caller deadline and does not wait", async () => {
    const worker = fixture();
    worker.nextEligibleAt.mockResolvedValue(new Date(Date.now() + 20_000));
    const startedAt = performance.now();

    await expect(worker.run()).resolves.toBe(false);

    expect(worker.runMaintenance).toHaveBeenCalledTimes(1);
    expect(performance.now()).toBe(startedAt);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("counts maintenance time against the same deadline across drain calls", async () => {
    const worker = fixture();
    const options = { retryDeadlineAtMs: performance.now() + 30_000 };
    worker.runMaintenance
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 8_000));
        return undefined;
      });
    worker.nextEligibleAt
      .mockResolvedValueOnce(new Date(Date.now() + 20_000))
      .mockImplementation(async () => new Date(Date.now() + 5_000));

    const pending = worker.run(12, options);
    await vi.advanceTimersByTimeAsync(28_000);

    await expect(pending).resolves.toBe(false);
    expect(worker.runMaintenance).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    const resumedAt = performance.now();
    await expect(worker.run(12, options)).resolves.toBe(false);
    expect(worker.runMaintenance).toHaveBeenCalledTimes(3);
    expect(performance.now()).toBe(resumedAt);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not start maintenance after the caller deadline has expired", async () => {
    const worker = fixture();

    await expect(
      worker.run(12, { retryDeadlineAtMs: performance.now() }),
    ).resolves.toBe(false);

    expect(worker.runMaintenance).not.toHaveBeenCalled();
    expect(worker.hasActiveCompletion).not.toHaveBeenCalled();
    expect(worker.nextEligibleAt).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["maintenance", "completion", "eligibility"] as const)(
    "rechecks the caller deadline after awaiting %s",
    async (stage) => {
      const worker = fixture();
      const options = { retryDeadlineAtMs: performance.now() + 30_000 };
      if (stage === "maintenance")
        worker.runMaintenance.mockImplementationOnce(async () => {
          vi.advanceTimersByTime(30_000);
          return undefined;
        });
      if (stage === "completion")
        worker.hasActiveCompletion.mockImplementationOnce(async () => {
          vi.advanceTimersByTime(30_000);
          return true;
        });
      if (stage === "eligibility")
        worker.nextEligibleAt.mockImplementationOnce(async () => {
          vi.advanceTimersByTime(30_000);
          return new Date(Date.now());
        });

      await expect(worker.run(12, options)).resolves.toBe(false);

      expect(worker.runMaintenance).toHaveBeenCalledTimes(1);
      expect(worker.hasActiveCompletion).toHaveBeenCalledTimes(
        stage === "maintenance" ? 0 : 1,
      );
      expect(worker.nextEligibleAt).toHaveBeenCalledTimes(
        stage === "eligibility" ? 1 : 0,
      );
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("does not start another pass when a retry timer wakes after the deadline", async () => {
    const worker = fixture();
    const retryDeadlineAtMs = performance.now() + 30_000;
    worker.nextEligibleAt.mockResolvedValue(new Date(Date.now() + 20_000));
    const pending = worker.run(12, { retryDeadlineAtMs });
    await vi.advanceTimersByTimeAsync(0);
    const now = vi.spyOn(performance, "now").mockReturnValue(retryDeadlineAtMs);
    try {
      await vi.advanceTimersByTimeAsync(20_000);
      await expect(pending).resolves.toBe(false);
      expect(worker.runMaintenance).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      now.mockRestore();
    }
  });

  it("runs already-due work immediately without installing a timer", async () => {
    const worker = fixture();
    worker.hasActiveCompletion
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    worker.nextEligibleAt.mockResolvedValue(new Date(Date.now()));
    const startedAt = Date.now();

    await expect(worker.run(2)).resolves.toBe(true);

    expect(worker.runMaintenance).toHaveBeenCalledTimes(2);
    expect(Date.now()).toBe(startedAt);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([false, true])(
    "preserves one-pass fault probes without reading deadlines or waiting (caller deadline: %s)",
    async (withDeadline) => {
      const worker = fixture();
      worker.nextEligibleAt.mockRejectedValue(
        new Error("deadline_read_must_not_run"),
      );

      await expect(
        worker.run(
          1,
          withDeadline ? { retryDeadlineAtMs: performance.now() + 30_000 } : {},
        ),
      ).resolves.toBe(false);

      expect(worker.runMaintenance).toHaveBeenCalledTimes(1);
      expect(worker.hasActiveCompletion).toHaveBeenCalledTimes(1);
      expect(worker.nextEligibleAt).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("keeps one 5-second wait budget across all passes", async () => {
    const worker = fixture();
    worker.nextEligibleAt
      .mockResolvedValueOnce(new Date(Date.now() + 4_000))
      .mockImplementationOnce(async () => new Date(Date.now() + 1_001));
    const startedAt = Date.now();

    const pending = worker.run();
    await vi.advanceTimersByTimeAsync(4_000);

    await expect(pending).resolves.toBe(false);
    expect(worker.runMaintenance).toHaveBeenCalledTimes(2);
    expect(worker.nextEligibleAt).toHaveBeenCalledTimes(2);
    expect(Date.now() - startedAt).toBe(4_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([4_000, 20_000])(
    "cancels a %i ms retry on close without another maintenance call",
    async (delayMs) => {
      const worker = fixture();
      worker.nextEligibleAt.mockResolvedValue(new Date(Date.now() + delayMs));
      const pending = worker.run(
        12,
        delayMs > 5_000
          ? { retryDeadlineAtMs: performance.now() + 30_000 }
          : {},
      );
      const rejected = expect(pending).rejects.toBe(worker.closed);
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(1);

      worker.close();

      await rejected;
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(worker.runMaintenance).toHaveBeenCalledTimes(1);
      await expect(worker.run()).rejects.toBe(worker.closed);
      expect(worker.runMaintenance).toHaveBeenCalledTimes(1);
    },
  );

  it("does not install a retry timer when close happens during the deadline read", async () => {
    const worker = fixture();
    worker.nextEligibleAt.mockImplementation(async () => {
      worker.close();
      return new Date(Date.now() + 4_000);
    });

    await expect(worker.run()).rejects.toBe(worker.closed);

    expect(worker.runMaintenance).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
