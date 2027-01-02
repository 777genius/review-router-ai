import { describe, expect, it, vi } from "vitest";
import { readGitLabReviewEvidence } from "./gitlab-review-evidence";

const repo = {
  id: "gitlab-42",
  provider: "gitlab",
  sourceBaseUrl: "https://gitlab.example",
  fullName: "team/subgroup/project",
};
const policy = {
  status: "ready",
  source: "workspace",
  version: 7,
  workspaceVersion: 7,
  repositoryVersion: null,
  effectivePolicyDigest: "digest",
} as const;
const row = {
  repository_id: repo.id,
  merge_request_number: 9,
  confirmed_at: new Date(1000),
  success_is_current_generation: true,
  latest_execution_state: "completed",
  latest_completion_state: "publication_in_progress",
  latest_run_at: new Date(2000),
  configuration_source: policy.source,
  configuration_version: policy.version,
  workspace_configuration_version: policy.workspaceVersion,
  repository_configuration_version: null,
  effective_policy_digest: "digest",
};
const scope = {
  workspaceId: "w",
  repositories: [repo],
  configurations: new Map([[repo.id, policy]]),
};

describe("GitLab publication evidence", () => {
  it("only reads visible GitLab repositories and preserves a separate latest run", async () => {
    const $queryRaw = vi
      .fn()
      .mockResolvedValue([{ ...row, repository_id: "other" }, row]);
    const results = await readGitLabReviewEvidence({
      ...scope,
      prisma: { $queryRaw },
      repositories: [repo, { ...repo, id: "github-42", provider: "github" }],
    });
    expect($queryRaw).toHaveBeenCalledOnce();
    expect($queryRaw.mock.calls[0]?.slice(1)).toEqual(["w", [repo.id]]);
    expect([...results.keys()]).toEqual([repo.id]);
    expect(results.get(repo.id)).toEqual({
      latestSuccess: {
        url: "https://gitlab.example/team/subgroup/project/-/merge_requests/9",
        confirmedAt: row.confirmed_at,
        currentConfiguration: true,
        currentGeneration: true,
      },
      latestRun: {
        execution: "completed",
        completion: "publication_in_progress",
        updatedAt: row.latest_run_at,
      },
    });
  });
  it("retains a superseded publication as historical alongside the newer run", async () => {
    const $queryRaw = vi.fn().mockResolvedValue([
      {
        ...row,
        success_is_current_generation: false,
        latest_execution_state: "running",
        latest_completion_state: null,
      },
    ]);
    const results = await readGitLabReviewEvidence({
      ...scope,
      prisma: { $queryRaw },
    });
    expect(results.get(repo.id)).toMatchObject({
      latestSuccess: { currentGeneration: false, currentConfiguration: true },
      latestRun: { execution: "running", completion: null },
    });
  });
  it("does not infer a current generation from missing database evidence", async () => {
    const $queryRaw = vi
      .fn()
      .mockResolvedValue([{ ...row, success_is_current_generation: null }]);
    const results = await readGitLabReviewEvidence({
      ...scope,
      prisma: { $queryRaw },
    });
    expect(results.get(repo.id)?.latestSuccess?.currentGeneration).toBe(false);
  });
  it("keeps a success historical when equally timed latest executions are ambiguous", async () => {
    // The SQL projection fails closed when the maximum creation timestamp ties.
    const $queryRaw = vi.fn().mockResolvedValue([
      {
        ...row,
        success_is_current_generation: false,
        latest_execution_state: "completed",
      },
    ]);
    const results = await readGitLabReviewEvidence({
      ...scope,
      prisma: { $queryRaw },
    });
    expect(results.get(repo.id)?.latestSuccess).toMatchObject({
      currentConfiguration: true,
      currentGeneration: false,
    });
  });
  it.each(["running", "failed"])(
    "keeps the last success historical when the newest repository run for another MR is %s",
    async (execution) => {
      // The SQL projection reports no current-generation proof when the last
      // successful execution differs from the latest repository execution.
      const $queryRaw = vi.fn().mockResolvedValue([
        {
          ...row,
          merge_request_number: 9,
          success_is_current_generation: false,
          latest_execution_state: execution,
          latest_completion_state: null,
        },
      ]);
      const results = await readGitLabReviewEvidence({
        ...scope,
        prisma: { $queryRaw },
      });
      expect(results.get(repo.id)).toMatchObject({
        latestSuccess: {
          url: "https://gitlab.example/team/subgroup/project/-/merge_requests/9",
          currentGeneration: false,
        },
        latestRun: { execution },
      });
    },
  );
  it.each([
    { configuration_source: "repository" },
    { configuration_version: 4 },
    { workspace_configuration_version: 4 },
    { repository_configuration_version: 2 },
    { effective_policy_digest: "old" },
  ])("keeps historical success distinct on mismatch %s", async (diff) => {
    const $queryRaw = vi.fn().mockResolvedValue([{ ...row, ...diff }]);
    const results = await readGitLabReviewEvidence({
      ...scope,
      prisma: { $queryRaw },
    });
    expect(results.get(repo.id)?.latestSuccess?.currentConfiguration).toBe(
      false,
    );
  });
  it.each([
    { fullName: "../team" },
    { sourceBaseUrl: "https://attacker@example.org" },
    { fullName: "team/a?evil" },
    { sourceBaseUrl: "http://host" },
  ])("refuses invalid URL components %s", async (diff) => {
    const $queryRaw = vi.fn().mockResolvedValue([row]);
    const results = await readGitLabReviewEvidence({
      ...scope,
      prisma: { $queryRaw },
      repositories: [{ ...repo, ...diff }],
    });
    expect(results.get(repo.id)?.latestSuccess).toBeNull();
  });
  it("never elevates execution without a confirmed publication", async () => {
    const $queryRaw = vi
      .fn()
      .mockResolvedValue([{ ...row, confirmed_at: null }]);
    const results = await readGitLabReviewEvidence({
      ...scope,
      prisma: { $queryRaw },
    });
    expect(results.get(repo.id)?.latestSuccess).toBeNull();
  });
});
