import { describe, expect, it, vi } from "vitest";
import {
  GitLabReviewDiffFacts,
  GitLabReviewDiffFactsTransportError,
} from "./gitlab-review-diff-facts";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const headSha = "a".repeat(40);
const mergeBaseSha = "b".repeat(40);
const targetSha = "c".repeat(40);
const input = {
  projectId: "123",
  mergeRequestIid: "5",
  headSha,
  targetBranch: "main",
  targetSha,
  mergeBaseSha,
};
const mr = {
  project_id: 123,
  iid: 5,
  source_project_id: 123,
  target_project_id: 123,
  target_branch: "main",
  state: "opened",
  sha: headSha,
  changes_count: "1",
};
const version = {
  id: 71,
  state: "collected",
  head_commit_sha: headSha,
  base_commit_sha: mergeBaseSha,
};
const row = {
  old_path: "source.txt",
  new_path: "source.txt",
  collapsed: false,
  too_large: false,
  diff: "@@ -1,3 +1,4 @@\n same\n---source\n+++source\n+added\n context\n",
};

function fixture(
  options: {
    mr?: unknown;
    versions?: unknown;
    rows?: unknown;
    next?: string;
    secondVersion?: unknown;
  } = {},
) {
  let versionReads = 0;
  const fetchImpl = vi.fn(
    async (url: string | URL | Request, init?: RequestInit) => {
      expect(init?.headers).toMatchObject({
        "PRIVATE-TOKEN": "synthetic-bot-token",
      });
      const path = String(url);
      if (path.includes("/repository/branches/"))
        return Response.json({ name: "main", commit: { id: targetSha } });
      if (path.includes("/versions?")) {
        versionReads++;
        return Response.json(
          versionReads === 2 && options.secondVersion !== undefined
            ? options.secondVersion
            : (options.versions ?? [version]),
        );
      }
      if (path.includes("/diffs?"))
        return Response.json(options.rows ?? [row], {
          headers: options.next ? { "x-next-page": options.next } : {},
        });
      return Response.json(options.mr ?? mr);
    },
  );
  return {
    gateway: new GitLabReviewDiffFacts(
      "synthetic-bot-token",
      gitLabDotCom(fetchImpl as typeof fetch),
    ),
    fetchImpl,
  };
}

