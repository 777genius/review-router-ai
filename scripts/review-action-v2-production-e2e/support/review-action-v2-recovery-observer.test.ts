import { describe, expect, it, vi } from "vitest";
import { captureWorkerPhase } from "../../../apps/worker/src/worker-phase";
import { observeReviewActionV2RecoveryFailure } from "./review-action-v2-recovery-observer";

describe("Review v2 E2E recovery observation", () => {
  it("observes the original rejection once and rethrows the same object", async () => {
    const original = new Error("original recovery failure");
    const scanNextPage = vi.fn(async () => {
      throw original;
    });
    const observeFailure = vi.fn(() => undefined);

    await expect(
      observeReviewActionV2RecoveryFailure(scanNextPage, observeFailure),
    ).rejects.toBe(original);

    expect(scanNextPage).toHaveBeenCalledTimes(1);
    expect(observeFailure).toHaveBeenCalledExactlyOnceWith(original);
  });

  it("does not replace or suppress the original when observation throws", async () => {
    const original = new Error("original recovery failure");
    const scanNextPage = vi.fn(async () => {
      throw original;
    });
    const observeFailure = vi.fn(() => {
      throw new Error("observer failure");
    });

    await expect(
      observeReviewActionV2RecoveryFailure(scanNextPage, observeFailure),
    ).rejects.toBe(original);

    expect(scanNextPage).toHaveBeenCalledTimes(1);
    expect(observeFailure).toHaveBeenCalledExactlyOnceWith(original);
  });

  it("preserves a successful result without observing a failure", async () => {
    const result = { scanned: 1 };
    const scanNextPage = vi.fn(async () => result);
    const observeFailure = vi.fn(() => undefined);

    await expect(
      observeReviewActionV2RecoveryFailure(scanNextPage, observeFailure),
    ).resolves.toBe(result);

    expect(scanNextPage).toHaveBeenCalledTimes(1);
    expect(observeFailure).not.toHaveBeenCalled();
  });

  it("leaves the production capture result failed with its original summary", async () => {
    const original = new Error("original recovery failure");
    const expected = await captureWorkerPhase(
      "review_v2.recovery",
      async () => {
        throw original;
      },
    );
    const scanNextPage = vi.fn(async () => {
      throw original;
    });
    const observeFailure = vi.fn(() => undefined);

    const result = await captureWorkerPhase("review_v2.recovery", () =>
      observeReviewActionV2RecoveryFailure(scanNextPage, observeFailure),
    );

    expect(result).toEqual(expected);
    expect(result.status).toBe("failed");
    expect(scanNextPage).toHaveBeenCalledTimes(1);
    expect(observeFailure).toHaveBeenCalledExactlyOnceWith(original);
  });
});
