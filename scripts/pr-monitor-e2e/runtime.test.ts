import { performance } from "node:perf_hooks";
import { setImmediate } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanupFixture,
  withDeadline,
  type FixtureDeadline,
} from "./runtime.ts";

describe("PR Monitor fixture phase deadline", () => {
  afterEach(() => vi.restoreAllMocks());

  it("rejects a pending HTTP/DB await and aborts its signal before later actions", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    let entered: (deadline: FixtureDeadline) => void = () => {};
    const started = new Promise<FixtureDeadline>((resolve) => {
      entered = resolve;
    });
    let nextAction = false;
    let complete: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      complete = resolve;
    });
    const result = withDeadline(60_000, async (deadline) => {
      await deadline.wait(() => {
        entered(deadline);
        return pending;
      });
      nextAction = true;
    });
    const rejection = expect(result).rejects.toThrow(
      "fixture phase deadline exceeded",
    );
    const deadline = await started;
    now = 60_001;
    expect(() => deadline.remaining()).toThrow(
      "fixture phase deadline exceeded",
    );
    await rejection;
    expect(deadline.signal.aborted).toBe(true);
    complete?.();
    await setImmediate();
    expect(nextAction).toBe(false);
  });

  it("aborts a stalled action when the timer fires without a remaining check", async () => {
    vi.useFakeTimers();
    try {
      let entered: (deadline: FixtureDeadline) => void = () => {};
      const started = new Promise<FixtureDeadline>((resolve) => {
        entered = resolve;
      });
      const result = withDeadline(60_000, async (deadline) => {
        entered(deadline);
        return new Promise<never>(() => {});
      });
      const rejection = expect(result).rejects.toThrow(
        "fixture phase deadline exceeded",
      );
      const deadline = await started;
      await vi.advanceTimersByTimeAsync(60_000);
      await rejection;
      expect(deadline.signal.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("observes abort rejection when an action checks an expired deadline synchronously", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const unhandled: unknown[] = [];
    const recordUnhandled = (error: unknown) => {
      unhandled.push(error);
    };
    process.on("unhandledRejection", recordUnhandled);
    try {
      await expect(
        withDeadline(1_000, (deadline) => {
          now = 1_001;
          deadline.remaining();
          return Promise.resolve();
        }),
      ).rejects.toThrow("fixture phase deadline exceeded");
      await setImmediate();
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", recordUnhandled);
    }
  });

  it("rejects a fulfilled result after monotonic expiry before the timer runs", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    await expect(
      withDeadline(1_000, () => {
        now = 1_001;
        return Promise.resolve("late result");
      }),
    ).rejects.toThrow("fixture phase deadline exceeded");
  });

  it("does not start queued work after its monotonic budget expires", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const action = vi.fn(async () => "result");
    const result = withDeadline(1_000, action);
    now = 1_001;
    await expect(result).rejects.toThrow("fixture phase deadline exceeded");
    expect(action).not.toHaveBeenCalled();
  });

  it("caps visible waits and prevents starting work after the deadline", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    let entered: (deadline: FixtureDeadline) => void = () => {};
    const started = new Promise<FixtureDeadline>((resolve) => {
      entered = resolve;
    });
    let called = false;
    const result = withDeadline(60_000, async (deadline) => {
      entered(deadline);
      return new Promise<never>(() => {});
    });
    const rejection = expect(result).rejects.toThrow(
      "fixture phase deadline exceeded",
    );
    const deadline = await started;
    expect(deadline.remaining(15)).toBe(15);
    now = 60_001;
    await expect(
      deadline.wait(async () => {
        called = true;
      }),
    ).rejects.toThrow("fixture phase deadline exceeded");
    await rejection;
    expect(called).toBe(false);
  });

  it("preserves an earlier operation error and cancels its deadline timer", async () => {
    const original = new Error("signed delivery failed");
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    let signal: AbortSignal | undefined;
    await expect(
      withDeadline(25, async (deadline) => {
        signal = deadline.signal;
        now = 26;
        throw original;
      }),
    ).rejects.toBe(original);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(signal?.aborted).toBe(false);
  });
});

describe("PR Monitor fixture cleanup", () => {
  it("attempts server and receipt after browser close rejects, preserving the original error", async () => {
    const receipt = {
      passed: true,
      error: "original phase failure",
      failures: [] as string[],
    };
    const called: string[] = [];
    await cleanupFixture(
      [
        [
          "browser",
          async () => {
            throw new Error("close failed");
          },
        ],
        [
          "server",
          async () => {
            called.push("server");
          },
        ],
        [
          "source evidence",
          async () => {
            throw new Error("git unavailable");
          },
        ],
        [
          "receipt",
          async () => {
            called.push("receipt");
            expect(receipt.passed).toBe(false);
          },
        ],
      ],
      (name) => {
        receipt.passed = false;
        receipt.failures.push(name);
      },
    );
    expect(called).toEqual(["server", "receipt"]);
    expect(receipt.failures).toEqual(["browser", "source evidence"]);
    expect(receipt.error).toBe("original phase failure");
  });
});
