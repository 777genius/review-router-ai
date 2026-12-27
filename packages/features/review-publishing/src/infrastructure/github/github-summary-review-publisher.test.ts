import { describe, expect, it, vi } from "vitest";
import { createReviewPublicationPlan } from "../../domain/review-publication";
import { GitHubSummaryReviewPublisher } from "./github-summary-review-publisher";

const headSha = "a".repeat(40);
const baseSha = "d".repeat(40);

function revision(head = headSha, base = baseSha) {
  return { head: { sha: head }, base: { sha: base } };
}

function createPlan() {
  return createReviewPublicationPlan({
    target: {
      provider: "github",
      repositoryExternalId: "123",
      repositoryFullName: "owner/repo",
      changeRequestExternalId: "7",
      headSha,
      baseSha,
    },
    marker: "reviewrouter:review:v1",
    findings: [
      {
        fingerprint: "finding-1",
        severity: "major",
        title: "Finding title",
        body: "Finding body",
        location: { filePath: "src/app.ts", newLine: 10 },
      },
    ],
  });
}

describe("GitHubSummaryReviewPublisher", () => {
  it("creates a marker-based summary comment", async () => {
    const methods: string[] = [];
    const bodies: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      methods.push(`${init?.method ?? "GET"} ${href}`);
      if (typeof init?.body === "string") {
        bodies.push(init.body);
      }
      if (href.endsWith("/repos/owner/repo/issues/7/comments?per_page=100")) {
        return jsonResponse([]);
      }
      if (href.endsWith("/pulls/7")) return jsonResponse(revision());
      if (
        href.endsWith("/repos/owner/repo/pulls/7/files?per_page=100&page=1")
      ) {
        return jsonResponse([
          {
            filename: "db/migrations/002.sql",
            additions: 20,
            deletions: 4,
          },
        ]);
      }
      if (href.endsWith("/repos/owner/repo/issues/7/comments")) {
        return jsonResponse({ id: 1001 });
      }
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;

    const publisher = new GitHubSummaryReviewPublisher({
      token: "ghs-token",
      bannerBaseUrl: "https://public.example",
      reviewState: "complete",
      apiBaseUrl: "https://github.test",
      fetchImpl,
    });

    const result = await publisher.publishReview(createPlan());

    expect(result.externalIds).toEqual(["github:summary:1001"]);
    expect(result.inlineCommentCount).toBe(0);
    expect(result.skippedInlineFindings).toEqual([
      { fingerprint: "finding-1", reason: "provider_position_unavailable" },
    ]);
    expect(methods).toContain(
      "POST https://github.test/repos/owner/repo/issues/7/comments",
    );
    expect(bodies[0]).toContain("reviewrouter:review:v1 summary");
    const body = JSON.parse(bodies[0]!).body as string;
    expect(body).toContain("<picture>");
    expect(body).toContain("merge=4");
    expect(body).toContain(
      "Why this level: 1 major finding; touches database migrations.",
    );
    expect(methods).toHaveLength(5);
  });

  it("reads the file list once per head, skips it for critical findings and reports failures", async () => {
    const fileReads: string[] = [];
    const warnings: string[] = [];
    let failFiles = false;
    let liveHead = headSha;
    const fetchImpl = vi.fn(async (url: string | URL) => {
      const href = String(url);
      if (href.endsWith("/pulls/7")) return jsonResponse(revision(liveHead));
      if (href.includes("/pulls/7/files")) {
        fileReads.push(href);
        return failFiles
          ? jsonResponse({ message: "rate limited" }, 403)
          : jsonResponse([{ filename: "src/app.ts", additions: 1 }]);
      }
      if (href.endsWith("/issues/7/comments?per_page=100"))
        return jsonResponse([
          { id: 1001, body: "<!-- reviewrouter:review:v1 summary -->\nOld" },
        ]);
      return jsonResponse({ id: 1001 });
    }) as unknown as typeof fetch;
    const publisher = new GitHubSummaryReviewPublisher({
      token: "ghs-token",
      apiBaseUrl: "https://github.test",
      fetchImpl,
      onWarning: (code) => warnings.push(code),
    });

    await publisher.publishReview(createPlan());
    await publisher.publishReview(createPlan());
    expect(fileReads).toHaveLength(1);

    const critical = createReviewPublicationPlan({
      ...createPlan(),
      target: { ...createPlan().target, headSha: "b".repeat(40) },
      findings: [{ ...createPlan().findings[0]!, severity: "critical" }],
    });
    await publisher.publishReview(critical);
    expect(fileReads).toHaveLength(1);

    failFiles = true;
    liveHead = "c".repeat(40);
    await publisher.publishReview(
      createReviewPublicationPlan({
        ...createPlan(),
        target: { ...createPlan().target, headSha: "c".repeat(40) },
      }),
    );
    expect(warnings).toEqual([
      "github_pull_request_files_unavailable:github_pull_request_files_lookup_failed:403",
    ]);
  });

  it.each([
    { drift: "head", initial: revision(), final: revision("b".repeat(40)) },
    {
      drift: "base",
      initial: revision(),
      final: revision(headSha, "c".repeat(40)),
    },
    {
      drift: "expected base mismatch",
      initial: revision(headSha, "c".repeat(40)),
      final: undefined,
    },
  ])("discards live diff facts on $drift", async ({ initial, final }) => {
    let revisionReads = 0;
    let fileReads = 0;
    let body = "";
    const warnings: string[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      const href = String(url);
      if (href.endsWith("/pulls/7"))
        return jsonResponse(revisionReads++ === 0 ? initial : final);
      if (href.includes("/pulls/7/files")) {
        fileReads += 1;
        return jsonResponse([
          { filename: "db/migrations/002.sql", additions: 20 },
        ]);
      }
      if (href.includes("?per_page=100")) return jsonResponse([]);
      body = JSON.parse(String(init?.body)).body as string;
      return jsonResponse({ id: 1001 });
    };
    const publisher = new GitHubSummaryReviewPublisher({
      token: "ghs-token",
      reviewState: "complete",
      fetchImpl,
      onWarning: (code) => warnings.push(code),
    });
    const plan = createPlan();
    await publisher.publishReview({
      ...plan,
      target: { ...plan.target, baseSha },
    });
    expect(body).toContain("**Merge risk: Moderate · Level 3 of 5**");
    expect(body).toContain("complete change statistics unavailable");
    expect(body).not.toContain("touches database migrations");
    expect(fileReads).toBe(final ? 1 : 0);
    expect(warnings).toEqual([
      final
        ? "github_pull_request_files_revision_changed"
        : "github_pull_request_files_revision_mismatch",
    ]);
  });

  it.each([false, true])(
    "skips live PR requests without a reviewed base (immutable facts supplied: %s)",
    async (supplied) => {
      let body = "";
      const requests: string[] = [];
      const fetchImpl: typeof fetch = async (url, init) => {
        requests.push(String(url));
        if (init?.method === "GET") return jsonResponse([]);
        body = JSON.parse(String(init?.body)).body as string;
        return jsonResponse({ id: 1001 });
      };
      const publisher = new GitHubSummaryReviewPublisher({
        token: "ghs-token",
        reviewState: "complete",
        fetchImpl,
        changeFacts: supplied
          ? {
              changedFiles: 1,
              changedLines: 2,
              paths: ["db/migrations/001.sql"],
            }
          : undefined,
      });
      const plan = createPlan();
      await publisher.publishReview({
        ...plan,
        target: { ...plan.target, baseSha: undefined },
      });
      expect(requests).toHaveLength(2);
      expect(body.includes("touches database migrations")).toBe(supplied);
      expect(body.includes("complete change statistics unavailable")).toBe(
        !supplied,
      );
    },
  );

  it("updates an existing marker-based summary comment", async () => {
    const methods: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      methods.push(`${init?.method ?? "GET"} ${href}`);
      if (href.endsWith("/repos/owner/repo/issues/7/comments?per_page=100")) {
        return jsonResponse([
          {
            id: 1001,
            body: "<!-- reviewrouter:review:v1 summary -->\nOld",
          },
        ]);
      }
      if (href.endsWith("/pulls/7")) return jsonResponse(revision());
      if (href.includes("/pulls/7/files")) return jsonResponse([]);
      if (href.endsWith("/repos/owner/repo/issues/comments/1001")) {
        return jsonResponse({ id: 1001 });
      }
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;

    const publisher = new GitHubSummaryReviewPublisher({
      token: "ghs-token",
      apiBaseUrl: "https://github.test",
      fetchImpl,
    });

    await publisher.publishReview(createPlan());

    expect(methods).toContain(
      "PATCH https://github.test/repos/owner/repo/issues/comments/1001",
    );
    expect(
      methods.some(
        (method) =>
          method ===
          "POST https://github.test/repos/owner/repo/issues/7/comments",
      ),
    ).toBe(false);
  });

  it("refreshes the GitHub token once after an auth failure and retries the request", async () => {
    const authorizations: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      authorizations.push(readAuthorization(init));
      if (href.endsWith("/repos/owner/repo/issues/7/comments?per_page=100")) {
        return authorizations.length === 1
          ? jsonResponse({ message: "Bad credentials" }, 401)
          : jsonResponse([]);
      }
      if (href.endsWith("/repos/owner/repo/issues/7/comments")) {
        return jsonResponse({ id: 1001 });
      }
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;
    const refreshToken = vi.fn(async () => "ghs-refreshed-token");

    const publisher = new GitHubSummaryReviewPublisher({
      token: "ghs-expired-token",
      tokenRefresh: { refreshToken },
      apiBaseUrl: "https://github.test",
      fetchImpl,
    });

    await publisher.publishReview(createPlan());

    expect(refreshToken).toHaveBeenCalledTimes(1);
    // Comment lookup (401, retry), unavailable revision metadata, then POST.
    expect(authorizations).toEqual([
      "Bearer ghs-expired-token",
      "Bearer ghs-refreshed-token",
      "Bearer ghs-refreshed-token",
      "Bearer ghs-refreshed-token",
    ]);
  });

  it("does not refresh the GitHub token for permission errors", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ message: "Resource not accessible by integration" }, 403),
    ) as unknown as typeof fetch;
    const refreshToken = vi.fn(async () => "ghs-refreshed-token");

    const publisher = new GitHubSummaryReviewPublisher({
      token: "ghs-token",
      tokenRefresh: { refreshToken },
      apiBaseUrl: "https://github.test",
      fetchImpl,
    });

    await expect(publisher.publishReview(createPlan())).rejects.toThrow(
      "github_review_comment_lookup_failed:403",
    );
    expect(refreshToken).not.toHaveBeenCalled();
  });
});

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function readAuthorization(init: RequestInit | undefined): string {
  const headers = init?.headers;
  if (!headers) return "";
  if (headers instanceof Headers) {
    return headers.get("authorization") ?? "";
  }
  if (Array.isArray(headers)) {
    return (
      headers.find(([key]) => key.toLowerCase() === "authorization")?.[1] ?? ""
    );
  }
  const record = headers as Record<string, string | undefined>;
  return String(record.authorization ?? record.Authorization ?? "");
}
