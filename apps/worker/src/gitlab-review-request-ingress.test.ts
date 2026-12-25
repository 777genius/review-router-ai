import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  ReviewRequestedRegisterStatus,
  ReviewRequestedTriggerKind,
} from "@reviewrouter/features-review-executions";
import { GitLabReviewRequestIngress } from "./gitlab-review-request-ingress";

const head = "a".repeat(40),
  base = "b".repeat(40),
  mergeBase = "c".repeat(40);
const hint = {
  command: "request",
  projectId: "42",
  mergeRequestIid: 7,
  trigger: "synchronize",
  expectedHeadSha: head,
  draftAtIngress: false,
} as const;
const current = {
  state: "opened",
  draft: false,
  authorIsBot: false,
  headSha: head,
  targetBranch: "main",
  title: "Fix bug",
} as const;
const occurredAt = new Date("2026-01-01T00:00:00Z");
function fixture() {
  const context = {
    projectId: "42",
    sourceBaseUrl: "https://gitlab.com",
    workspaceId: "workspace",
    repositoryConnectionId: "repo",
    scmRepositoryIdentityId: "identity",
    fullName: "group/nested/repo",
    assertCurrent: vi.fn().mockResolvedValue(undefined),
    canRequest: vi.fn().mockResolvedValue(true),
    readMergeRequest: vi.fn().mockResolvedValue(current),
    readRevision: vi.fn().mockResolvedValue({
      targetBranch: "main",
      headSha: head,
      targetSha: base,
      mergeBaseSha: mergeBase,
    }),
  };
  const register = vi
    .fn()
    .mockResolvedValue({ status: ReviewRequestedRegisterStatus.Registered });
  const cancelPreAdmission = vi.fn().mockResolvedValue({ cancelled: 1 });
  const reviewDrafts = vi.fn().mockResolvedValue(false);
  const ingress = new GitLabReviewRequestIngress({
    authority: { open: vi.fn().mockResolvedValue(context) },
    intents: { register, cancelPreAdmission },
    reviewDrafts,
    digestUtf8: async (value) =>
      createHash("sha256").update(value).digest("hex"),
    now: () => occurredAt,
    readyQuietPeriodMs: 15_000,
    draftQuietPeriodMs: 45_000,
    retentionMs: 86_400_000,
  });
  const run = (value = hint) =>
    ingress.execute({
      hint: value,
      deliveryIdentityHash: "d".repeat(64),
      occurredAt,
      aggregateId: "gitlab-project:42",
      expectedScope: {
        workspaceId: "workspace",
        repositoryConnectionId: "repo",
        scmRepositoryIdentityId: "identity",
      },
    });
  return { context, register, cancelPreAdmission, reviewDrafts, ingress, run };
}

describe("GitLab review request ingress", () => {
  it("registers the current revision under the selected scoped project", async () => {
    const f = fixture();
    await f.run();
    expect(f.register).toHaveBeenCalledOnce();
    expect(f.register.mock.calls[0]![0].candidate).toMatchObject({
      workspaceId: "workspace",
      repositoryConnectionId: "repo",
      scmRepositoryIdentityId: "identity",
      pullRequestNumber: 7,
      requestId: `review-request-${"d".repeat(64)}`,
      revision: { baseSha: base, mergeBaseSha: mergeBase, headSha: head },
      triggerKind: ReviewRequestedTriggerKind.PullRequestSynchronized,
      historyMetadata: {
        repositoryFullName: "group/nested/repo",
        pullRequestTitle: "Fix bug",
      },
      notBefore: new Date(occurredAt.getTime() + 15_000),
    });
    expect(f.context.assertCurrent).toHaveBeenCalledTimes(4);
  });
  it("does not resurrect an old head or cancel a reopened MR", async () => {
    const f = fixture();
    await f.run({ ...hint, expectedHeadSha: "e".repeat(40) });
    await f.ingress.execute({
      hint: {
        command: "cancel",
        trigger: "closed",
        projectId: "42",
        mergeRequestIid: 7,
      },
      deliveryIdentityHash: "d".repeat(64),
      occurredAt,
      aggregateId: "gitlab-project:42",
      expectedScope: {
        workspaceId: "workspace",
        repositoryConnectionId: "repo",
        scmRepositoryIdentityId: "identity",
      },
    });
    expect(f.register).not.toHaveBeenCalled();
    expect(f.cancelPreAdmission).not.toHaveBeenCalled();
  });
  it("cancels a currently closed or disallowed draft MR", async () => {
    const f = fixture();
    f.context.readMergeRequest.mockResolvedValueOnce({
      ...current,
      state: "closed",
    });
    await f.run();
    f.context.readMergeRequest.mockResolvedValueOnce({
      ...current,
      draft: true,
    });
    await f.run();
    expect(f.cancelPreAdmission).toHaveBeenCalledTimes(2);
    expect(f.register).not.toHaveBeenCalled();
  });
  it("honors paused scheduling without suppressing cancellation", async () => {
    const f = fixture();
    f.context.canRequest.mockResolvedValue(false);
    await f.run();
    f.context.readMergeRequest.mockResolvedValueOnce({
      ...current,
      state: "closed",
    });
    await f.run();
    expect(f.register).not.toHaveBeenCalled();
    expect(f.cancelPreAdmission).toHaveBeenCalledOnce();
  });
  it("refuses a moving revision and revoked authority", async () => {
    const f = fixture();
    f.context.readMergeRequest
      .mockResolvedValueOnce(current)
      .mockResolvedValueOnce({ ...current, targetBranch: "other" });
    await expect(f.run()).rejects.toThrow(
      "gitlab_review_ingress_revision_moved",
    );
    f.context.assertCurrent.mockRejectedValueOnce(new Error("grant revoked"));
    await expect(f.run()).rejects.toThrow("grant revoked");
    expect(f.register).not.toHaveBeenCalled();
  });
  it("rejects delivery identity conflicts", async () => {
    const f = fixture();
    f.register.mockResolvedValueOnce({
      status: ReviewRequestedRegisterStatus.IdempotencyConflict,
    });
    await expect(f.run()).rejects.toThrow(
      "gitlab_review_ingress_idempotency_conflict",
    );
  });
  it("rejects a delivery scoped to another repository", async () => {
    const f = fixture();
    await expect(
      f.ingress.execute({
        hint,
        deliveryIdentityHash: "d".repeat(64),
        occurredAt,
        aggregateId: "gitlab-project:42",
        expectedScope: {
          workspaceId: "workspace",
          repositoryConnectionId: "other",
          scmRepositoryIdentityId: "identity",
        },
      }),
    ).rejects.toThrow("gitlab_review_ingress_scope_mismatch");
    expect(f.context.readMergeRequest).not.toHaveBeenCalled();
  });
});