describe("GitLab review diff facts", () => {
  it("reads bounded MR metadata and rejects changes during the exact-revision read", async () => {
    const metadata = {
      ...mr,
      title: "Review me",
      description: null,
      author: { username: "author" },
      draft: false,
      labels: ["bug"],
    };
    const f = fixture({ mr: metadata });
    await expect(f.gateway.readReviewMetadata(input)).resolves.toEqual({
      number: 5,
      title: "Review me",
      body: "",
      author: "author",
      draft: false,
      labels: ["bug"],
      baseSha: targetSha,
      mergeBaseSha,
      headSha,
    });
    let reads = 0;
    const changed = vi.fn(async (url: string | URL | Request) => {
      const path = String(url);
      if (path.includes("/repository/branches/"))
        return Response.json({ name: "main", commit: { id: targetSha } });
      if (path.includes("/versions?")) return Response.json([version]);
      return Response.json({
        ...metadata,
        title: ++reads === 1 ? "Review me" : "Changed",
      });
    });
    await expect(
      new GitLabReviewDiffFacts(
        "synthetic",
        gitLabDotCom(changed as typeof fetch),
      ).readReviewMetadata(input),
    ).rejects.toThrow("gitlab_diff_facts_changed");
    await expect(
      fixture({
        mr: { ...metadata, labels: ["x".repeat(256)] },
      }).gateway.readReviewMetadata(input),
    ).rejects.toThrow("gitlab_diff_facts_unavailable");
  });
  it("revalidates an admitted revision without downloading the diff", async () => {
    const f = fixture();
    await expect(f.gateway.verifyRevision(input)).resolves.toBeUndefined();
    expect(f.fetchImpl).toHaveBeenCalledTimes(6);
    expect(
      f.fetchImpl.mock.calls.every(([url]) => !String(url).includes("/diffs?")),
    ).toBe(true);
    await expect(
      fixture({
        secondVersion: [{ ...version, id: 72 }],
      }).gateway.verifyRevision(input),
    ).rejects.toThrow("gitlab_diff_facts_changed");
  });
  it("counts the complete current revision without confusing repeated signs with diff headers", async () => {
    const f = fixture();
    await expect(f.gateway.resolve(input)).resolves.toEqual({
      additions: 2,
      deletions: 1,
    });
    expect(f.fetchImpl).toHaveBeenCalledTimes(7);
  });
  it.each([
    { rows: [{ ...row, collapsed: true }] },
    { rows: [{ ...row, too_large: true }] },
    { rows: [{ ...row, diff: "@@ -1,3 +1,4 @@\n same\n" }] },
    { rows: [] },
    { mr: { ...mr, changes_count: "1000+" } },
    { mr: { ...mr, changes_count: null } },
    { versions: [{ ...version, base_commit_sha: "c".repeat(40) }] },
    { next: "3" },
  ])(
    "fails closed when GitLab does not provide a complete exact diff: %j",
    async (options) => {
      await expect(fixture(options).gateway.resolve(input)).rejects.toThrow(
        "gitlab_diff_facts_unavailable",
      );
    },
  );
  it("rejects a version changed while pages were read", async () => {
    await expect(
      fixture({ secondVersion: [{ ...version, id: 72 }] }).gateway.resolve(
        input,
      ),
    ).rejects.toThrow("gitlab_diff_facts_changed");
  });
  it("reads a full page and checks the following page even if GitLab omits pagination headers", async () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({
      ...row,
      old_path: `file-${i}`,
      new_path: `file-${i}`,
    }));
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const value = String(url);
      if (value.includes("/repository/branches/"))
        return Response.json({ name: "main", commit: { id: targetSha } });
      if (value.includes("/versions?")) return Response.json([version]);
      if (value.includes("/diffs?"))
        return Response.json(
          new URL(value).searchParams.get("page") === "1" ? rows : [],
        );
      return Response.json({ ...mr, changes_count: "100" });
    });
    await expect(
      new GitLabReviewDiffFacts(
        "synthetic",
        gitLabDotCom(fetchImpl as typeof fetch),
      ).resolve(input),
    ).resolves.toEqual({ additions: 200, deletions: 100 });
    expect(fetchImpl).toHaveBeenCalledTimes(8);
  });

  it("waits out a GitLab burst throttle before giving up", async () => {
    const sleep = vi.fn(async () => undefined);
    const responses = [
      new Response("{}", { status: 429, headers: { "retry-after": "6" } }),
      new Response("{}", { status: 429, headers: { "retry-after": "60" } }),
      new Response(JSON.stringify(mr), { status: 200 }),
    ];
    const fetchImpl = vi.fn(async () => responses.shift() as Response);
    const facts = new GitLabReviewDiffFacts(
      "token",
      gitLabDotCom(fetchImpl as unknown as typeof fetch),
      sleep,
    );
    const response = await (
      facts as unknown as { request(path: string): Promise<Response> }
    ).request("/projects/123");
    expect(response.status).toBe(200);
    expect(sleep.mock.calls).toEqual([[6_000], [8_000]]);
    const exhausted = vi.fn(
      async () => new Response("{}", { status: 429 }),
    ) as unknown as typeof fetch;
    await expect(
      (
        new GitLabReviewDiffFacts(
          "token",
          gitLabDotCom(exhausted),
          sleep,
        ) as unknown as {
          request(path: string): Promise<Response>;
        }
      ).request("/projects/123"),
    ).rejects.toThrow("gitlab_diff_facts_unavailable");
  });
  describe("transport failure classification", () => {
    const rejection = (answer: () => Response | Promise<Response>) =>
      new GitLabReviewDiffFacts(
        "synthetic-bot-token",
        gitLabDotCom(vi.fn(async () => answer()) as unknown as typeof fetch),
        async () => {},
      )
        .verifyRevision(input)
        .then(
          () => undefined,
          (error: unknown) => error,
        );

    it("keeps a 429 transient after its two retries", async () => {
      const sleep = vi.fn(async () => {});
      const fetchImpl = vi.fn(async () => new Response("", { status: 429 }));
      const error = await new GitLabReviewDiffFacts(
        "synthetic-bot-token",
        gitLabDotCom(fetchImpl as unknown as typeof fetch),
        sleep,
      )
        .verifyRevision(input)
        .catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(GitLabReviewDiffFactsTransportError);
      expect(error).toMatchObject({
        kind: "http",
        httpStatus: 429,
        transient: true,
        message: "gitlab_diff_facts_unavailable",
      });
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      expect(sleep).toHaveBeenCalledTimes(2);
    });

    it("treats an aborted or cut body read as transient", async () => {
      for (const failure of [
        new DOMException("timed out", "TimeoutError"),
        new TypeError("terminated"),
      ])
        await expect(
          rejection(
            () =>
              new Response(
                new ReadableStream({
                  start(controller) {
                    controller.error(failure);
                  },
                }),
              ),
          ),
        ).resolves.toMatchObject({
          kind: failure instanceof DOMException ? "timeout" : "network",
          transient: true,
        });
    });

    it("keeps malformed, empty and oversized bodies final", async () => {
      for (const body of ["{", "", "x".repeat(4_000_001)]) {
        const error = await rejection(() => new Response(body));
        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(GitLabReviewDiffFactsTransportError);
        expect(error).toMatchObject({
          message: "gitlab_diff_facts_unavailable",
        });
      }
    });

    it.each([401, 403, 404])("keeps GitLab %i final", async (status) => {
      await expect(
        rejection(() => new Response("", { status })),
      ).resolves.toMatchObject({ httpStatus: status, transient: false });
    });
  });
});
