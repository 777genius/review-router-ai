import { describe, expect, it, vi } from "vitest";
import { GitLabManagedReviewBranchGateway } from "./gitlab-managed-review-branch-gateway";
import { renderGitLabProtectedReviewCiConfig } from "../../domain/gitlab-protected-review-config";
import { gitLabDotCom, gitLabInstance } from "@reviewrouter/shared/scm";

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
  it("reports a refusal only while the branch head is unchanged", async () => {
    const commitSha = "b".repeat(40);
    const update = (after: string, status: number) => {
      let posted = false;
      return new GitLabManagedReviewBranchGateway(
        "oauth",
        async () => {},
        gitLabDotCom(async (url, init) => {
          if (init?.method === "POST") {
            posted = true;
            return new Response("{}", { status });
          }
          return Response.json(
            String(url).includes("/branches/")
              ? { commit: { id: posted ? after : commitSha } }
              : { last_commit_id: commitSha },
          );
        }),
      ).updateRuntimeImage({
        projectId: "42",
        branch: `reviewrouter/managed-${"a".repeat(32)}`,
        commitSha,
        runtimeImage: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"c".repeat(64)}`,
      });
    };
    const unknown = "gitlab_managed_branch_outcome_unknown";
    await expect(update(commitSha, 403)).rejects.toThrow(
      GitLabManagedReviewBranchGateway.rejected,
    );
    await expect(update("e".repeat(40), 400)).rejects.toThrow(unknown);
    await expect(update(commitSha, 408)).rejects.toThrow(unknown);
    await expect(update(commitSha, 502)).rejects.toThrow(unknown);
  });
  it("never commits an image update over an unknown branch head", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      Response.json(
        String(url).includes("/branches/")
          ? { commit: { id: "e".repeat(40) } }
          : { id: "e".repeat(40), parent_ids: ["f".repeat(40)] },
      ),
    );
    await expect(
      new GitLabManagedReviewBranchGateway(
        "oauth",
        async () => {},
        gitLabDotCom(fetchImpl),
      ).updateRuntimeImage({
        projectId: "42",
        branch: `reviewrouter/managed-${"a".repeat(32)}`,
        commitSha: "b".repeat(40),
        runtimeImage: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"c".repeat(64)}`,
      }),
    ).rejects.toThrow("gitlab_managed_branch_outcome_unknown");
    expect(
      fetchImpl.mock.calls.every(([, init]) => init?.method === "GET"),
    ).toBe(true);
  });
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
      gitLabDotCom(fetchImpl),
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
      gitLabDotCom(fetchImpl),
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
      gitLabDotCom(fetchImpl),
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
      gitLabDotCom(fetchImpl),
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
  it("reconciles only a single generated CI change from the recorded base", async () => {
    const entry = (name: string, id: string) => ({
      name,
      path: name,
      id,
      type: "blob",
      mode: "100644",
    });
    let changedOtherFile = false;
    let laterPageChanged = false;
    let parent = baseSha;
    let raw = renderGitLabProtectedReviewCiConfig({
      runtimeImage: input.runtimeImage,
    });
    const fetchImpl = vi.fn<typeof fetch>(async (url) => {
      const value = new URL(String(url));
      if (value.pathname.includes("/branches/"))
        return Response.json({ commit: { id: commitSha } });
      if (value.pathname.includes("/commits/"))
        return Response.json({ id: commitSha, parent_ids: [parent] });
      if (value.pathname.endsWith("/raw")) return new Response(raw);
      if (value.pathname.endsWith("/tree")) {
        const after = value.searchParams.get("ref") === commitSha;
        if (value.searchParams.get("page") === "2" && laterPageChanged)
          return Response.json([
            entry("other", (after ? "4" : "5").repeat(40)),
          ]);
        if (value.searchParams.get("page") !== "1") return Response.json([]);
        return Response.json([
          entry(
            "README.md",
            after && changedOtherFile ? "f".repeat(40) : "1".repeat(40),
          ),
          entry(".gitlab-ci.yml", after ? "2".repeat(40) : "3".repeat(40)),
        ]);
      }
      throw new Error("unexpected request");
    });
    const gateway = new GitLabManagedReviewBranchGateway(
      "fixture",
      async () => {},
      gitLabDotCom(fetchImpl),
    );
    await expect(gateway.reconcileCreate(input)).resolves.toEqual({
      commitSha,
    });
    changedOtherFile = true;
    await expect(gateway.reconcileCreate(input)).rejects.toThrow(
      "gitlab_managed_branch_outcome_unknown",
    );
    changedOtherFile = false;
    laterPageChanged = true;
    await expect(gateway.reconcileCreate(input)).rejects.toThrow(
      "gitlab_managed_branch_outcome_unknown",
    );
    laterPageChanged = false;
    parent = "e".repeat(40);
    await expect(gateway.reconcileCreate(input)).rejects.toThrow(
      "gitlab_managed_branch_outcome_unknown",
    );
    parent = baseSha;
    raw += "# changed\n";
    await expect(gateway.reconcileCreate(input)).rejects.toThrow(
      "gitlab_managed_branch_outcome_unknown",
    );
    // A substituted runner tag cannot confirm itself.
    raw = renderGitLabProtectedReviewCiConfig({
      runtimeImage: input.runtimeImage,
      runnerTag: "attacker",
    });
    const selfManaged = new GitLabManagedReviewBranchGateway(
      "fixture",
      async () => {},
      gitLabInstance("https://gitlab.example.com", fetchImpl),
    );
    await expect(
      selfManaged.reconcileCreate({ ...input, runnerTag: "attacker" }),
    ).resolves.toEqual({ commitSha });
    for (const runnerTag of [undefined, "reviewrouter"])
      await expect(
        selfManaged.reconcileCreate({ ...input, runnerTag }),
      ).rejects.toThrow("gitlab_managed_branch_outcome_unknown");
    // GitLab.com never takes a tag.
    await expect(
      gateway.reconcileCreate({ ...input, runnerTag: "attacker" }),
    ).rejects.toThrow("gitlab_runner_tag_invalid");
  });
});
