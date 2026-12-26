import { describe, expect, it, vi } from "vitest";
import { ensureGitLabManagedReviewBranch } from "./gitlab-managed-review-branch";

const branch = `reviewrouter/managed-${"a".repeat(32)}`;
const commitSha = "c".repeat(40);
const input = {
  projectId: "42",
  fullName: "team/project",
  workspaceId: "workspace",
  userId: "user",
  authorizationId: "auth",
  authorizationRevision: 1,
  accountId: "57",
  tokenId: "88",
  installationId: "installation",
  attemptId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  runtimeImage: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"d".repeat(64)}`,
  baseSha: "b".repeat(40),
  baseHasRootCi: true,
};
const pending = {
  name: branch,
  baseSha: input.baseSha,
  commitSha: null,
  runtimeImage: input.runtimeImage,
  baseHasRootCi: true,
  state: "create_pending" as const,
};
function fixture() {
  const journal = {
    readManagedBranch: vi.fn().mockResolvedValue(null),
    claimManagedBranch: vi.fn().mockResolvedValue(pending),
    advanceManagedBranch: vi.fn().mockResolvedValue(undefined),
  };
  const branchGateway = {
    create: vi.fn().mockResolvedValue({ commitSha }),
    reconcileCreate: vi.fn().mockRejectedValue(new Error("not established")),
    protect: vi.fn().mockResolvedValue(undefined),
  };
  const installation = {
    prepareProtectedReviewSetup: vi.fn().mockResolvedValue({
      changed: false,
      protectedBranch: branch,
      configSha: commitSha,
    }),
  };
  const assertCurrent = vi.fn().mockResolvedValue(undefined);
  return { journal, branch: branchGateway, installation, assertCurrent };
}

describe("managed GitLab review branch provisioning", () => {
  it("journals before provider effects and marks ready only after exact attestation", async () => {
    const f = fixture();
    await ensureGitLabManagedReviewBranch(input, f as never);
    expect(
      f.journal.claimManagedBranch.mock.invocationCallOrder[0],
    ).toBeLessThan(f.branch.create.mock.invocationCallOrder[0]!);
    expect(f.journal.advanceManagedBranch.mock.calls[0]?.[0]).toMatchObject({
      branch,
      commitSha,
      from: "create_pending",
    });
    expect(f.installation.prepareProtectedReviewSetup).toHaveBeenCalledWith(
      expect.objectContaining({ managedBranch: { name: branch, commitSha } }),
    );
    expect(f.journal.advanceManagedBranch.mock.calls[1]?.[0]).toMatchObject({
      branch,
      commitSha,
      from: "protect_pending",
    });
    expect(
      f.installation.prepareProtectedReviewSetup.mock.invocationCallOrder[0],
    ).toBeLessThan(f.journal.advanceManagedBranch.mock.invocationCallOrder[1]!);
  });
  it("never replays an uncertain creation or protection", async () => {
    for (const state of [
      "create_pending",
      "protect_pending",
      "repair_required",
    ] as const) {
      const f = fixture();
      f.journal.readManagedBranch.mockResolvedValue({ ...pending, state });
      await expect(
        ensureGitLabManagedReviewBranch(input, f as never),
      ).rejects.toThrow("gitlab_managed_branch_repair_required");
      expect(f.branch.create).not.toHaveBeenCalled();
      expect(f.branch.protect).not.toHaveBeenCalled();
    }
  });
  it("does not mark ready after an uncertain provider effect or altered configuration", async () => {
    const f = fixture();
    f.installation.prepareProtectedReviewSetup.mockResolvedValue({
      changed: true,
      protectedBranch: branch,
      configSha: commitSha,
    });
    await expect(
      ensureGitLabManagedReviewBranch(input, f as never),
    ).rejects.toThrow("gitlab_managed_branch_repair_required");
    expect(f.journal.advanceManagedBranch).toHaveBeenCalledTimes(1);
    const failed = fixture();
    failed.branch.create.mockRejectedValue(
      new Error("unknown provider outcome"),
    );
    await expect(
      ensureGitLabManagedReviewBranch(input, failed as never),
    ).rejects.toThrow("gitlab_managed_branch_repair_required");
    expect(failed.journal.advanceManagedBranch).not.toHaveBeenCalled();
    expect(failed.branch.protect).not.toHaveBeenCalled();
  });
  it("reconciles a proven create before recording and protecting it", async () => {
    const f = fixture();
    f.journal.readManagedBranch.mockResolvedValue(pending);
    f.branch.reconcileCreate.mockResolvedValue({ commitSha });
    await ensureGitLabManagedReviewBranch(input, f as never);
    expect(f.branch.create).not.toHaveBeenCalled();
    expect(f.branch.reconcileCreate).toHaveBeenCalledOnce();
    expect(f.journal.advanceManagedBranch.mock.calls[0]?.[0]).toMatchObject({
      branch,
      commitSha,
      from: "create_pending",
    });
    expect(f.branch.protect).toHaveBeenCalledOnce();
    expect(f.journal.advanceManagedBranch.mock.calls[1]?.[0]).toMatchObject({
      branch,
      commitSha,
      from: "protect_pending",
    });
  });
  it("reconciles completed protection by attesting the exact recorded commit", async () => {
    const f = fixture();
    f.journal.readManagedBranch.mockResolvedValue({
      ...pending,
      state: "protect_pending",
      commitSha,
    });
    await ensureGitLabManagedReviewBranch(input, f as never);
    expect(f.branch.create).not.toHaveBeenCalled();
    expect(f.branch.protect).not.toHaveBeenCalled();
    expect(f.journal.advanceManagedBranch).toHaveBeenCalledWith(
      expect.objectContaining({ branch, commitSha, from: "protect_pending" }),
    );
    const unprotected = fixture();
    unprotected.journal.readManagedBranch.mockResolvedValue({
      ...pending,
      state: "protect_pending",
      commitSha,
    });
    unprotected.installation.prepareProtectedReviewSetup.mockRejectedValue(
      new Error("protection missing"),
    );
    await expect(
      ensureGitLabManagedReviewBranch(input, unprotected as never),
    ).rejects.toThrow("gitlab_managed_branch_repair_required");
    expect(unprotected.journal.advanceManagedBranch).not.toHaveBeenCalled();
    expect(unprotected.branch.protect).not.toHaveBeenCalled();
  });
  it("revalidates a ready branch and refuses an unqualified image change", async () => {
    const f = fixture();
    f.journal.readManagedBranch.mockResolvedValue({
      ...pending,
      state: "ready",
      commitSha,
    });
    await ensureGitLabManagedReviewBranch(input, f as never);
    expect(f.branch.create).not.toHaveBeenCalled();
    const runtimeImage = input.runtimeImage.replace(/d{64}/u, "e".repeat(64));
    await expect(
      ensureGitLabManagedReviewBranch(
        { ...input, runtimeImage, trustedRuntimeImages: [runtimeImage] },
        f as never,
      ),
    ).rejects.toThrow("gitlab_managed_branch_update_required");
    // A previous image with a retained binding keeps working unchanged.
    await ensureGitLabManagedReviewBranch(
      {
        ...input,
        runtimeImage,
        trustedRuntimeImages: [runtimeImage, input.runtimeImage],
      },
      f as never,
    );
    expect(f.installation.prepareProtectedReviewSetup).toHaveBeenLastCalledWith(
      expect.objectContaining({ runtimeImage: input.runtimeImage }),
    );
    expect(f.branch.create).not.toHaveBeenCalled();
  });
  it("keeps the recorded runner tag and refuses a different one", async () => {
    const f = fixture();
    f.journal.readManagedBranch.mockResolvedValue({
      ...pending,
      state: "ready",
      commitSha,
      runnerTag: "reviewrouter",
    });
    await ensureGitLabManagedReviewBranch(input, f as never);
    expect(f.installation.prepareProtectedReviewSetup).toHaveBeenCalledWith(
      expect.objectContaining({
        managedBranch: {
          name: branch,
          commitSha,
          runnerTag: "reviewrouter",
        },
      }),
    );
    await expect(
      ensureGitLabManagedReviewBranch(
        { ...input, runnerTag: "other" },
        f as never,
      ),
    ).rejects.toThrow("gitlab_runner_tag_unchangeable");
  });
});
