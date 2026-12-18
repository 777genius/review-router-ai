import { describe, expect, it, vi } from "vitest";
import { ReviewRequestedDispatchLookupStatus } from "@reviewrouter/features-review-executions";
import { reconcileGitLabProtectedReview } from "./gitlab-protected-review-reconciliation";

const input = { requestId: "request", projectId: "42" };
function fixture() {
  return {
    receipts: { readPipeline: vi.fn().mockResolvedValue("100") },
    pipelines: { findReviewJob: vi.fn().mockResolvedValue("200") },
    assertCurrent: vi.fn().mockResolvedValue(undefined),
  };
}
describe("protected GitLab pipeline reconciliation", () => {
  it("binds the known pipeline to its unique provider job", async () => {
    const f = fixture();
    await expect(reconcileGitLabProtectedReview(input, f)).resolves.toEqual({
      status: ReviewRequestedDispatchLookupStatus.Found,
      sourceRunId: "100",
      sourceRunAttempt: "200",
    });
    expect(f.pipelines.findReviewJob).toHaveBeenCalledWith({
      projectId: "42",
      pipelineId: "100",
    });
    expect(f.receipts.readPipeline).toHaveBeenCalledTimes(2);
  });
  it("never treats a missing pipeline receipt or not-yet-created job as no effect", async () => {
    const missing = fixture();
    missing.receipts.readPipeline.mockResolvedValue(null);
    await expect(
      reconcileGitLabProtectedReview(input, missing),
    ).resolves.toEqual({
      status: ReviewRequestedDispatchLookupStatus.Inconclusive,
    });
    expect(missing.pipelines.findReviewJob).not.toHaveBeenCalled();
    const waiting = fixture();
    waiting.pipelines.findReviewJob.mockResolvedValue(null);
    await expect(
      reconcileGitLabProtectedReview(input, waiting),
    ).resolves.toEqual({
      status: ReviewRequestedDispatchLookupStatus.Inconclusive,
    });
  });
  it("rejects a revoked grant and ignores a superseded receipt", async () => {
    const revoked = fixture();
    revoked.assertCurrent.mockRejectedValue(new Error("revoked"));
    await expect(
      reconcileGitLabProtectedReview(input, revoked),
    ).rejects.toThrow("revoked");
    const changed = fixture();
    changed.receipts.readPipeline
      .mockResolvedValueOnce("100")
      .mockResolvedValueOnce(null);
    await expect(
      reconcileGitLabProtectedReview(input, changed),
    ).resolves.toEqual({
      status: ReviewRequestedDispatchLookupStatus.Inconclusive,
    });
  });
});
