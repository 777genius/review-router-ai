import { describe, expect, it, vi } from "vitest";
import { prepareProtectedGitLabReviewSetup } from "./prepare-protected-gitlab-review-setup";

const input = {
  projectId: "42",
  fullName: "group/project",
  runtimeImage: "fixture",
  now: new Date("2026-12-14T12:00:00Z"),
};
const candidate = {
  protectedBranch: "main",
  configSha: "a".repeat(40),
  configRefUri: "gitlab.com/group/project//.gitlab-ci.yml@refs/heads/main",
  changed: true,
  prepared: {
    baseSha: "a".repeat(40),
    files: [
      { path: ".gitlab-ci.yml", action: "update" as const, content: "safe" },
    ],
  },
};
describe("protected GitLab setup preparation", () => {
  it("opens a reviewable change without provisioning a bot", async () => {
    const gateway = {
      prepareProtectedReviewSetup: vi.fn().mockResolvedValue(candidate),
      createSetupMergeRequest: vi
        .fn()
        .mockResolvedValue({
          iid: "5",
          webUrl: "https://gitlab.com/group/project/-/merge_requests/5",
        }),
    };
    const assertCurrent = vi.fn();
    const result = await prepareProtectedGitLabReviewSetup(input, {
      gateway,
      assertCurrent,
    });
    expect(result).toEqual({
      mode: "setup_merge_request",
      mergeRequestIid: "5",
      mergeRequestUrl: "https://gitlab.com/group/project/-/merge_requests/5",
    });
    expect(gateway.createSetupMergeRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "42",
        targetBranch: "main",
        prepared: candidate.prepared,
      }),
    );
    expect(assertCurrent).toHaveBeenCalledTimes(2);
  });
  it("returns ready without making a provider mutation after the root change is merged", async () => {
    const gateway = {
      prepareProtectedReviewSetup: vi
        .fn()
        .mockResolvedValue({ ...candidate, changed: false }),
      createSetupMergeRequest: vi.fn(),
    };
    const result = await prepareProtectedGitLabReviewSetup(input, {
      gateway,
      assertCurrent: vi.fn(),
    });
    expect(result.mode).toBe("ready");
    expect(gateway.createSetupMergeRequest).not.toHaveBeenCalled();
  });
});
