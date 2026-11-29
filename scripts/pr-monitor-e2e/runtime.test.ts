import { describe, expect, it } from "vitest";
import { cleanupFixture, withDeadline } from "./runtime.ts";

describe("PR Monitor fixture phase deadline", () => {
  it("rejects a pending HTTP/DB await and aborts its signal before later actions", async () => {
    let signal: AbortSignal | undefined;
    let nextAction = false;
    let complete: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      complete = resolve;
    });
    await expect(
      withDeadline(25, async (deadline) => {
        signal = deadline.signal;
        await deadline.wait(() => pending);
        nextAction = true;
      }),
    ).rejects.toThrow("fixture phase deadline exceeded");
    expect(signal?.aborted).toBe(true);
    complete?.();
    await Promise.resolve();
    expect(nextAction).toBe(false);
  });

  it("caps visible waits and prevents starting work after the deadline", async () => {
    let start: (() => Promise<void>) | undefined;
    let called = false;
    await expect(
      withDeadline(25, async (deadline) => {
        expect(deadline.remaining(15)).toBeLessThanOrEqual(15);
        start = () =>
          deadline.wait(async () => {
            called = true;
          });
        return new Promise<never>(() => {});
      }),
    ).rejects.toThrow("fixture phase deadline exceeded");
    await expect(start?.()).rejects.toThrow("fixture phase deadline exceeded");
    expect(called).toBe(false);
  });

  it("preserves an earlier operation error and cancels its deadline timer", async () => {
    const original = new Error("signed delivery failed");
    let signal: AbortSignal | undefined;
    await expect(
      withDeadline(25, async (deadline) => {
        signal = deadline.signal;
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
