import { describe, expect, it, vi } from "vitest";
import { readGitLabReviewSetupStatus } from "./gitlab-review-setup-status";

const scope = {
  sourceBaseUrl: "https://gitlab.com",
  workspaceId: "workspace",
  projectId: "123",
  userId: "user",
  authorizationId: "grant",
  webhookConfigDigest: "fixture",
  supportedRuntimeImages: new Set(["new", "old"]),
};
const ready = {
  phase: "completed",
  selected: true,
  archived: false,
  installationActive: true,
  authorizationActive: true,
  publisherReady: true,
  webhookReady: true,
  managedBranchReady: true,
  managedBranchRuntimeImage: "old",
  sentinel: true,
  paused: false,
  mode: "v2_active",
};
describe("GitLab review setup status", () => {
  it.each([
    [ready, "active"],
    [{ ...ready, mode: null }, "pending"],
    [{ ...ready, sentinel: false }, "pending"],
    [{ ...ready, paused: true }, "paused"],
    [{ ...ready, mode: "paused" }, "paused"],
    [{ ...ready, authorizationActive: false }, "needs_attention"],
    [{ ...ready, installationActive: false }, "needs_attention"],
    [{ ...ready, publisherReady: false }, "needs_attention"],
    [{ ...ready, webhookReady: false }, "needs_attention"],
    [{ ...ready, managedBranchReady: false }, "needs_attention"],
    [{ ...ready, managedBranchRuntimeImage: "retired" }, "needs_attention"],
    [{ ...ready, managedBranchRuntimeImage: null }, "active"],
    [{ ...ready, phase: "suspended" }, "needs_attention"],
  ])(
    "returns a safe status from the scoped projection",
    async (row, expected) => {
      const $queryRaw = vi.fn().mockResolvedValue([row]);
      await expect(
        readGitLabReviewSetupStatus({ $queryRaw }, scope),
      ).resolves.toBe(expected);
      expect($queryRaw).toHaveBeenCalledOnce();
    },
  );
  it("does not claim readiness for an inaccessible or ambiguous project", async () => {
    const $queryRaw = vi.fn().mockResolvedValue([]);
    await expect(
      readGitLabReviewSetupStatus({ $queryRaw }, scope),
    ).resolves.toBe("needs_attention");
    $queryRaw.mockResolvedValue([ready, ready]);
    await expect(
      readGitLabReviewSetupStatus({ $queryRaw }, scope),
    ).resolves.toBe("needs_attention");
  });
});
