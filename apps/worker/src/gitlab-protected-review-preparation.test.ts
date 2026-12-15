import { describe, expect, it, vi } from "vitest";
import {
  ReviewRequestedDispatchSubmissionStatus,
  type ReviewRequestedIntent,
} from "@reviewrouter/features-review-executions";
import { prepareGitLabProtectedReview } from "./gitlab-protected-review-preparation";

const revision = {
  headSha: "a".repeat(40),
  targetSha: "b".repeat(40),
  mergeBaseSha: "c".repeat(40),
  targetBranch: "release",
};
const setup = {
  changed: false,
  protectedBranch: "main",
  configSha: "d".repeat(40),
  configRefUri: "gitlab.com/group/project//.gitlab-ci.yml@refs/heads/main",
  prepared: { baseSha: "d".repeat(40), files: [] },
};
const intent = {
  requestId: `review-request-${"f".repeat(64)}`,
  version: 4n,
  pullRequestNumber: 7,
  claim: { claimId: "claim", ownerIdHash: "owner", fencingToken: 3n },
  submissionStartedAt: null,
  revision: {
    headSha: revision.headSha,
    baseSha: revision.targetSha,
    mergeBaseSha: revision.mergeBaseSha,
  },
} as unknown as ReviewRequestedIntent;
const input = {
  intent,
  projectId: "42",
  fullName: "group/project",
  runtimeImage: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"e".repeat(64)}`,
};
function fixture() {
  return {
    installation: {
      prepareProtectedReviewSetup: vi.fn().mockResolvedValue(setup),
    },
    revisions: { read: vi.fn().mockResolvedValue(revision) },
    receipts: {
      capture: vi.fn().mockResolvedValue(undefined),
      recordPipeline: vi.fn().mockResolvedValue(undefined),
    },
    pipelines: {
      start: vi.fn().mockResolvedValue({
        pipelineId: "100",
        projectId: "42",
        ref: "main",
        sha: setup.configSha,
        status: "pending",
      }),
      findReviewJob: vi.fn().mockResolvedValue("200"),
    },
    assertCurrent: vi.fn().mockResolvedValue(undefined),
  };
}

describe("protected GitLab review preparation", () => {
  it("binds dispatch to the exact recorded managed branch", async () => {
    const f = fixture();
    const managedBranch = {
      name: `reviewrouter/managed-${"a".repeat(32)}`,
      commitSha: setup.configSha,
    };
    f.installation.prepareProtectedReviewSetup.mockResolvedValue({
      ...setup,
      protectedBranch: managedBranch.name,
      configRefUri: `gitlab.com/group/project//.gitlab-ci.yml@refs/heads/${managedBranch.name}`,
    });
    f.pipelines.start.mockResolvedValue({
      pipelineId: "100",
      projectId: "42",
      ref: managedBranch.name,
      sha: managedBranch.commitSha,
      status: "pending",
    });
    const prepared = await prepareGitLabProtectedReview(
      { ...input, managedBranch },
      f,
    );
    await prepared.submit();
    expect(f.installation.prepareProtectedReviewSetup).toHaveBeenCalledWith(
      expect.objectContaining({ managedBranch }),
    );
    expect(f.pipelines.start).toHaveBeenCalledWith(
      expect.objectContaining({ protectedBranch: managedBranch.name }),
    );
    expect(f.receipts.capture).toHaveBeenCalledWith(
      expect.objectContaining({
        protectedBranch: managedBranch.name,
        configSha: managedBranch.commitSha,
      }),
    );
  });
  it("captures the fenced revision and submits only once after rechecking", async () => {
    const f = fixture();
    const prepared = await prepareGitLabProtectedReview(input, f);
    expect(f.pipelines.start).not.toHaveBeenCalled();
    expect(f.receipts.capture).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: intent.requestId,
        expectedVersion: 4n,
        claimId: "claim",
        fencingToken: 3n,
        ...revision,
        configSha: setup.configSha,
        runtimeImage: input.runtimeImage,
      }),
    );
    await expect(prepared.submit()).resolves.toMatchObject({
      status: ReviewRequestedDispatchSubmissionStatus.Accepted,
      sourceRunId: "100",
      sourceRunAttempt: "200",
    });
    expect(f.receipts.recordPipeline).toHaveBeenCalledWith({
      requestId: intent.requestId,
      claimId: "claim",
      ownerIdHash: "owner",
      fencingToken: 3n,
      pipelineId: "100",
    });
    expect(f.pipelines.start).toHaveBeenCalledWith(
      expect.objectContaining({
        ...revision,
        protectedBranch: "main",
        requestId: intent.requestId,
      }),
    );
    expect(f.revisions.read).toHaveBeenCalledTimes(2);
    expect(f.installation.prepareProtectedReviewSetup).toHaveBeenCalledTimes(2);
    await expect(prepared.submit()).rejects.toThrow(
      "gitlab_review_dispatch_already_attempted",
    );
    expect(f.pipelines.start).toHaveBeenCalledOnce();
  });

  it("refuses a different MR revision before capturing", async () => {
    const f = fixture();
    f.revisions.read.mockResolvedValue({
      ...revision,
      targetSha: "e".repeat(40),
    });
    await expect(prepareGitLabProtectedReview(input, f)).rejects.toThrow(
      "review_requested_dispatch_revision_changed",
    );
    expect(f.receipts.capture).not.toHaveBeenCalled();
  });

  it("marks a closed merge request stale without dispatching", async () => {
    const f = fixture();
    f.revisions.read.mockRejectedValueOnce(
      new Error("gitlab_review_revision_stale"),
    );
    await expect(prepareGitLabProtectedReview(input, f)).rejects.toThrow(
      "review_requested_dispatch_revision_changed",
    );
    expect(f.receipts.capture).not.toHaveBeenCalled();
    expect(f.pipelines.start).not.toHaveBeenCalled();
  });

  it("refuses unmerged setup and changed configuration before POST", async () => {
    const f = fixture();
    f.installation.prepareProtectedReviewSetup.mockResolvedValueOnce({
      ...setup,
      changed: true,
    });
    await expect(prepareGitLabProtectedReview(input, f)).rejects.toThrow(
      "gitlab_review_setup_not_merged",
    );
    const ready = fixture();
    ready.installation.prepareProtectedReviewSetup
      .mockResolvedValueOnce(setup)
      .mockResolvedValueOnce({ ...setup, configSha: "e".repeat(40) });
    const prepared = await prepareGitLabProtectedReview(input, ready);
    await expect(prepared.submit()).rejects.toThrow(
      "gitlab_review_dispatch_changed",
    );
    expect(ready.pipelines.start).not.toHaveBeenCalled();
  });

  it("never retries an uncertain provider response", async () => {
    const f = fixture();
    f.pipelines.start.mockRejectedValueOnce(
      new Error("gitlab_review_pipeline_outcome_unknown"),
    );
    const prepared = await prepareGitLabProtectedReview(input, f);
    await expect(prepared.submit()).rejects.toThrow(
      "gitlab_review_pipeline_outcome_unknown",
    );
    await expect(prepared.submit()).rejects.toThrow(
      "gitlab_review_dispatch_already_attempted",
    );
    expect(f.pipelines.start).toHaveBeenCalledOnce();
  });

  it("does not resubmit when persisting the returned pipeline fails", async () => {
    const f = fixture();
    f.receipts.recordPipeline.mockRejectedValueOnce(
      new Error("database_unavailable"),
    );
    const prepared = await prepareGitLabProtectedReview(input, f);
    await expect(prepared.submit()).rejects.toThrow("database_unavailable");
    await expect(prepared.submit()).rejects.toThrow(
      "gitlab_review_dispatch_already_attempted",
    );
    expect(f.pipelines.start).toHaveBeenCalledOnce();
  });

  it("persists the pipeline before waiting for an asynchronously created job", async () => {
    const f = fixture();
    f.pipelines.findReviewJob.mockResolvedValueOnce(null);
    const prepared = await prepareGitLabProtectedReview(input, f);
    await expect(prepared.submit()).rejects.toThrow(
      "gitlab_review_dispatch_pending",
    );
    expect(f.receipts.recordPipeline).toHaveBeenCalledOnce();
    await expect(prepared.submit()).rejects.toThrow(
      "gitlab_review_dispatch_already_attempted",
    );
    expect(f.pipelines.start).toHaveBeenCalledOnce();
  });

  it("does not POST after cancellation or a revoked lease", async () => {
    const f = fixture();
    const prepared = await prepareGitLabProtectedReview(input, f);
    const controller = new AbortController();
    controller.abort();
    await expect(prepared.submit(controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(f.pipelines.start).not.toHaveBeenCalled();
    const revoked = fixture();
    const second = await prepareGitLabProtectedReview(input, revoked);
    revoked.assertCurrent.mockRejectedValue(new Error("revoked"));
    await expect(second.submit()).rejects.toThrow("revoked");
    expect(revoked.pipelines.start).not.toHaveBeenCalled();
  });
});
