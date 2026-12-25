import { gitLabDotCom } from "@reviewrouter/shared/scm";
import { describe, expect, it, vi } from "vitest";
import {
  ReviewRequestedIntentState,
  type ReviewRequestedIntent,
} from "@reviewrouter/features-review-executions";
import { GitLabReviewDispatchAuthorityAdapter } from "./gitlab-review-dispatch-authority";

const intent = {
  state: ReviewRequestedIntentState.Dispatching,
} as ReviewRequestedIntent;
const scope = {
  projectId: "42",
  fullName: "group/project",
  sourceBaseUrl: "https://gitlab.com",
  userId: "user",
  authorizationId: "auth",
  authorizationRevision: 4,
  externalUserId: "12",
  targetBranch: "release",
};
function fixture() {
  const scopes = {
    read: vi.fn().mockResolvedValue(scope),
    assertCurrent: vi.fn().mockResolvedValue(undefined),
  };
  const lease = {
    userId: "user",
    authorizationId: "auth",
    revision: 4,
    externalUserId: "12",
    accessToken: "fixture-secret",
    instance: gitLabDotCom(vi.fn<typeof fetch>()),
    assertCurrent: vi.fn().mockResolvedValue(undefined),
  };
  const leases = { acquire: vi.fn().mockResolvedValue(lease) };
  return {
    scopes,
    lease,
    leases,
    authority: new GitLabReviewDispatchAuthorityAdapter(scopes, leases),
  };
}
describe("GitLab dispatch authority composition", () => {
  it("uses only a ready managed branch and fails closed for pending receipts", async () => {
    const f = fixture();
    const managedBranchName = `reviewrouter/managed-${"a".repeat(32)}`;
    const managedBranchCommitSha = "b".repeat(40);
    f.scopes.read.mockResolvedValue({
      ...scope,
      managedBranchName,
      managedBranchCommitSha,
      managedBranchState: "ready",
    });
    await expect(f.authority.open(intent)).resolves.toMatchObject({
      managedBranch: {
        name: managedBranchName,
        commitSha: managedBranchCommitSha,
      },
    });
    f.scopes.read.mockResolvedValue({
      ...scope,
      managedBranchName,
      managedBranchCommitSha,
      managedBranchState: "protect_pending",
    });
    await expect(f.authority.open(intent)).rejects.toThrow(
      "gitlab_managed_branch_not_ready",
    );
  });
  it("binds the provider adapters to the exact durable scope and rechecks both authorities", async () => {
    const f = fixture();
    const context = await f.authority.open(intent);
    expect(context).toMatchObject({
      projectId: "42",
      fullName: "group/project",
      expectedTargetBranch: "release",
    });
    expect(f.leases.acquire).toHaveBeenCalledWith({
      intent,
      scope,
      signal: undefined,
    });
    expect(f.lease.assertCurrent).toHaveBeenCalledTimes(2);
    expect(f.scopes.assertCurrent).toHaveBeenCalledWith({
      intent,
      expected: scope,
      purpose: "active",
    });
    await context.assertCurrent();
    expect(f.lease.assertCurrent).toHaveBeenCalledTimes(4);
  });
  it.each([
    { userId: "other" },
    { authorizationId: "other" },
    { revision: 5 },
    { externalUserId: "13" },
    { accessToken: " secret " },
  ])("rejects a mismatched OAuth lease", async (change) => {
    const f = fixture();
    f.leases.acquire.mockResolvedValue({ ...f.lease, ...change });
    await expect(f.authority.open(intent)).rejects.toThrow(
      "gitlab_review_grant_scope_mismatch",
    );
  });
  it("revalidates cleanup against the exact superseded intent", async () => {
    const f = fixture();
    const stale = { ...intent, state: ReviewRequestedIntentState.Superseded };
    await f.authority.open(stale);
    expect(f.scopes.assertCurrent).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: "cleanup" }),
    );
  });
  it("accepts a rotated grant only after re-reading its new durable revision", async () => {
    const f = fixture();
    f.scopes.read
      .mockResolvedValueOnce(scope)
      .mockResolvedValueOnce({ ...scope, authorizationRevision: 5 });
    f.leases.acquire.mockResolvedValue({ ...f.lease, revision: 5 });
    await expect(f.authority.open(intent)).resolves.toMatchObject({
      projectId: "42",
    });
    expect(f.scopes.read).toHaveBeenCalledTimes(2);
    expect(f.scopes.assertCurrent).toHaveBeenCalledWith(
      expect.objectContaining({
        expected: expect.objectContaining({ authorizationRevision: 5 }),
      }),
    );
  });
  it("fails before provider use when a grant or workspace authority is revoked", async () => {
    const f = fixture();
    f.scopes.assertCurrent.mockRejectedValue(new Error("revoked"));
    await expect(f.authority.open(intent)).rejects.toThrow("revoked");
    const canceled = fixture();
    const controller = new AbortController();
    controller.abort();
    await expect(
      canceled.authority.open(intent, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(canceled.leases.acquire).not.toHaveBeenCalled();
  });
});
