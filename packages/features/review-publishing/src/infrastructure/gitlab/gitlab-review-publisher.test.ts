import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { createReviewPublicationPlan } from "../../domain/review-publication";
import {
  escapeGitLabQuickActions,
  gitLabMergeRiskChangeFacts,
  GitLabReviewPublisher,
  mapGitLabReviewCommentPosition,
} from "./gitlab-review-publisher";

const headSha = "a".repeat(40);
const baseSha = "b".repeat(40);
const startSha = "c".repeat(40);

function createPlan() {
  return createReviewPublicationPlan({
    target: {
      provider: "gitlab",
      repositoryExternalId: "123",
      repositoryFullName: "group/project",
      changeRequestExternalId: "7",
      headSha,
      baseSha,
      startSha,
    },
    marker: "reviewrouter:review:v1",
    findings: [
      {
        fingerprint: "added-line",
        severity: "major",
        title: "Added line finding",
        body: "Added body",
        location: { filePath: "src/app.ts", newLine: 3 },
      },
      {
        fingerprint: "removed-line",
        severity: "critical",
        title: "Removed line finding",
        body: "Removed body",
        location: { filePath: "src/app.ts", oldLine: 2 },
      },
      {
        fingerprint: "context-line",
        severity: "minor",
        title: "Context line finding",
        body: "Context body",
        location: { filePath: "src/app.ts", oldLine: 3, newLine: 4 },
      },
    ],
  });
}

