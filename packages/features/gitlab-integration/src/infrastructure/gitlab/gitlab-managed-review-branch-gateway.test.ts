import { describe, expect, it, vi } from "vitest";
import { GitLabManagedReviewBranchGateway } from "./gitlab-managed-review-branch-gateway";

const branch = `reviewrouter/managed-${"a".repeat(32)}`;
const baseSha = "b".repeat(40);
const commitSha = "c".repeat(40);
const input = {
  projectId: "42",
  branch,
  baseSha,
  baseHasRootCi: true,
  runtimeImage: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"d".repeat(64)}`,
};

describe("managed GitLab review branch effects", () => {
  it("creates only a new branch from the recorded snapshot with the rendered CI", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ id: commitSha, parent_ids: [baseSha] }),
      );
    const assertCurrent = vi.fn();
    const gateway = new GitLabManagedReviewBranchGateway(
      "fixture",
      assertCurrent,
      fetchImpl,
    );
    await expect(gateway.create(input)).resolves.toEqual({ commitSha });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(
      "https://gitlab.com/api/v4/projects/42/repository/commits",
    );
    expect(JSON.parse(String(init?.body))).toMatchObject({
      branch,
      start_sha: baseSha,
      actions: [
        {
          action: "update",
          file_path: ".gitlab-ci.yml",
          content: expect.stringContaining("reviewrouter:protected-review"),
        },
      ],
    });
    expect(assertCurrent).toHaveBeenCalledTimes(2);
  });
  it("rejects an untrusted branch or incomplete base before provider writes", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const gateway = new GitLabManagedReviewBranchGateway(
      "fixture",
      async () => {},
      fetchImpl,
    );
    await expect(gateway.create({ ...input, branch: "main" })).rejects.toThrow(
      "gitlab_managed_branch_input_invalid",
    );
    await expect(
      gateway.create({ ...input, baseSha: "invalid" }),
    ).rejects.toThrow("gitlab_managed_branch_input_invalid");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("requires the exact parent and treats failed or ambiguous effects as unknown", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ id: commitSha, parent_ids: ["e".repeat(40)] }),
      )
      .mockRejectedValueOnce(new Error("sensitive provider response"));
    const gateway = new GitLabManagedReviewBranchGateway(
      "fixture",
      async () => {},
      fetchImpl,
    );
    await expect(gateway.create(input)).rejects.toThrow(
      "gitlab_managed_branch_outcome_unknown",
    );
    await expect(gateway.protect(input)).rejects.toThrow(
      /^gitlab_managed_branch_outcome_unknown$/,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it("requests protected-branch policy without force pushes", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ name: branch }));
    const gateway = new GitLabManagedReviewBranchGateway(
      "fixture",
      async () => {},
      fetchImpl,
    );
    await gateway.protect(input);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(
      "https://gitlab.com/api/v4/projects/42/protected_branches",
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      name: branch,
      push_access_level: 40,
      merge_access_level: 40,
      allow_force_push: false,
    });
  });
});
