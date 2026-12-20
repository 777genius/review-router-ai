import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@reviewrouter/platform-db";
import { GitLabCurrentReviewRevision } from "./gitlab-current-review-revision";

const mergeBaseSha = "b".repeat(40);
const targetSha = "c".repeat(40);
const scope = {
  workspaceId: "workspace",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
  pullRequestNumber: 5,
};
const token = "synthetic-bot-token";

function bound(headSha: string, authorizationId = "auth-1") {
  return {
    candidate: {
      requestId: "request",
      accountId: "57",
      authorizationId,
      reviewRevisionHash: `hash-${headSha.slice(0, 4)}`,
    },
    dispatch: {
      workspaceId: scope.workspaceId,
      repositoryId: scope.repositoryConnectionId,
      projectId: "123",
      mergeRequestIid: "5",
      headSha,
      targetBranch: "main",
      targetSha,
      mergeBaseSha,
    },
  };
}

/** GitLab answers for the MR currently at `state.head`; `status` forces errors. */
function gitlab(state: { head: string; status?: number }) {
  return vi.fn(async (url: string | URL | Request) => {
    if (state.status !== undefined)
      return new Response("synthetic", { status: state.status });
    const path = String(url);
    if (path.includes("/repository/branches/"))
      return Response.json({ name: "main", commit: { id: targetSha } });
    if (path.includes("/versions?"))
      return Response.json([
        {
          id: 71,
          state: "collected",
          head_commit_sha: state.head,
          base_commit_sha: mergeBaseSha,
        },
      ]);
    return Response.json({
      project_id: 123,
      iid: 5,
      source_project_id: 123,
      target_project_id: 123,
      target_branch: "main",
      state: "opened",
      sha: state.head,
      changes_count: "1",
    });
  });
}

function subject(state: { head: string; status?: number }) {
  let now = 1_000;
  const fetchImpl = gitlab(state);
  const revision = new GitLabCurrentReviewRevision(
    {} as PrismaClient,
    {},
    fetchImpl as typeof fetch,
    () => now,
  );
  let current: ReturnType<typeof bound> | null = bound(state.head);
  vi.spyOn(
    revision as unknown as { readBound: () => Promise<unknown> },
    "readBound",
  ).mockImplementation(async () => current);
  vi.spyOn(
    (revision as unknown as { credentials: { read: () => Promise<string> } })
      .credentials,
    "read",
  ).mockImplementation(async () => token);
  return {
    revision,
    fetchImpl,
    bind(value: ReturnType<typeof bound> | null) {
      current = value;
    },
    advance(milliseconds: number) {
      now += milliseconds;
    },
  };
}

afterEach(() => vi.restoreAllMocks());

describe("GitLabCurrentReviewRevision", () => {
  it("shares one GitLab proof between concurrent checks and reuses it only within the TTL", async () => {
    const f = subject({ head: "a".repeat(40) });
    const results = await Promise.all([
      f.revision.resolve(scope),
      f.revision.resolve(scope),
      f.revision.resolve(scope),
    ]);
    expect(results.every((result) => result.status === "found")).toBe(true);
    expect(f.fetchImpl).toHaveBeenCalledTimes(6);
    f.advance(9_999);
    await expect(f.revision.resolve(scope)).resolves.toMatchObject({
      status: "found",
    });
    expect(f.fetchImpl).toHaveBeenCalledTimes(6);
    f.advance(1);
    await expect(f.revision.resolve(scope)).resolves.toMatchObject({
      status: "found",
    });
    expect(f.fetchImpl).toHaveBeenCalledTimes(12);
  });

  it("re-reads GitLab after a new head SHA or authorization and never caches the stale result", async () => {
    const state = { head: "a".repeat(40) };
    const f = subject(state);
    await f.revision.resolve(scope);
    expect(f.fetchImpl).toHaveBeenCalledTimes(6);
    // A new push bound locally, while GitLab still reports the old head.
    f.bind(bound("d".repeat(40)));
    await expect(f.revision.resolve(scope)).resolves.toEqual({
      status: "unavailable",
    });
    expect(f.fetchImpl).toHaveBeenCalledTimes(9);
    await expect(f.revision.resolve(scope)).resolves.toEqual({
      status: "unavailable",
    });
    expect(f.fetchImpl).toHaveBeenCalledTimes(12);
    state.head = "d".repeat(40);
    await expect(f.revision.resolve(scope)).resolves.toMatchObject({
      status: "found",
      revision: { headSha: "d".repeat(40) },
    });
    // A replacement authorization never inherits the earlier proof.
    f.bind(bound("d".repeat(40), "auth-2"));
    await f.revision.resolve(scope);
    expect(f.fetchImpl).toHaveBeenCalledTimes(24);
  });

  it("denies a binding that is no longer current without asking GitLab, even when proven", async () => {
    const f = subject({ head: "a".repeat(40) });
    await f.revision.resolve(scope);
    f.bind(null);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(f.revision.resolve(scope)).resolves.toEqual({
      status: "unavailable",
    });
    expect(f.fetchImpl).toHaveBeenCalledTimes(6);
    expect(JSON.parse(String(warn.mock.calls[0]?.[0]))).toMatchObject({
      reason: "binding_not_current",
      transient: false,
    });
  });

  it.each([
    { status: 503, transient: true },
    { status: 500, transient: true },
    { status: 404, transient: false },
    { status: 401, transient: false },
  ])(
    "marks GitLab $status transient=$transient, logs it safely and caches nothing",
    async ({ status, transient }) => {
      const state: { head: string; status?: number } = {
        head: "a".repeat(40),
        status,
      };
      const f = subject(state);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const result = await f.revision.resolve(scope);
      expect(result).toEqual(
        transient
          ? { status: "unavailable", transient: true }
          : { status: "unavailable" },
      );
      const line = String(warn.mock.calls[0]?.[0]);
      expect(JSON.parse(line)).toEqual({
        event: "gitlab_current_revision_unavailable",
        stage: "gitlab",
        reason: "http",
        transient,
        httpStatus: status,
        repositoryConnectionId: scope.repositoryConnectionId,
        pullRequestNumber: scope.pullRequestNumber,
      });
      expect(line).not.toContain(token);
      expect(line).not.toContain('synthetic"');
      delete state.status;
      const calls = f.fetchImpl.mock.calls.length;
      await expect(f.revision.resolve(scope)).resolves.toMatchObject({
        status: "found",
      });
      expect(f.fetchImpl.mock.calls.length).toBe(calls + 6);
    },
  );

  it("classifies a network failure as transient", async () => {
    const f = subject({ head: "a".repeat(40) });
    f.fetchImpl.mockRejectedValue(new TypeError("fetch failed"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(f.revision.resolve(scope)).resolves.toEqual({
      status: "unavailable",
      transient: true,
    });
  });
});