describe("GitLabReviewPublisher", () => {
  it("measures merge-risk diff facts and marks unmeasurable diffs partial", () => {
    expect(
      gitLabMergeRiskChangeFacts([
        {
          old_path: "src/old-auth.ts",
          new_path: "src/auth.ts",
          diff: "@@ -1,2 +1,2 @@\n-old\n+new\n context\n\\ No newline at end of file",
        },
        { old_path: "yarn.lock", new_path: "yarn.lock", too_large: true },
      ]),
    ).toEqual({
      changedFiles: 2,
      changedLines: 2,
      partial: true,
      paths: ["src/old-auth.ts", "src/auth.ts", "yarn.lock"],
    });
  });

  it("maps the changed lines of a renamed file to the GitLab-verified range", () => {
    expect(
      mapGitLabReviewCommentPosition({
        path: "renamed.txt",
        line: 6,
        startLine: 5,
        diffs: [
          {
            old_path: "original.txt",
            new_path: "renamed.txt",
            diff: "@@ -2,8 +2,8 @@ original line 1\n original line 2\n original line 3\n original line 4\n-original line 5\n-original line 6\n+changed line five\n+changed line six\n original line 7\n original line 8\n original line 9\n",
          },
        ],
      }),
    ).toEqual({
      oldPath: "original.txt",
      newPath: "renamed.txt",
      newLine: 6,
      lineRange: {
        start: {
          line_code: "70fa072ee1968882441a966ed2bb8fd0b07c2eea_7_5",
          type: "new",
          new_line: 5,
        },
        end: {
          line_code: "70fa072ee1968882441a966ed2bb8fd0b07c2eea_7_6",
          type: "new",
          new_line: 6,
        },
      },
    });
  });
  it("maps a multiline new-side comment to a verifiable GitLab diff position", () => {
    const diff = {
      old_path: "rr-diff-test.txt",
      new_path: "rr-diff-test.txt",
      diff: "@@ -0,0 +1,2 @@\n+one\n+two\n",
    };
    expect(
      mapGitLabReviewCommentPosition({
        path: diff.new_path,
        line: 2,
        startLine: 1,
        diffs: [diff],
      }),
    ).toEqual({
      oldPath: diff.old_path,
      newPath: diff.new_path,
      newLine: 2,
      lineRange: {
        start: {
          line_code: "53704e274bc353659b65d98434e8cfdcfbb18dbe_0_1",
          type: "new",
          new_line: 1,
        },
        end: {
          line_code: "53704e274bc353659b65d98434e8cfdcfbb18dbe_0_2",
          type: "new",
          new_line: 2,
        },
      },
    });
    expect(
      mapGitLabReviewCommentPosition({
        path: diff.new_path,
        line: 2,
        startLine: 1,
        diffs: [{ ...diff, old_path: "old-name.txt" }],
      }),
    ).toEqual({
      oldPath: "old-name.txt",
      newPath: diff.new_path,
      newLine: 2,
      lineRange: {
        start: {
          line_code: "53704e274bc353659b65d98434e8cfdcfbb18dbe_0_1",
          type: "new",
          new_line: 1,
        },
        end: {
          line_code: "53704e274bc353659b65d98434e8cfdcfbb18dbe_0_2",
          type: "new",
          new_line: 2,
        },
      },
    });
    expect(
      mapGitLabReviewCommentPosition({
        path: diff.new_path,
        line: 2,
        startLine: 1,
        diffs: [
          { ...diff, diff: "@@ -0,0 +1 @@\n+one\n@@ -0,0 +2 @@\n+two\n" },
        ],
      }),
    ).toBeNull();
    expect(
      mapGitLabReviewCommentPosition({
        path: diff.new_path,
        line: 3,
        startLine: null,
        diffs: [diff],
      }),
    ).toBeNull();
    expect(
      mapGitLabReviewCommentPosition({
        path: diff.new_path,
        line: 2,
        startLine: null,
        diffs: [diff, diff],
      }),
    ).toBeNull();
  });
  it("neutralizes slash commands after GitLab's CR normalization without changing fenced code", () => {
    const body = [
      "Review",
      "\r/close",
      " /label ~bug",
      "```sh",
      "/close",
      "```",
      "/merge",
      "~~~~",
      "/assign me",
      "~~~~",
      "/approve",
    ].join("\n");
    expect(escapeGitLabQuickActions(body)).toBe(
      [
        "Review",
        "\\/close",
        " /label ~bug",
        "```sh",
        "/close",
        "```",
        "\\/merge",
        "~~~~",
        "/assign me",
        "~~~~",
        "\\/approve",
      ].join("\n"),
    );
    expect(escapeGitLabQuickActions("```invalid`\n/close\n```")).toBe(
      "```invalid`\n\\/close\n```",
    );
    expect(escapeGitLabQuickActions("    /usr/bin/env node")).toBe(
      "    /usr/bin/env node",
    );
  });

  it("escapes model text before creating both summary and inline notes", async () => {
    const bodies: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.endsWith("/projects/123/merge_requests/7"))
        return jsonResponse({
          iid: 7,
          project_id: 123,
          source_project_id: 123,
          target_project_id: 123,
          state: "opened",
          sha: headSha,
        });
      if (href.endsWith("/versions"))
        return jsonResponse([
          {
            head_commit_sha: headSha,
            base_commit_sha: baseSha,
            start_commit_sha: startSha,
          },
        ]);
      if (href.includes("/diffs?"))
        return jsonResponse([
          {
            old_path: "src/app.ts",
            new_path: "src/app.ts",
            diff: "@@ -1 +1 @@\n-old\n+new\n",
          },
        ]);
      if (href.includes("/discussions?")) return jsonResponse([]);
      if (href.endsWith("/discussions")) {
        bodies.push((init?.body as URLSearchParams).get("body")!);
        return jsonResponse({
          id: `discussion-${bodies.length}`,
          notes: [{ id: bodies.length }],
        });
      }
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;
    const original = createPlan();
    const plan = createReviewPublicationPlan({
      target: original.target,
      marker: original.marker,
      findings: [
        {
          ...original.findings[0]!,
          body: "Explanation\r\n/close\n```sh\n/label ~example\n```",
          location: { filePath: "src/app.ts", newLine: 1 },
        },
      ],
    });
    const result = await new GitLabReviewPublisher({
      token: "glpat-token",
      fetchImpl,
    }).publishReview(plan);
    expect(result.inlineCommentCount).toBe(1);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toContain("\n\\/close\n");
    expect(bodies[1]).toContain("\n\\/close\n```sh\n/label ~example\n```");
    expect(bodies.every((body) => !body.includes("\r"))).toBe(true);
  });
  it("finds the publisher's own summary after a full headerless page and ignores a forged marker", async () => {
    const writes: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (init?.method !== "GET") writes.push(`${init?.method} ${href}`);
      if (href.endsWith("/user")) return jsonResponse({ id: 57 });
      if (href.endsWith("/projects/123/merge_requests/7"))
        return jsonResponse({
          iid: 7,
          source_project_id: 123,
          target_project_id: 123,
          state: "opened",
          sha: headSha,
        });
      if (href.endsWith("/versions"))
        return jsonResponse([
          {
            head_commit_sha: headSha,
            base_commit_sha: baseSha,
            start_commit_sha: startSha,
          },
        ]);
      if (href.includes("/diffs?")) return jsonResponse([]);
      if (href.endsWith("/discussions?per_page=100&page=1"))
        return jsonResponse([
          {
            id: "forged",
            notes: [
              {
                id: 1,
                author: { id: 99 },
                body: "<!-- reviewrouter:review:v1 summary -->",
              },
            ],
          },
          ...Array.from({ length: 99 }, (_, i) => ({
            id: `other-${i}`,
            notes: [],
          })),
        ]);
      if (href.endsWith("/discussions?per_page=100&page=2"))
        return jsonResponse([
          {
            id: "ours",
            notes: [
              {
                id: 2,
                author: { id: 57 },
                body: "<!-- reviewrouter:review:v1 summary -->",
              },
            ],
          },
        ]);
      if (href.endsWith("/discussions/ours/notes/2"))
        return jsonResponse({ id: 2 });
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;
    await new GitLabReviewPublisher({
      token: "glpat-token",
      fetchImpl,
    }).publishReview(
      createReviewPublicationPlan({ ...createPlan(), mode: "summary-only" }),
    );
    expect(writes).toEqual([
      "PUT https://gitlab.com/api/v4/projects/123/merge_requests/7/discussions/ours/notes/2",
    ]);
  });

  it("creates a new summary when only another user's copied marker exists", async () => {
    const writes: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (init?.method !== "GET") writes.push(`${init?.method} ${href}`);
      if (href.endsWith("/user")) return jsonResponse({ id: 57 });
      if (href.endsWith("/projects/123/merge_requests/7"))
        return jsonResponse({
          iid: 7,
          source_project_id: 123,
          target_project_id: 123,
          state: "opened",
          sha: headSha,
        });
      if (href.endsWith("/versions"))
        return jsonResponse([
          {
            head_commit_sha: headSha,
            base_commit_sha: baseSha,
            start_commit_sha: startSha,
          },
        ]);
      if (href.includes("/diffs?")) return jsonResponse([]);
      if (href.includes("/discussions?"))
        return jsonResponse([
          {
            id: "forged",
            notes: [
              {
                id: 1,
                author: { id: 99 },
                body: "<!-- reviewrouter:review:v1 summary -->",
              },
            ],
          },
        ]);
      if (href.endsWith("/discussions"))
        return jsonResponse({ id: "ours", notes: [{ id: 2 }] });
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;
    await new GitLabReviewPublisher({
      token: "glpat-token",
      fetchImpl,
    }).publishReview(
      createReviewPublicationPlan({ ...createPlan(), mode: "summary-only" }),
    );
    expect(writes).toEqual([
      "POST https://gitlab.com/api/v4/projects/123/merge_requests/7/discussions",
    ]);
  });

  it("maps source lines beginning with repeated plus and minus signs", async () => {
    const postedBodies: URLSearchParams[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.endsWith("/user")) return jsonResponse({ id: 57 });
      if (href.endsWith("/projects/123/merge_requests/7"))
        return jsonResponse({
          iid: 7,
          project_id: 123,
          source_project_id: 123,
          target_project_id: 123,
          state: "opened",
          sha: headSha,
        });
      if (href.endsWith("/projects/123/merge_requests/7/versions"))
        return jsonResponse([
          {
            head_commit_sha: headSha,
            base_commit_sha: baseSha,
            start_commit_sha: startSha,
          },
        ]);
      if (href.includes("/diffs?"))
        return jsonResponse([
          {
            old_path: "src/app.ts",
            new_path: "src/app.ts",
            diff: "@@ -1,3 +1,3 @@\n before\n---old\n+++new\n after\n",
          },
        ]);
      if (href.includes("/discussions?")) return jsonResponse([]);
      if (href.endsWith("/discussions")) {
        postedBodies.push(init?.body as URLSearchParams);
        return jsonResponse({
          id: `discussion-${postedBodies.length}`,
          notes: [{ id: postedBodies.length }],
        });
      }
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;
    const original = createPlan();
    const plan = createReviewPublicationPlan({
      target: original.target,
      marker: original.marker,
      findings: [
        {
          ...original.findings[0]!,
          location: { filePath: "src/app.ts", newLine: 2 },
        },
        {
          ...original.findings[1]!,
          location: { filePath: "src/app.ts", oldLine: 2 },
        },
        {
          ...original.findings[2]!,
          location: { filePath: "src/app.ts", oldLine: 3, newLine: 3 },
        },
      ],
    });
    const result = await new GitLabReviewPublisher({
      token: "glpat-token",
      fetchImpl,
    }).publishReview(plan);

    expect(result.inlineCommentCount).toBe(3);
    expect(result.skippedInlineFindings).toEqual([]);
    const positions = postedBodies
      .slice(1)
      .map((body) => [
        body.get("position[old_line]"),
        body.get("position[new_line]"),
      ]);
    expect(positions).toContainEqual([null, "2"]);
    expect(positions).toContainEqual(["2", null]);
    expect(positions).toContainEqual(["3", "3"]);
  });

  it("publishes inline findings whose files occur on later diff pages", async () => {
    const postedBodies: URLSearchParams[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.endsWith("/user")) return jsonResponse({ id: 57 });
      if (href.endsWith("/projects/123/merge_requests/7"))
        return jsonResponse({
          iid: 7,
          project_id: 123,
          source_project_id: 123,
          target_project_id: 123,
          state: "opened",
          sha: headSha,
        });
      if (href.endsWith("/projects/123/merge_requests/7/versions"))
        return jsonResponse([
          {
            head_commit_sha: headSha,
            base_commit_sha: baseSha,
            start_commit_sha: startSha,
          },
        ]);
      if (href.endsWith("/diffs?per_page=100"))
        return jsonResponse(
          Array.from({ length: 100 }, (_, index) => ({
            old_path: `other-${index}.ts`,
            new_path: `other-${index}.ts`,
            diff: "@@ -0,0 +1 @@\n+unchanged fixture",
          })),
        );
      if (href.endsWith("/diffs?per_page=100&page=2"))
        return jsonResponse([
          {
            old_path: "src/app.ts",
            new_path: "src/app.ts",
            diff: "@@ -1,4 +1,5 @@\n line1\n-line2\n+line2 changed\n+line3 added\n line4\n line5",
          },
        ]);
      if (href.includes("/discussions?")) return jsonResponse([]);
      if (href.endsWith("/discussions")) {
        postedBodies.push(init?.body as URLSearchParams);
        return jsonResponse({
          id: `discussion-${postedBodies.length}`,
          notes: [{ id: postedBodies.length }],
        });
      }
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;
    const publisher = new GitLabReviewPublisher({
      token: "glpat-token",
      fetchImpl,
    });
    const result = await publisher.publishReview(createPlan());
    expect(result.inlineCommentCount).toBe(3);
    expect(result.skippedInlineFindings).toEqual([]);
    expect(postedBodies[1]?.get("position[new_line]")).toBe("3");
  });

  it("does not publish when GitLab returns a repeated diff page", async () => {
    const writes: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.endsWith("/user")) return jsonResponse({ id: 57 });
      if (init?.method !== "GET") {
        writes.push(href);
        throw new Error("unexpected_write");
      }
      if (href.endsWith("/projects/123/merge_requests/7"))
        return jsonResponse({
          iid: 7,
          project_id: 123,
          source_project_id: 123,
          target_project_id: 123,
          state: "opened",
          sha: headSha,
        });
      if (href.endsWith("/projects/123/merge_requests/7/versions"))
        return jsonResponse([
          {
            head_commit_sha: headSha,
            base_commit_sha: baseSha,
            start_commit_sha: startSha,
          },
        ]);
      if (href.includes("/diffs?"))
        return new Response("[]", { headers: { "x-next-page": "1" } });
      if (href.includes("/discussions?")) return jsonResponse([]);
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;
    const publisher = new GitLabReviewPublisher({
      token: "glpat-token",
      fetchImpl,
    });
    await expect(publisher.publishReview(createPlan())).rejects.toThrow(
      "gitlab_merge_request_diffs_pagination_invalid",
    );
    expect(writes).toEqual([]);
  });

  it.each([
    { nextPage: "2", limit: 1, error: "limit_exceeded" },
    { nextPage: "1", limit: 2, error: "pagination_invalid" },
    { nextPage: "2&unexpected=1", limit: 2, error: "pagination_invalid" },
  ])(
    "does not publish when the existing discussion list is incomplete: $error",
    async ({ nextPage, limit, error }) => {
      const writes: string[] = [];
      const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
        const href = String(url);
        if (href.endsWith("/user")) return jsonResponse({ id: 57 });
        if (init?.method !== "GET") {
          writes.push(href);
          throw new Error("unexpected_write");
        }
        if (href.endsWith("/projects/123/merge_requests/7"))
          return jsonResponse({
            iid: 7,
            project_id: 123,
            source_project_id: 123,
            target_project_id: 123,
            state: "opened",
            sha: headSha,
          });
        if (href.endsWith("/projects/123/merge_requests/7/versions"))
          return jsonResponse([
            {
              head_commit_sha: headSha,
              base_commit_sha: baseSha,
              start_commit_sha: startSha,
            },
          ]);
        if (href.includes("/diffs?")) return jsonResponse([]);
        if (href.includes("/discussions?"))
          return new Response("[]", {
            status: 200,
            headers: { "x-next-page": nextPage },
          });
        throw new Error("unexpected_fetch");
      }) as unknown as typeof fetch;
      const publisher = new GitLabReviewPublisher({
        token: "glpat-token",
        apiBaseUrl: "https://gitlab.test/api/v4",
        maxDiscussionPages: limit,
        fetchImpl,
      });
      await expect(publisher.publishReview(createPlan())).rejects.toThrow(
        `gitlab_merge_request_discussions_${error}`,
      );
      expect(writes).toEqual([]);
    },
  );

  it("does not forward the publisher token through a redirect", async () => {
    let requests = 0;
    let redirectedRequests = 0;
    const server = createServer((request, response) => {
      requests += 1;
      if (request.url === "/redirect-target") {
        redirectedRequests += 1;
        response.writeHead(200).end();
        return;
      }
      response.writeHead(307, { Location: "/redirect-target" }).end();
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("no_port");
      const publisher = new GitLabReviewPublisher({
        token: "glpat-test-token",
        apiBaseUrl: `http://127.0.0.1:${address.port}/api/v4`,
      });
      await expect(publisher.publishReview(createPlan())).rejects.toThrow();
      expect(requests).toBe(1);
      expect(redirectedRequests).toBe(0);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it("posts summary and inline discussions for added, removed, and context lines", async () => {
    const postedBodies: URLSearchParams[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.endsWith("/user")) return jsonResponse({ id: 57 });
      if (href.endsWith("/projects/123/merge_requests/7")) {
        return jsonResponse({
          iid: 7,
          project_id: 123,
          source_project_id: 123,
          target_project_id: 123,
          state: "opened",
          sha: headSha,
        });
      }
      if (href.endsWith("/projects/123/merge_requests/7/versions")) {
        return jsonResponse([
          {
            head_commit_sha: headSha,
            base_commit_sha: baseSha,
            start_commit_sha: startSha,
            state: "collected",
          },
        ]);
      }
      if (href.endsWith("/projects/123/merge_requests/7/diffs?per_page=100")) {
        return jsonResponse([
          {
            old_path: "src/app.ts",
            new_path: "src/app.ts",
            diff: [
              "@@ -1,4 +1,5 @@",
              " line1",
              "-line2",
              "+line2 changed",
              "+line3 added",
              " line4",
              " line5",
            ].join("\n"),
          },
        ]);
      }
      if (
        href.endsWith(
          "/projects/123/merge_requests/7/discussions?per_page=100&page=1",
        )
      ) {
        return jsonResponse([]);
      }
      if (href.endsWith("/projects/123/merge_requests/7/discussions")) {
        postedBodies.push(init?.body as URLSearchParams);
        return jsonResponse({
          id: `discussion-${postedBodies.length}`,
          notes: [{ id: postedBodies.length }],
        });
      }
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;

    const publisher = new GitLabReviewPublisher({
      token: "glpat-token",
      apiBaseUrl: "https://gitlab.test/api/v4",
      fetchImpl,
    });

    const result = await publisher.publishReview(createPlan());

    expect(result.inlineCommentCount).toBe(3);
    expect(result.summaryCommentCount).toBe(1);
    expect(result.skippedInlineFindings).toEqual([]);
    expect(postedBodies).toHaveLength(4);
    expect(postedBodies[0]?.get("body")).toContain(
      `https://gitlab.test/group/project/-/blob/${headSha}/src/app.ts#L3`,
    );
    expect(postedBodies[0]?.get("body")).not.toContain("<picture>");
    expect(postedBodies[1]?.get("position[new_line]")).toBe("3");
    expect(postedBodies[1]?.get("position[old_line]")).toBeNull();
    expect(postedBodies[2]?.get("position[old_line]")).toBe("2");
    expect(postedBodies[2]?.get("position[new_line]")).toBeNull();
    expect(postedBodies[3]?.get("position[old_line]")).toBe("3");
    expect(postedBodies[3]?.get("position[new_line]")).toBe("4");
    expect(postedBodies[1]?.get("body")).toContain("finding=added-line");
  });

  it("maps new-line-only findings on unchanged context lines to GitLab context positions", async () => {
    const postedBodies: URLSearchParams[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.endsWith("/user")) return jsonResponse({ id: 57 });
      if (href.endsWith("/projects/123/merge_requests/7")) {
        return jsonResponse({
          iid: 7,
          project_id: 123,
          source_project_id: 123,
          target_project_id: 123,
          state: "opened",
          sha: headSha,
        });
      }
      if (href.endsWith("/projects/123/merge_requests/7/versions")) {
        return jsonResponse([
          {
            head_commit_sha: headSha,
            base_commit_sha: baseSha,
            start_commit_sha: startSha,
            state: "collected",
          },
        ]);
      }
      if (href.endsWith("/projects/123/merge_requests/7/diffs?per_page=100")) {
        return jsonResponse([
          {
            old_path: "src/discount.ts",
            new_path: "src/discount.ts",
            diff: [
              "@@ -2,5 +2,6 @@ export function applyDiscount(total: number, percent: number): number {",
              "   if (percent < 0 || percent > 100) {",
              '     throw new Error("invalid_percent");',
              "   }",
              "-  return total - (total * percent) / 100;",
              "+  // Intentional smoke bug: discount increases the total.",
              "+  return total + (total * percent) / 100;",
              " }",
            ].join("\n"),
          },
        ]);
      }
      if (
        href.endsWith(
          "/projects/123/merge_requests/7/discussions?per_page=100&page=1",
        )
      ) {
        return jsonResponse([]);
      }
      if (href.endsWith("/projects/123/merge_requests/7/discussions")) {
        postedBodies.push(init?.body as URLSearchParams);
        return jsonResponse({
          id: `discussion-${postedBodies.length}`,
          notes: [{ id: postedBodies.length }],
        });
      }
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;

    const publisher = new GitLabReviewPublisher({
      token: "glpat-token",
      apiBaseUrl: "https://gitlab.test/api/v4",
      fetchImpl,
    });

    const result = await publisher.publishReview(
      createReviewPublicationPlan({
        target: {
          provider: "gitlab",
          repositoryExternalId: "123",
          repositoryFullName: "group/project",
          changeRequestExternalId: "7",
          headSha,
          baseSha,
          startSha,
        },
        marker: "reviewrouter:review:v1",
        findings: [
          {
            fingerprint: "context-new-line-only",
            severity: "major",
            title: "Context line finding",
            body: "Context body",
            location: { filePath: "src/discount.ts", newLine: 7 },
          },
        ],
      }),
    );

    expect(result.inlineCommentCount).toBe(1);
    expect(result.skippedInlineFindings).toEqual([]);
    expect(postedBodies).toHaveLength(2);
    expect(postedBodies[1]?.get("position[old_line]")).toBe("6");
    expect(postedBodies[1]?.get("position[new_line]")).toBe("7");
  });

  it("updates existing ReviewRouter notes instead of duplicating them", async () => {
    const methods: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.endsWith("/user")) return jsonResponse({ id: 57 });
      methods.push(`${init?.method ?? "GET"} ${href}`);
      if (href.endsWith("/projects/123/merge_requests/7")) {
        return jsonResponse({
          iid: 7,
          project_id: 123,
          source_project_id: 123,
          target_project_id: 123,
          state: "opened",
          sha: headSha,
        });
      }
      if (href.endsWith("/projects/123/merge_requests/7/versions")) {
        return jsonResponse([
          {
            head_commit_sha: headSha,
            base_commit_sha: baseSha,
            start_commit_sha: startSha,
          },
        ]);
      }
      if (href.endsWith("/projects/123/merge_requests/7/diffs?per_page=100")) {
        return jsonResponse([]);
      }
      if (
        href.endsWith(
          "/projects/123/merge_requests/7/discussions?per_page=100&page=1",
        )
      ) {
        return jsonResponse([
          {
            id: "summary-discussion",
            notes: [
              {
                id: 11,
                author: { id: 57 },
                body: "<!-- reviewrouter:review:v1 summary -->\nOld",
              },
            ],
          },
        ]);
      }
      if (href.includes("/discussions/summary-discussion/notes/11")) {
        return jsonResponse({ id: 11 });
      }
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;

    const publisher = new GitLabReviewPublisher({
      token: "glpat-token",
      apiBaseUrl: "https://gitlab.test/api/v4",
      fetchImpl,
    });
    const result = await publisher.publishReview(
      createReviewPublicationPlan({
        ...createPlan(),
        mode: "summary-only",
      }),
    );

    expect(result.inlineCommentCount).toBe(0);
    expect(result.skippedInlineFindings).toHaveLength(3);
    expect(methods).toContain(
      "PUT https://gitlab.test/api/v4/projects/123/merge_requests/7/discussions/summary-discussion/notes/11",
    );
    expect(
      methods.some(
        (method) =>
          method ===
          "POST https://gitlab.test/api/v4/projects/123/merge_requests/7/discussions",
      ),
    ).toBe(false);
  });

  it("does not reuse inline notes from a stale MR head", async () => {
    const methods: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.endsWith("/user")) return jsonResponse({ id: 57 });
      methods.push(`${init?.method ?? "GET"} ${href}`);
      if (href.endsWith("/projects/123/merge_requests/7")) {
        return jsonResponse({
          iid: 7,
          project_id: 123,
          source_project_id: 123,
          target_project_id: 123,
          state: "opened",
          sha: headSha,
        });
      }
      if (href.endsWith("/projects/123/merge_requests/7/versions")) {
        return jsonResponse([
          {
            head_commit_sha: headSha,
            base_commit_sha: baseSha,
            start_commit_sha: startSha,
          },
        ]);
      }
      if (href.endsWith("/projects/123/merge_requests/7/diffs?per_page=100")) {
        return jsonResponse([
          {
            old_path: "src/new.ts",
            new_path: "src/new.ts",
            diff: ["@@ -0,0 +1,2 @@", "+first", "+second"].join("\n"),
          },
        ]);
      }
      if (
        href.endsWith(
          "/projects/123/merge_requests/7/discussions?per_page=100&page=1",
        )
      ) {
        return jsonResponse([
          {
            id: "old-inline",
            notes: [
              {
                id: 44,
                author: { id: 57 },
                body: "<!-- reviewrouter:review:v1 finding=new-file -->\nOld",
                position: { head_sha: "d".repeat(40) },
              },
            ],
          },
        ]);
      }
      if (href.endsWith("/projects/123/merge_requests/7/discussions")) {
        return jsonResponse({
          id: "new-inline",
          notes: [{ id: 45 }],
        });
      }
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;

    const publisher = new GitLabReviewPublisher({
      token: "glpat-token",
      apiBaseUrl: "https://gitlab.test/api/v4",
      fetchImpl,
    });
    const result = await publisher.publishReview(
      createReviewPublicationPlan({
        target: {
          provider: "gitlab",
          repositoryExternalId: "123",
          repositoryFullName: "group/project",
          changeRequestExternalId: "7",
          headSha,
          baseSha,
          startSha,
        },
        marker: "reviewrouter:review:v1",
        findings: [
          {
            fingerprint: "new-file",
            severity: "major",
            title: "New file finding",
            body: "New file body",
            location: { filePath: "src/new.ts", newLine: 2 },
          },
        ],
      }),
    );

    expect(result.inlineCommentCount).toBe(1);
    expect(methods).toContain(
      "POST https://gitlab.test/api/v4/projects/123/merge_requests/7/discussions",
    );
    expect(
      methods.some((method) =>
        method.includes("/discussions/old-inline/notes/44"),
      ),
    ).toBe(false);
  });

  it("reuses same-position inline notes when model wording changes the fingerprint", async () => {
    const methods: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.endsWith("/user")) return jsonResponse({ id: 57 });
      methods.push(`${init?.method ?? "GET"} ${href}`);
      if (href.endsWith("/projects/123/merge_requests/7")) {
        return jsonResponse({
          iid: 7,
          project_id: 123,
          source_project_id: 123,
          target_project_id: 123,
          state: "opened",
          sha: headSha,
        });
      }
      if (href.endsWith("/projects/123/merge_requests/7/versions")) {
        return jsonResponse([
          {
            head_commit_sha: headSha,
            base_commit_sha: baseSha,
            start_commit_sha: startSha,
          },
        ]);
      }
      if (href.endsWith("/projects/123/merge_requests/7/diffs?per_page=100")) {
        return jsonResponse([
          {
            old_path: "src/new.ts",
            new_path: "src/new.ts",
            diff: ["@@ -0,0 +1,2 @@", "+first", "+second"].join("\n"),
          },
        ]);
      }
      if (
        href.endsWith(
          "/projects/123/merge_requests/7/discussions?per_page=100&page=1",
        )
      ) {
        return jsonResponse([
          {
            id: "summary-discussion",
            notes: [
              {
                id: 11,
                author: { id: 57 },
                body: "<!-- reviewrouter:review:v1 summary -->\nOld",
              },
            ],
          },
          {
            id: "old-inline",
            notes: [
              {
                id: 44,
                author: { id: 57 },
                body: "<!-- reviewrouter:review:v1 finding=old-fingerprint -->\nOld",
                position: {
                  head_sha: headSha,
                  old_path: "src/new.ts",
                  new_path: "src/new.ts",
                  new_line: 2,
                },
              },
            ],
          },
        ]);
      }
      if (href.includes("/discussions/summary-discussion/notes/11")) {
        return jsonResponse({ id: 11 });
      }
      if (href.includes("/discussions/old-inline/notes/44")) {
        return jsonResponse({ id: 44 });
      }
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;

    const publisher = new GitLabReviewPublisher({
      token: "glpat-token",
      apiBaseUrl: "https://gitlab.test/api/v4",
      fetchImpl,
    });
    const result = await publisher.publishReview(
      createReviewPublicationPlan({
        target: {
          provider: "gitlab",
          repositoryExternalId: "123",
          repositoryFullName: "group/project",
          changeRequestExternalId: "7",
          headSha,
          baseSha,
          startSha,
        },
        marker: "reviewrouter:review:v1",
        findings: [
          {
            fingerprint: "new-fingerprint",
            severity: "major",
            title: "New wording for the same line",
            body: "New body",
            location: { filePath: "src/new.ts", newLine: 2 },
          },
        ],
      }),
    );

    expect(result.inlineCommentCount).toBe(1);
    expect(methods).toContain(
      "PUT https://gitlab.test/api/v4/projects/123/merge_requests/7/discussions/old-inline/notes/44",
    );
    expect(
      methods.some(
        (method) =>
          method ===
          "POST https://gitlab.test/api/v4/projects/123/merge_requests/7/discussions",
      ),
    ).toBe(false);
  });

  it("reuses nearby inline notes when model wording and line numbers drift on retry", async () => {
    const methods: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.endsWith("/user")) return jsonResponse({ id: 57 });
      methods.push(`${init?.method ?? "GET"} ${href}`);
      if (href.endsWith("/projects/123/merge_requests/7")) {
        return jsonResponse({
          iid: 7,
          project_id: 123,
          source_project_id: 123,
          target_project_id: 123,
          state: "opened",
          sha: headSha,
        });
      }
      if (href.endsWith("/projects/123/merge_requests/7/versions")) {
        return jsonResponse([
          {
            head_commit_sha: headSha,
            base_commit_sha: baseSha,
            start_commit_sha: startSha,
          },
        ]);
      }
      if (href.endsWith("/projects/123/merge_requests/7/diffs?per_page=100")) {
        return jsonResponse([
          {
            old_path: "src/discount.ts",
            new_path: "src/discount.ts",
            diff: [
              "@@ -2,5 +2,6 @@ export function applyDiscount(total: number, percent: number): number {",
              "   if (percent < 0 || percent > 100) {",
              '     throw new Error("invalid_percent");',
              "   }",
              "-  return total - (total * percent) / 100;",
              "+  // Intentional smoke bug: discount increases the total.",
              "+  return total + (total * percent) / 100;",
              " }",
            ].join("\n"),
          },
        ]);
      }
      if (
        href.endsWith(
          "/projects/123/merge_requests/7/discussions?per_page=100&page=1",
        )
      ) {
        return jsonResponse([
          {
            id: "summary-discussion",
            notes: [
              {
                id: 11,
                author: { id: 57 },
                body: "<!-- reviewrouter:review:v1 summary -->\nOld",
              },
            ],
          },
          {
            id: "old-inline",
            notes: [
              {
                id: 44,
                author: { id: 57 },
                body: "<!-- reviewrouter:review:v1 finding=old-line-fingerprint -->\n**[major] Discount calculation now increases totals**\n\nOld body",
                position: {
                  head_sha: headSha,
                  old_path: "src/discount.ts",
                  new_path: "src/discount.ts",
                  old_line: 6,
                  new_line: 7,
                },
              },
            ],
          },
        ]);
      }
      if (href.includes("/discussions/summary-discussion/notes/11")) {
        return jsonResponse({ id: 11 });
      }
      if (href.includes("/discussions/old-inline/notes/44")) {
        return jsonResponse({ id: 44 });
      }
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;

    const publisher = new GitLabReviewPublisher({
      token: "glpat-token",
      apiBaseUrl: "https://gitlab.test/api/v4",
      fetchImpl,
    });
    const result = await publisher.publishReview(
      createReviewPublicationPlan({
        target: {
          provider: "gitlab",
          repositoryExternalId: "123",
          repositoryFullName: "group/project",
          changeRequestExternalId: "7",
          headSha,
          baseSha,
          startSha,
        },
        marker: "reviewrouter:review:v1",
        findings: [
          {
            fingerprint: "new-line-fingerprint",
            severity: "major",
            title:
              "Discount calculation increases totals instead of reducing them",
            body: "New body",
            location: { filePath: "src/discount.ts", newLine: 6 },
          },
        ],
      }),
    );

    expect(result.inlineCommentCount).toBe(1);
    expect(methods).toContain(
      "PUT https://gitlab.test/api/v4/projects/123/merge_requests/7/discussions/old-inline/notes/44",
    );
    expect(
      methods.some(
        (method) =>
          method ===
          "POST https://gitlab.test/api/v4/projects/123/merge_requests/7/discussions",
      ),
    ).toBe(false);
  });

  it("rejects fork merge requests before posting comments", async () => {
    const fetchImpl = vi.fn(async (url: string | URL) => {
      const href = String(url);
      if (href.endsWith("/user")) return jsonResponse({ id: 57 });
      if (href.endsWith("/projects/123/merge_requests/7")) {
        return jsonResponse({
          iid: 7,
          project_id: 123,
          source_project_id: 456,
          target_project_id: 123,
          state: "opened",
          sha: headSha,
        });
      }
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;

    const publisher = new GitLabReviewPublisher({
      token: "glpat-token",
      apiBaseUrl: "https://gitlab.test/api/v4",
      fetchImpl,
    });

    await expect(publisher.publishReview(createPlan())).rejects.toThrow(
      "gitlab_merge_request_fork_unsupported",
    );
  });
});

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}
