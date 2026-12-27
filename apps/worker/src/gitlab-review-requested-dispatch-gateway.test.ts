import { describe, expect, it, vi } from "vitest";
import {
  ReviewRequestedDispatchLookupStatus,
  ReviewRequestedDispatchRunStatus,
  ReviewRequestedIntentState,
  type ReviewRequestedIntent,
} from "@reviewrouter/features-review-executions";
import { GitLabReviewRequestedDispatchGateway } from "./gitlab-review-requested-dispatch-gateway";

const revision = {
  headSha: "a".repeat(40),
  targetSha: "b".repeat(40),
  mergeBaseSha: "c".repeat(40),
  targetBranch: "release",
};
const intent = {
  requestId: `review-request-${"d".repeat(64)}`,
  pullRequestNumber: 5,
  sourceRunId: "100",
  sourceRunAttempt: "200",
  state: ReviewRequestedIntentState.AwaitingAuthorization,
  revision: {
    headSha: revision.headSha,
    baseSha: revision.targetSha,
    mergeBaseSha: revision.mergeBaseSha,
  },
} as unknown as ReviewRequestedIntent;
function fixture() {
  const context = {
    projectId: "42",
    fullName: "group/project",
    expectedTargetBranch: "release",
    installation: { prepareProtectedReviewSetup: vi.fn() },
    revisions: {
      read: vi.fn().mockResolvedValue(revision),
      readDraft: vi.fn().mockResolvedValue({ ...revision, draft: false }),
    },
    pipelines: {
      start: vi.fn(),
      findReviewJob: vi.fn().mockResolvedValue("200"),
    },
    jobs: {
      inspect: vi.fn().mockResolvedValue({
        status: "pending",
        terminal: false,
        neverStarted: true,
      }),
      cancel: vi.fn().mockResolvedValue(undefined),
    },
    assertCurrent: vi.fn().mockResolvedValue(undefined),
  };
  const receipts = {
    capture: vi.fn(),
    recordPipeline: vi.fn(),
    readPipeline: vi.fn().mockResolvedValue("100"),
  };
  const authority = { open: vi.fn().mockResolvedValue(context) };
  return {
    context,
    receipts,
    authority,
    gateway: new GitLabReviewRequestedDispatchGateway(authority, receipts, {
      current: "new",
      supported: new Set(["new", "old"]),
      selfManaged: new Set<string>(),
    }),
  };
}
describe("GitLab review dispatch adapter", () => {
  it.each([
    [undefined, "new"],
    ["old", "old"],
  ])(
    "prepares a managed branch on its recorded image %s",
    async (managedBranchRuntimeImage, runtimeImage) => {
      const f = fixture();
      const setup = {
        changed: false,
        protectedBranch: "main",
        configSha: "e".repeat(40),
        configRefUri: "ref",
      };
      f.context.installation.prepareProtectedReviewSetup.mockResolvedValue(
        setup,
      );
      f.authority.open.mockResolvedValue({
        ...f.context,
        managedBranchRuntimeImage,
      });
      await f.gateway.prepare({
        intent: {
          ...intent,
          submissionStartedAt: null,
          claim: { claimId: "claim", ownerIdHash: "owner", fencingToken: 1n },
        } as unknown as ReviewRequestedIntent,
      });
      expect(
        f.context.installation.prepareProtectedReviewSetup,
      ).toHaveBeenCalledWith(expect.objectContaining({ runtimeImage }));
      expect(f.receipts.capture).toHaveBeenCalledWith(
        expect.objectContaining({ runtimeImage }),
      );
    },
  );
  it("does not dispatch on an image without a retained binding", async () => {
    const f = fixture();
    f.authority.open.mockResolvedValue({
      ...f.context,
      managedBranchRuntimeImage: "retired",
    });
    await expect(f.gateway.prepare({ intent })).rejects.toThrow(
      "gitlab_managed_branch_update_required",
    );
    expect(f.receipts.capture).not.toHaveBeenCalled();
    expect(f.context.revisions.read).not.toHaveBeenCalled();
    expect(
      f.context.installation.prepareProtectedReviewSetup,
    ).not.toHaveBeenCalled();
    expect(f.context.pipelines.start).not.toHaveBeenCalled();
  });
  it.each([
    ["failed", true, true],
    ["success", true, false],
    ["canceled", true, false],
    ["running", false, false],
  ] as const)(
    "inspects the exact terminal attempt with status %s",
    async (status, terminal, expected) => {
      const f = fixture();
      f.context.jobs.inspect.mockResolvedValue({
        status,
        terminal,
        neverStarted: false,
      });
      await expect(f.gateway.isFailedTerminalAttempt({ intent })).resolves.toBe(
        expected,
      );
      expect(f.context.jobs.inspect).toHaveBeenCalledWith({
        projectId: "42",
        pipelineId: "100",
        jobId: "200",
        signal: undefined,
      });
      f.context.assertCurrent.mockRejectedValue(new Error("grant revoked"));
      await expect(
        f.gateway.isFailedTerminalAttempt({ intent }),
      ).rejects.toThrow("grant revoked");
    },
  );
  it("checks draft status and current head under scoped authority", async () => {
    const f = fixture();
    await expect(f.gateway.canDispatchNonDraft({ intent })).resolves.toBe(true);
    expect(f.context.revisions.readDraft).toHaveBeenCalledWith({
      projectId: "42",
      mergeRequestIid: "5",
    });
    expect(f.context.assertCurrent).toHaveBeenCalledTimes(2);
    f.context.revisions.readDraft.mockResolvedValueOnce({
      ...revision,
      draft: true,
    });
    await expect(f.gateway.canDispatchNonDraft({ intent })).resolves.toBe(
      false,
    );
    f.context.revisions.readDraft.mockResolvedValueOnce({
      ...revision,
      headSha: "e".repeat(40),
      draft: false,
    });
    await expect(f.gateway.canDispatchNonDraft({ intent })).resolves.toBe(
      false,
    );
  });
  it("retries unavailable draft state and respects revoked authority", async () => {
    const f = fixture();
    f.context.revisions.readDraft.mockRejectedValueOnce(
      new Error("gitlab_review_revision_unavailable"),
    );
    await expect(f.gateway.canDispatchNonDraft({ intent })).rejects.toThrow(
      "gitlab_review_revision_unavailable",
    );
    f.context.revisions.readDraft.mockRejectedValueOnce(
      new Error("gitlab_review_revision_stale"),
    );
    f.context.assertCurrent
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("grant revoked"));
    await expect(f.gateway.canDispatchNonDraft({ intent })).rejects.toThrow(
      "grant revoked",
    );
  });
  it("reconciles a returned pipeline to its exact job", async () => {
    const f = fixture();
    await expect(f.gateway.findByRequestIdentity({ intent })).resolves.toEqual({
      status: ReviewRequestedDispatchLookupStatus.Found,
      sourceRunId: "100",
      sourceRunAttempt: "200",
    });
  });
  it("extends the runner wait only when the exact job is queued and the revision is current", async () => {
    const f = fixture();
    await expect(f.gateway.inspectRunnerWait({ intent })).resolves.toEqual({
      waitingForRunner: true,
      neverStarted: true,
      revisionCurrent: true,
    });
    f.context.revisions.read.mockResolvedValue({
      ...revision,
      targetBranch: "other",
    });
    await expect(
      f.gateway.inspectRunnerWait({ intent }),
    ).resolves.toMatchObject({ revisionCurrent: false });
    f.context.jobs.inspect.mockResolvedValue({
      status: "pending",
      terminal: false,
      neverStarted: false,
    });
    await expect(
      f.gateway.inspectRunnerWait({ intent }),
    ).resolves.toMatchObject({ waitingForRunner: false, neverStarted: false });
  });
  it("classifies a failed current job separately from a changed MR or cancellation", async () => {
    const f = fixture();
    f.context.jobs.inspect.mockResolvedValue({
      status: "failed",
      terminal: true,
      neverStarted: false,
    });
    await expect(f.gateway.inspectKnownRun({ intent })).resolves.toEqual({
      status: ReviewRequestedDispatchRunStatus.TerminalCurrentRevision,
    });
    f.context.revisions.read.mockResolvedValue({
      ...revision,
      headSha: "e".repeat(40),
    });
    await expect(f.gateway.inspectKnownRun({ intent })).resolves.toEqual({
      status: ReviewRequestedDispatchRunStatus.TerminalStaleRevision,
    });
    f.context.jobs.inspect.mockResolvedValue({
      status: "canceled",
      terminal: true,
      neverStarted: false,
    });
    await expect(f.gateway.inspectKnownRun({ intent })).resolves.toEqual({
      status: ReviewRequestedDispatchRunStatus.TerminalNotRetryable,
    });
  });
  it("requires an admitted target branch before declaring a revision current", async () => {
    const f = fixture();
    f.context.expectedTargetBranch = "";
    await expect(f.gateway.inspectRunnerWait({ intent })).rejects.toThrow(
      "gitlab_review_target_receipt_missing",
    );
  });
  it("treats a closed MR as stale but never guesses on provider failure", async () => {
    const f = fixture();
    f.context.jobs.inspect.mockResolvedValue({
      status: "failed",
      terminal: true,
      neverStarted: false,
    });
    f.context.revisions.read.mockRejectedValueOnce(
      new Error("gitlab_review_revision_stale"),
    );
    await expect(f.gateway.inspectKnownRun({ intent })).resolves.toEqual({
      status: ReviewRequestedDispatchRunStatus.TerminalStaleRevision,
    });
    f.context.revisions.read.mockRejectedValueOnce(
      new Error("gitlab_review_revision_unavailable"),
    );
    await expect(f.gateway.inspectKnownRun({ intent })).rejects.toThrow(
      "gitlab_review_revision_unavailable",
    );
  });
  it("cancels only the recorded job and supplies a fresh authority check", async () => {
    const f = fixture();
    await f.gateway.cancelKnownRun({ intent });
    expect(f.context.jobs.cancel).toHaveBeenCalledWith({
      projectId: "42",
      pipelineId: "100",
      jobId: "200",
      signal: undefined,
      assertCurrent: f.context.assertCurrent,
    });
  });
  it("does not operate after cancellation or missing job identity", async () => {
    const f = fixture();
    const controller = new AbortController();
    controller.abort();
    await expect(
      f.gateway.cancelKnownRun({ intent, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(f.authority.open).not.toHaveBeenCalled();
    await expect(
      f.gateway.cancelKnownRun({
        intent: { ...intent, sourceRunAttempt: null },
      }),
    ).rejects.toThrow("gitlab_review_job_identity_missing");
    expect(f.context.jobs.cancel).not.toHaveBeenCalled();
  });
});
