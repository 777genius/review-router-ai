import { describe, expect, it, vi } from "vitest";
import { GitLabProtectedReviewRevisionGateway } from "./gitlab-protected-review-revision-gateway";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const head = "a".repeat(40);
const target = "b".repeat(40);
const base = "c".repeat(40);
const input = { projectId: "42", mergeRequestIid: "7" };
const mr = {
  project_id: 42,
  iid: 7,
  source_project_id: 42,
  target_project_id: 42,
  state: "opened",
  sha: head,
  target_branch: "release/next",
};
const version = {
  state: "collected",
  head_commit_sha: head,
  start_commit_sha: target,
  base_commit_sha: base,
};
function fixture(
  replies: unknown[] = [
    mr,
    [version],
    { name: "release/next", commit: { id: target } },
    mr,
  ],
) {
  const fetchImpl = vi.fn<typeof fetch>();
  for (const reply of replies)
    fetchImpl.mockResolvedValueOnce(Response.json(reply));
  return {
    fetchImpl,
    gateway: new GitLabProtectedReviewRevisionGateway(
      "synthetic-oauth",
      gitLabDotCom(fetchImpl),
    ),
  };
}

describe("protected GitLab review revision", () => {
  it("reads a stable MR and its actual author's bot status for event ingress", async () => {
    const current = {
      ...mr,
      draft: false,
      title: "Fix bug",
      author: { id: 8 },
    };
    const { gateway, fetchImpl } = fixture([
      current,
      { id: 8, bot: false },
      current,
    ]);
    await expect(gateway.readForIngress(input)).resolves.toEqual({
      state: "opened",
      draft: false,
      authorIsBot: false,
      headSha: head,
      targetBranch: "release/next",
      title: "Fix bug",
    });
    expect(fetchImpl.mock.calls[1]![0]).toBe(
      "https://gitlab.com/api/v4/users/8",
    );
    const merged = { ...current, state: "merged" };
    await expect(
      fixture([merged, { id: 8, bot: true }, merged]).gateway.readForIngress(
        input,
      ),
    ).resolves.toMatchObject({ state: "closed", authorIsBot: true });
  });
  it("fails closed on missing author type and moving MR state", async () => {
    const current = {
      ...mr,
      draft: false,
      title: "Fix bug",
      author: { id: 8 },
    };
    await expect(
      fixture([current, { id: 8 }]).gateway.readForIngress(input),
    ).rejects.toThrow("gitlab_review_revision_unavailable");
    await expect(
      fixture([
        current,
        { id: 8, bot: false },
        { ...current, draft: true },
      ]).gateway.readForIngress(input),
    ).rejects.toThrow("gitlab_review_revision_stale");
  });
  it.each([false, true])("reads the stable draft state %s", async (draft) => {
    const { gateway } = fixture([
      { ...mr, draft },
      { ...mr, draft },
    ]);
    await expect(gateway.readDraft(input)).resolves.toEqual({
      draft,
      headSha: head,
      targetBranch: "release/next",
    });
  });
  it("rejects a changed or missing draft status", async () => {
    const changed = fixture([
      { ...mr, draft: false },
      { ...mr, draft: true },
    ]);
    await expect(changed.gateway.readDraft(input)).rejects.toThrow(
      "gitlab_review_revision_stale",
    );
    const missing = fixture([mr]);
    await expect(missing.gateway.readDraft(input)).rejects.toThrow(
      "gitlab_review_revision_unavailable",
    );
  });
  it.skipIf(process.env.RUN_GITLAB_REVISION_INTEGRATION !== "1")(
    "resolves a real GitLab merge request using a disposable credential",
    async () => {
      const {
        RR_REVISION_TEST_TOKEN,
        CI_PROJECT_ID,
        RR_TEST_MR_IID,
        RR_TEST_TARGET_SHA,
        RR_TEST_BASE_SHA,
        RR_TEST_HEAD_SHA,
      } = process.env;
      if (
        !RR_REVISION_TEST_TOKEN ||
        !CI_PROJECT_ID ||
        !RR_TEST_MR_IID ||
        !RR_TEST_TARGET_SHA ||
        !RR_TEST_BASE_SHA ||
        !RR_TEST_HEAD_SHA
      )
        throw new Error("gitlab_review_revision_fixture_missing");
      await expect(
        new GitLabProtectedReviewRevisionGateway(
          RR_REVISION_TEST_TOKEN,
          gitLabDotCom(),
        ).read({
          projectId: CI_PROJECT_ID,
          mergeRequestIid: RR_TEST_MR_IID,
        }),
      ).resolves.toEqual({
        targetBranch: "release/next",
        headSha: RR_TEST_HEAD_SHA,
        targetSha: RR_TEST_TARGET_SHA,
        mergeBaseSha: RR_TEST_BASE_SHA,
      });
    },
  );
  it("binds a same-project MR to its current non-default target and latest diff", async () => {
    const { gateway, fetchImpl } = fixture();
    await expect(gateway.read(input)).resolves.toEqual({
      targetBranch: "release/next",
      headSha: head,
      targetSha: target,
      mergeBaseSha: base,
    });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      "https://gitlab.com/api/v4/projects/42/merge_requests/7",
      "https://gitlab.com/api/v4/projects/42/merge_requests/7/versions?per_page=1",
      "https://gitlab.com/api/v4/projects/42/repository/branches/release%2Fnext",
      "https://gitlab.com/api/v4/projects/42/merge_requests/7",
    ]);
    expect(
      fetchImpl.mock.calls.every(
        ([, init]) =>
          new Headers(init?.headers).get("authorization") ===
            "Bearer synthetic-oauth" && init?.redirect === "error",
      ),
    ).toBe(true);
  });

  it.each([
    { ...mr, source_project_id: 99 },
    { ...mr, target_project_id: 99 },
    { ...mr, target_branch: "bad\nbranch" },
    { ...mr, sha: "wrong" },
  ])("rejects an untrusted merge request", async (bad) => {
    const { gateway } = fixture([bad]);
    await expect(gateway.read(input)).rejects.toThrow(
      "gitlab_review_revision_unavailable",
    );
  });
  it.each(["closed", "merged"])(
    "recognizes an MR that is %s",
    async (state) => {
      const { gateway } = fixture([{ ...mr, state }]);
      await expect(gateway.read(input)).rejects.toThrow(
        "gitlab_review_revision_stale",
      );
    },
  );

  it.each([
    { versions: [] },
    { versions: [{ ...version, state: "overflow" }] },
    { versions: [{ ...version, head_commit_sha: "d".repeat(40) }] },
    { versions: [{ ...version, base_commit_sha: null }] },
  ])("refuses an incomplete or outdated MR diff", async ({ versions }) => {
    const { gateway } = fixture([mr, versions]);
    await expect(gateway.read(input)).rejects.toThrow(
      "gitlab_review_revision_unavailable",
    );
  });

  it("uses the current target when it advanced after the MR diff was created", async () => {
    const { gateway } = fixture([
      mr,
      [version],
      { name: "release/next", commit: { id: head } },
      mr,
    ]);
    await expect(gateway.read(input)).resolves.toEqual({
      targetBranch: "release/next",
      headSha: head,
      targetSha: head,
      mergeBaseSha: base,
    });
  });

  it("refuses an MR changed while it reads provider facts", async () => {
    const { gateway } = fixture([
      mr,
      [version],
      { name: "release/next", commit: { id: target } },
      { ...mr, target_branch: "main" },
    ]);
    await expect(gateway.read(input)).rejects.toThrow(
      "gitlab_review_revision_stale",
    );
  });

  it("does not expose provider diagnostics", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("synthetic-oauth"));
    await expect(
      new GitLabProtectedReviewRevisionGateway(
        "synthetic-oauth",
        gitLabDotCom(fetchImpl),
      ).read(input),
    ).rejects.toThrow(/^gitlab_review_revision_unavailable$/u);
  });
});
