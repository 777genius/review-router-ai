import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatGithubProgressComment,
  githubProgressCommentMarker,
  type ProgressSnapshot,
} from "@reviewrouter/features-review-progress";
import {
  formatReviewProgressComment,
  ReviewProgressGitHubError,
} from "./review-progress-github-gateway";
import { retryMutationData } from "./review-progress-publication-mutation-policy";
import { ReviewProgressPublisher } from "./review-progress-publisher";
import type {
  ClaimedReviewProgress,
  PrismaReviewProgressPublicationStore,
} from "./review-progress-store";

const now = new Date("2026-08-12T12:00:00.000Z");
const targetIssueUrl = "https://api.github.com/repos/acme/rocket/issues/42";

describe("ReviewProgressPublisher", () => {
  afterEach(() => vi.useRealTimers());

  it("takes no new publication claim after shutdown", async () => {
    const stop = new AbortController();
    stop.abort();
    const store = fakeStore(claimed());
    const factory = vi.fn();
    await expect(
      createPublisher(store, factory).runMaintenance({ signal: stop.signal }),
    ).resolves.toEqual({
      claimed: 0,
      published: 0,
      deferred: 0,
      suppressed: 0,
      failed: 0,
    });
    expect(store.claimNext).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
  });

  it("drains an acquired publication across shutdown without claiming another", async () => {
    const stop = new AbortController();
    const store = fakeStore(claimed());
    let release!: () => void;
    let entered!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const mutationEntered = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let operationSignal: AbortSignal | undefined;
    const publisher = createPublisher(store, async (_id, options) => {
      operationSignal = options?.signal;
      return {
        botLogin: "review-router[bot]",
        async request(route, parameters = {}) {
          if (route.includes("/pulls/")) return pull();
          if (route.startsWith("GET")) return { data: [] };
          entered();
          await held;
          return {
            data: {
              id: 77,
              body: parameters.body,
              user: { login: "review-router[bot]" },
              issue_url: targetIssueUrl,
            },
          };
        },
      };
    });
    const pass = publisher.runMaintenance({ signal: stop.signal });
    await mutationEntered;
    stop.abort();
    expect(operationSignal?.aborted).toBe(false);
    expect(store.complete).not.toHaveBeenCalled();
    release();
    await expect(pass).resolves.toMatchObject({
      claimed: 1,
      published: 1,
      failed: 0,
    });
    expect(store.complete).toHaveBeenCalledTimes(1);
    expect(store.claimNext).toHaveBeenCalledTimes(1);
  });

  it("settles a claim acquired while the shutdown signal races the database query", async () => {
    const stop = new AbortController();
    const store = fakeStore(claimed());
    store.claimNext.mockImplementationOnce(async () => {
      stop.abort();
      return claimed();
    });
    const factory = vi.fn(async () => {
      throw new Error("dependency unavailable after claim");
    });
    await expect(
      createPublisher(store, factory).runMaintenance({ signal: stop.signal }),
    ).resolves.toMatchObject({ claimed: 1, failed: 1 });
    expect(factory).toHaveBeenCalledTimes(1);
    expect(store.retry).toHaveBeenCalledTimes(1);
    expect(store.claimNext).toHaveBeenCalledTimes(1);
  });

  it("bounds the whole comment scan and prevents a late read from authorizing a write", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const store = fakeStore(claimed());
    const calls: string[] = [];
    let operationSignal: AbortSignal | undefined;
    const publisher = createPublisher(
      store,
      async (_id, options) => {
        operationSignal = options?.signal;
        return {
          botLogin: "review-router[bot]",
          async request(route, parameters = {}) {
            calls.push(route);
            // Deliberately ignore abort until the current read settles. The
            // publisher must not continue to another page or a mutation.
            await new Promise((resolve) => setTimeout(resolve, 10));
            if (route.includes("/pulls/")) return pull();
            return {
              data: Array.from({ length: 100 }, (_, index) => ({
                id: Number(parameters.page) * 100 + index,
                body: "unrelated",
                user: { login: "other-user" },
                issue_url: targetIssueUrl,
              })),
            };
          },
        };
      },
      { passBudgetMs: 25, maxCommentPages: 20 },
    );
    const pass = publisher.runMaintenance();
    await vi.advanceTimersByTimeAsync(35);
    await expect(pass).resolves.toMatchObject({
      claimed: 1,
      deferred: 1,
      failed: 0,
    });
    expect(operationSignal?.aborted).toBe(true);
    expect(calls).toHaveLength(3);
    expect(calls.every((route) => route.startsWith("GET"))).toBe(true);
    expect(store.complete).not.toHaveBeenCalled();
    expect(store.retry).toHaveBeenCalledTimes(1);
    expect(store.retry).toHaveBeenCalledWith(
      expect.objectContaining({ countFailure: false }),
    );
    expect(store.claimNext).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not start remote IO for a claim whose lease already expired", async () => {
    const publication = claimed();
    const store = fakeStore({
      ...publication,
      claim: { ...publication.claim, claimUntil: new Date(now.getTime() - 1) },
    });
    const factory = vi.fn();
    await expect(
      createPublisher(store, factory).runMaintenance(),
    ).resolves.toMatchObject({ claimed: 1, deferred: 1, failed: 0 });
    expect(factory).not.toHaveBeenCalled();
    expect(store.retry).toHaveBeenCalledTimes(1);
    expect(store.retry).toHaveBeenCalledWith(
      expect.objectContaining({ countFailure: false }),
    );
  });

  it("publishes through the installation and fences completion", async () => {
    const publication = claimed();
    const store = fakeStore(publication);
    const calls: string[] = [];
    const publisher = createPublisher(store, async () => ({
      botLogin: "review-router[bot]",
      request: async (route, parameters = {}) => {
        calls.push(route);
        if (route.includes("/pulls/")) return pull();
        if (route.includes("/comments") && route.startsWith("GET"))
          return { data: [] };
        if (route.startsWith("POST")) {
          expect(parameters.body).toContain(
            "<!-- review-router-live-progress -->",
          );
          expect(parameters.body).toContain(
            "<!-- review-router-live-progress-source run-id=700001 run-attempt=2 -->",
          );
          return {
            data: {
              id: 77,
              body: parameters.body,
              user: { login: "review-router[bot]" },
              issue_url: targetIssueUrl,
            },
          };
        }
        throw new Error(`unexpected:${route}`);
      },
    }));

    await expect(publisher.runMaintenance()).resolves.toEqual({
      claimed: 1,
      published: 1,
      deferred: 0,
      suppressed: 0,
      failed: 0,
    });
    expect(calls).toEqual([
      "GET /repos/{owner}/{repo}/pulls/{pull_number}",
      "GET /repos/{owner}/{repo}/issues/{issue_number}/comments",
      "GET /repos/{owner}/{repo}/issues/{issue_number}/comments",
      "GET /repos/{owner}/{repo}/pulls/{pull_number}",
      "POST /repos/{owner}/{repo}/issues/{issue_number}/comments",
    ]);
    expect(store.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        publication,
        commentId: 77n,
        bodyHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    );
  });

  it.each([
    // An earlier notice is reused in place, so a retry adds no new comment.
    ["failed", ["PATCH", "PATCH", "DELETE 77"]],
    ["complete", ["DELETE 5", "PATCH", "DELETE 77"]],
  ] as const)(
    "removes the progress comment of a %s review and keeps one outcome",
    async (terminal, expectedMutations) => {
      const publication = claimed({
        ...progressSnapshot(),
        phase: "terminal",
        terminal,
        counts: {
          ...progressSnapshot().counts,
          ...(terminal === "complete"
            ? { requiredCompleted: 2, completed: 2, running: 0 }
            : {}),
        },
      });
      const store = fakeStore({ ...publication, commentId: 77n });
      const github = inMemoryComments([
        { id: 5, body: "old notice\n<!-- review-router-review-outcome -->" },
        { id: 77, body: "running\n<!-- review-router-live-progress -->" },
      ]);
      const publisher = createPublisher(store, async () => ({
        botLogin: "review-router[bot]",
        request: github.request,
      }));

      await expect(publisher.runMaintenance()).resolves.toMatchObject({
        published: 1,
        failed: 0,
      });
      expect(github.mutations).toEqual(expectedMutations);
      expect(store.complete).toHaveBeenCalledWith(
        expect.objectContaining({ commentId: null, bodyHash: null }),
      );
      const remaining = github.bodies();
      expect(
        remaining.some((body) => body.includes("review-router-live-progress")),
      ).toBe(false);
      if (terminal === "failed") {
        expect(remaining).toEqual([
          expect.stringContaining("## Review failed"),
        ]);
      } else {
        expect(remaining).toEqual([]);
      }
    },
  );

  it("continues maintenance after an unavailable candidate was deferred", async () => {
    const publication = claimed();
    const store = fakeStore(publication);
    store.claimNext.mockReset();
    store.claimNext
      .mockResolvedValueOnce({ deferred: true })
      .mockResolvedValueOnce(publication);
    const publisher = createPublisher(store, async () => ({
      botLogin: "review-router[bot]",
      request: async (route, parameters = {}) => {
        if (route.includes("/pulls/")) return pull();
        if (route.startsWith("GET")) return { data: [] };
        if (route.startsWith("POST")) {
          return {
            data: {
              id: 77,
              body: parameters.body,
              user: { login: "review-router[bot]" },
              issue_url: targetIssueUrl,
            },
          };
        }
        throw new Error(`unexpected:${route}`);
      },
    }));

    await expect(publisher.runMaintenance()).resolves.toEqual({
      claimed: 1,
      published: 1,
      deferred: 1,
      suppressed: 0,
      failed: 0,
    });
    expect(store.claimNext).toHaveBeenCalledTimes(2);
    expect(store.complete).toHaveBeenCalledOnce();
  });

  it("updates a known comment through the installation gateway", async () => {
    const publication = { ...claimed(), commentId: 77n };
    const store = fakeStore(publication);
    const routes: string[] = [];
    const publisher = createPublisher(store, async (installationId) => {
      expect(installationId).toBe(9n);
      return {
        botLogin: "review-router[bot]",
        request: async (route, parameters = {}) => {
          routes.push(route);
          if (route.includes("/pulls/")) return pull();
          if (
            route === "GET /repos/{owner}/{repo}/issues/comments/{comment_id}"
          ) {
            return {
              data: {
                id: 77,
                body: "<!-- review-router-live-progress -->",
                user: { login: "review-router[bot]" },
                issue_url: targetIssueUrl,
              },
            };
          }
          if (route.startsWith("GET")) {
            return {
              data: [
                {
                  id: 77,
                  body: "<!-- review-router-live-progress -->",
                  user: { login: "review-router[bot]" },
                  issue_url: targetIssueUrl,
                },
              ],
            };
          }
          if (route.startsWith("PATCH")) {
            expect(parameters.comment_id).toBe(77);
            expect(parameters.body).toContain(
              "<!-- review-router-live-progress -->",
            );
            return {
              data: {
                id: 77,
                body: parameters.body,
                user: { login: "review-router[bot]" },
                issue_url: targetIssueUrl,
              },
            };
          }
          throw new Error(`unexpected:${route}`);
        },
      };
    });

    await expect(publisher.runMaintenance()).resolves.toEqual({
      claimed: 1,
      published: 1,
      deferred: 0,
      suppressed: 0,
      failed: 0,
    });
    expect(routes).toEqual([
      "GET /repos/{owner}/{repo}/pulls/{pull_number}",
      "GET /repos/{owner}/{repo}/issues/{issue_number}/comments",
      "GET /repos/{owner}/{repo}/issues/comments/{comment_id}",
      "GET /repos/{owner}/{repo}/pulls/{pull_number}",
      "PATCH /repos/{owner}/{repo}/issues/comments/{comment_id}",
    ]);
    expect(store.complete).toHaveBeenCalledWith(
      expect.objectContaining({ publication, commentId: 77n }),
    );
  });

  it("does not report a stale fenced completion as published", async () => {
    const store = fakeStore(claimed());
    store.complete.mockResolvedValue(false);
    const publisher = createPublisher(store, async () => ({
      botLogin: "review-router[bot]",
      request: async (route, parameters = {}) => {
        if (route.includes("/pulls/")) return pull();
        if (route.startsWith("GET")) return { data: [] };
        if (route.startsWith("POST")) {
          return {
            data: {
              id: 77,
              body: parameters.body,
              user: { login: "review-router[bot]" },
              issue_url: targetIssueUrl,
            },
          };
        }
        throw new Error(`unexpected:${route}`);
      },
    }));

    await expect(publisher.runMaintenance()).resolves.toEqual({
      claimed: 1,
      published: 0,
      deferred: 1,
      suppressed: 0,
      failed: 0,
    });
    expect(store.complete).toHaveBeenCalledOnce();
    expect(store.retry).not.toHaveBeenCalled();
    expect(store.suppress).not.toHaveBeenCalled();
  });

  it("defers without touching GitHub when the installation budget is busy", async () => {
    const publication = claimed();
    const store = fakeStore(publication);
    const retryAt = new Date(now.getTime() + 2_000);
    store.reserveInstallationMutation = vi.fn(async () => ({
      allowed: false as const,
      retryAt,
    })) as typeof store.reserveInstallationMutation;
    const factory = vi.fn();

    await expect(
      createPublisher(store, factory).runMaintenance(),
    ).resolves.toMatchObject({
      claimed: 1,
      deferred: 1,
      published: 0,
    });
    expect(factory).not.toHaveBeenCalled();
    expect(store.retry).toHaveBeenCalledWith(
      expect.objectContaining({
        publication,
        safeCode: "review_progress_installation_budget_wait",
        retryAt,
        now,
        maxFailures: 3,
        countFailure: false,
      }),
    );
    expect(store.complete).not.toHaveBeenCalled();
    expect(store.suppress).not.toHaveBeenCalled();
    expect(store.releaseOwnStaleNoWriteClaim).not.toHaveBeenCalled();
  });

  it("releases only its own stale claim after a no-write budget deferral", async () => {
    const publication = claimed();
    const store = fakeStore(publication);
    const retryAt = new Date(now.getTime() + 2_000);
    store.retry.mockResolvedValue("stale");
    store.reserveInstallationMutation = vi.fn(async () => ({
      allowed: false as const,
      retryAt,
    })) as typeof store.reserveInstallationMutation;
    const factory = vi.fn();

    await expect(
      createPublisher(store, factory).runMaintenance(),
    ).resolves.toEqual({
      claimed: 1,
      published: 0,
      deferred: 1,
      suppressed: 0,
      failed: 0,
    });
    expect(factory).not.toHaveBeenCalled();
    expect(store.retry).toHaveBeenCalledOnce();
    expect(store.releaseOwnStaleNoWriteClaim).toHaveBeenCalledOnce();
    expect(store.releaseOwnStaleNoWriteClaim).toHaveBeenCalledWith(
      publication,
      now,
    );
    expect(store.requeueAfterClaimLoss).not.toHaveBeenCalled();
  });

  it("suppresses a corrupt durable snapshot without affecting the review", async () => {
    const publication = { ...claimed(), snapshot: { schemaVersion: 9 } };
    const store = fakeStore(publication);

    await expect(
      createPublisher(store, vi.fn()).runMaintenance(),
    ).resolves.toMatchObject({
      claimed: 1,
      suppressed: 1,
      failed: 0,
    });
    expect(store.suppress).toHaveBeenCalledWith(
      expect.objectContaining({
        safeCode: "review_progress_snapshot_invalid",
      }),
    );
  });

  it("suppresses negative valid coverage counts before GitHub access", async () => {
    const publication = claimed({
      ...progressSnapshot(),
      fileCoverage: {
        valid: true,
        total: 1,
        covered: -1,
        uncovered: 0,
        excluded: 0,
      },
    });
    const store = fakeStore(publication);
    const factory = vi.fn();

    await expect(
      createPublisher(store, factory).runMaintenance(),
    ).resolves.toEqual({
      claimed: 1,
      published: 0,
      deferred: 0,
      suppressed: 1,
      failed: 0,
    });
    expect(store.reserveInstallationMutation).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
  });

  it("defers a corrupt snapshot when stale-claim suppression is fenced out", async () => {
    const publication = { ...claimed(), snapshot: { schemaVersion: 9 } };
    const store = fakeStore(publication);
    store.suppress.mockResolvedValue(false);
    const factory = vi.fn();

    await expect(
      createPublisher(store, factory).runMaintenance(),
    ).resolves.toEqual({
      claimed: 1,
      published: 0,
      deferred: 1,
      suppressed: 0,
      failed: 0,
    });
    expect(store.suppress).toHaveBeenCalledWith(
      expect.objectContaining({
        publication,
        safeCode: "review_progress_snapshot_invalid",
      }),
    );
    expect(factory).not.toHaveBeenCalled();
    expect(store.retry).not.toHaveBeenCalled();
  });

  it("publishes a legacy v1 snapshot without a source marker", async () => {
    const legacySnapshot = { ...progressSnapshot() };
    delete legacySnapshot.sourceIdentity;
    const publication = claimed(legacySnapshot);
    const store = fakeStore(publication);
    const bodies: string[] = [];
    const publisher = createPublisher(store, async () => ({
      botLogin: "review-router[bot]",
      request: async (route, parameters = {}) => {
        if (route.includes("/pulls/")) return pull();
        if (route.startsWith("GET")) return { data: [] };
        bodies.push(String(parameters.body));
        return {
          data: {
            id: 77,
            body: parameters.body,
            user: { login: "review-router[bot]" },
            issue_url: targetIssueUrl,
          },
        };
      },
    }));
    await expect(publisher.runMaintenance()).resolves.toMatchObject({
      published: 1,
      suppressed: 0,
    });
    expect(bodies[0]).not.toContain("review-router-live-progress-source");
  });

  it("suppresses a malformed source identity", async () => {
    const publication = claimed({
      ...progressSnapshot(),
      sourceIdentity: { sourceRunId: "700001 -->", sourceRunAttempt: "2" },
    });
    const store = fakeStore(publication);
    const factory = vi.fn();
    await expect(
      createPublisher(store, factory).runMaintenance(),
    ).resolves.toMatchObject({ suppressed: 1, published: 0 });
    expect(factory).not.toHaveBeenCalled();
  });

  it("coalesces 72 durable events into one latest-version GitHub mutation", async () => {
    const publication = { ...claimed(), desiredVersion: 72n };
    const store = fakeStore(publication);
    const post = vi.fn(
      async (
        _route: string,
        parameters: Readonly<Record<string, unknown>> = {},
      ) => ({
        data: {
          id: 77,
          body: parameters.body,
          user: { login: "review-router[bot]" },
          issue_url: targetIssueUrl,
        },
      }),
    );
    const publisher = createPublisher(store, async () => ({
      botLogin: "review-router[bot]",
      request: async (route, parameters = {}) => {
        if (route.includes("/pulls/")) return pull();
        if (route.startsWith("GET")) return { data: [] };
        return post(route, parameters);
      },
    }));

    await publisher.runMaintenance();

    expect(post).toHaveBeenCalledTimes(1);
    expect(store.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        publication: expect.objectContaining({ desiredVersion: 72n }),
      }),
    );
  });

  it("defers completion while marked duplicates remain for cleanup", async () => {
    const publication = claimed();
    const store = fakeStore(publication);
    const comment = {
      body: "<!-- review-router-live-progress -->",
      user: { login: "review-router[bot]" },
      issue_url: targetIssueUrl,
    };
    const firstComment = { ...comment, id: 77 };
    const secondComment = { ...comment, id: 78 };
    const publisher = createPublisher(store, async () => ({
      botLogin: "review-router[bot]",
      request: async (route, parameters = {}) => {
        if (route.includes("/pulls/")) return pull();
        if (
          route === "GET /repos/{owner}/{repo}/issues/comments/{comment_id}"
        ) {
          return { data: firstComment };
        }
        if (route.startsWith("GET")) {
          return { data: [firstComment, secondComment] };
        }
        if (route.startsWith("PATCH")) {
          return {
            data: {
              id: 77,
              body: parameters.body,
              user: { login: "review-router[bot]" },
              issue_url: targetIssueUrl,
            },
          };
        }
        throw new Error(`unexpected:${route}`);
      },
    }));

    await expect(publisher.runMaintenance()).resolves.toEqual({
      claimed: 1,
      published: 0,
      deferred: 1,
      suppressed: 0,
      failed: 0,
    });
    expect(store.complete).not.toHaveBeenCalled();
    expect(store.retry).toHaveBeenCalledWith(
      expect.objectContaining({
        publication,
        safeCode: "review_progress_duplicate_cleanup_pending",
        retryAt: new Date(now.getTime() + 1_000),
        resetFailureCount: true,
        maxFailures: 3,
      }),
    );
  });

  it("requeues a stale PATCH while keeping duplicate cleanup pending", async () => {
    const publication = { ...claimed(), commentId: 77n };
    const store = fakeStore(publication);
    store.retry.mockResolvedValue("stale");
    const comment = {
      body: "<!-- review-router-live-progress -->",
      user: { login: "review-router[bot]" },
      issue_url: targetIssueUrl,
    };
    const publisher = createPublisher(store, async () => ({
      botLogin: "review-router[bot]",
      request: async (route, parameters = {}) => {
        if (route.includes("/pulls/")) return pull();
        if (
          route === "GET /repos/{owner}/{repo}/issues/comments/{comment_id}"
        ) {
          return { data: { ...comment, id: 77 } };
        }
        if (route.startsWith("GET")) {
          return {
            data: [
              { ...comment, id: 77 },
              { ...comment, id: 78 },
            ],
          };
        }
        if (route.startsWith("PATCH")) {
          return {
            data: {
              id: 77,
              body: parameters.body,
              user: { login: "review-router[bot]" },
              issue_url: targetIssueUrl,
            },
          };
        }
        throw new Error(`unexpected:${route}`);
      },
    }));

    await expect(publisher.runMaintenance()).resolves.toEqual({
      claimed: 1,
      published: 0,
      deferred: 1,
      suppressed: 0,
      failed: 0,
    });
    expect(store.retry).toHaveBeenCalledWith(
      expect.objectContaining({
        publication,
        safeCode: "review_progress_duplicate_cleanup_pending",
        resetFailureCount: true,
      }),
    );
    expect(store.requeueAfterClaimLoss).toHaveBeenCalledWith({
      scope: publication.scope,
      now,
    });
    expect(store.complete).not.toHaveBeenCalled();
    expect(store.suppress).not.toHaveBeenCalled();
  });

  it("keeps a newer claim intact after stale duplicate-only deletion", async () => {
    const publication = { ...claimed(), commentId: 77n };
    const store = fakeStore(publication);
    store.retry.mockResolvedValue("stale");
    const canonicalBody = formatReviewProgressComment(
      formatGithubProgressComment(progressSnapshot()),
      githubProgressCommentMarker,
    );
    const comment = {
      body: canonicalBody,
      user: { login: "review-router[bot]" },
      issue_url: targetIssueUrl,
    };
    const deletedIds: number[] = [];
    const publisher = createPublisher(store, async () => ({
      botLogin: "review-router[bot]",
      request: async (route, parameters = {}) => {
        if (route.includes("/pulls/")) return pull();
        const known = testKnownComment(route, parameters, canonicalBody);
        if (known) return known;
        if (route.startsWith("GET")) {
          return {
            data: [
              { ...comment, id: 77 },
              { ...comment, id: 78 },
              { ...comment, id: 79 },
            ],
          };
        }
        if (route.startsWith("DELETE")) {
          deletedIds.push(Number(parameters.comment_id));
          return { data: {} };
        }
        throw new Error(`unexpected:${route}`);
      },
    }));

    await expect(publisher.runMaintenance()).resolves.toEqual({
      claimed: 1,
      published: 0,
      deferred: 1,
      suppressed: 0,
      failed: 0,
    });
    expect(deletedIds).toEqual([78]);
    expect(store.retry).toHaveBeenCalledWith(
      expect.objectContaining({
        publication,
        safeCode: "review_progress_duplicate_cleanup_pending",
        resetFailureCount: true,
      }),
    );
    expect(store.complete).not.toHaveBeenCalled();
    expect(store.requeueAfterClaimLoss).toHaveBeenCalledOnce();
    expect(store.requeueAfterClaimLoss).toHaveBeenCalledWith({
      scope: publication.scope,
      now,
    });
  });

  it.each([{ retryRejects: false }, { retryRejects: true }])(
    "repairs a completed duplicate DELETE when settlement fails and retry rejects=$retryRejects",
    async ({ retryRejects }) => {
      const publication = { ...claimed(), commentId: 77n };
      const store = fakeStore(publication);
      store.complete.mockRejectedValueOnce(new Error("settlement_unavailable"));
      if (retryRejects) {
        store.retry.mockRejectedValueOnce(new Error("retry_unavailable"));
      } else {
        store.retry.mockResolvedValue("stale");
      }
      const body = formatReviewProgressComment(
        formatGithubProgressComment(progressSnapshot()),
        githubProgressCommentMarker,
      );
      const deletes: number[] = [];
      const publisher = createPublisher(store, async () => ({
        botLogin: "review-router[bot]",
        request: async (route, parameters = {}) => {
          if (route.includes("/pulls/")) return pull();
          const known = testKnownComment(route, parameters, body);
          if (known) return known;
          if (route.startsWith("GET")) {
            return {
              data: [77, 78].map((id) => ({
                id,
                body,
                user: { login: "review-router[bot]" },
                issue_url: targetIssueUrl,
              })),
            };
          }
          if (route.startsWith("DELETE")) {
            deletes.push(Number(parameters.comment_id));
            return { data: {} };
          }
          throw new Error(`unexpected:${route}`);
        },
      }));

      if (retryRejects) {
        await expect(publisher.runMaintenance()).rejects.toThrow(
          "retry_unavailable",
        );
      } else {
        await expect(publisher.runMaintenance()).resolves.toMatchObject({
          claimed: 1,
          deferred: 1,
          published: 0,
        });
      }
      expect(deletes).toEqual([78]);
      expect(store.complete).toHaveBeenCalledOnce();
      expect(store.retry).toHaveBeenCalledOnce();
      expect(store.requeueAfterClaimLoss).toHaveBeenCalledOnce();
      expect(store.requeueAfterClaimLoss).toHaveBeenCalledWith({
        scope: publication.scope,
        now,
        retryAt: expect.any(Date),
      });
    },
  );

  it.each([{ retryRejects: false }, { retryRejects: true }])(
    "repairs an ambiguous duplicate DELETE when retry rejects=$retryRejects",
    async ({ retryRejects }) => {
      const publication = { ...claimed(), commentId: 77n };
      const store = fakeStore(publication);
      if (retryRejects) {
        store.retry.mockRejectedValueOnce(new Error("retry_unavailable"));
      } else {
        store.retry.mockResolvedValue("stale");
      }
      const body = formatReviewProgressComment(
        formatGithubProgressComment(progressSnapshot()),
        githubProgressCommentMarker,
      );
      const deletes: number[] = [];
      const publisher = createPublisher(store, async () => ({
        botLogin: "review-router[bot]",
        request: async (route, parameters = {}) => {
          if (route.includes("/pulls/")) return pull();
          const known = testKnownComment(route, parameters, body);
          if (known) return known;
          if (route.startsWith("GET")) {
            return {
              data: [77, 78].map((id) => ({
                id,
                body,
                user: { login: "review-router[bot]" },
                issue_url: targetIssueUrl,
              })),
            };
          }
          if (route.startsWith("DELETE")) {
            deletes.push(Number(parameters.comment_id));
            throw new Error("ambiguous_delete_outcome");
          }
          throw new Error(`unexpected:${route}`);
        },
      }));

      if (retryRejects) {
        await expect(publisher.runMaintenance()).rejects.toThrow(
          "retry_unavailable",
        );
      } else {
        await expect(publisher.runMaintenance()).resolves.toMatchObject({
          claimed: 1,
          deferred: 1,
          published: 0,
        });
      }
      expect(deletes).toEqual([78]);
      expect(store.complete).not.toHaveBeenCalled();
      expect(store.retry).toHaveBeenCalledWith(
        expect.objectContaining({
          publication,
          safeCode: "review_progress_ambiguous_mutation",
        }),
      );
      expect(store.requeueAfterClaimLoss).toHaveBeenCalledOnce();
      expect(store.requeueAfterClaimLoss).toHaveBeenCalledWith({
        scope: publication.scope,
        now,
        retryAt: expect.any(Date),
      });
    },
  );

  it.each(["missing", "malformed"] as const)(
    "repairs a confirmed duplicate DELETE after %s canonical verification",
    async (verification) => {
      const publication = { ...claimed(), commentId: 77n };
      const store = fakeStore(publication);
      store.retry.mockResolvedValue("stale");
      const body = formatReviewProgressComment(
        formatGithubProgressComment(progressSnapshot()),
        githubProgressCommentMarker,
      );
      const deletes: number[] = [];
      const publisher = createPublisher(store, async () => ({
        botLogin: "review-router[bot]",
        request: async (route, parameters = {}) => {
          if (route.includes("/pulls/")) return pull();
          const known = testKnownComment(route, parameters, body);
          if (known) {
            if (deletes.length === 0) return known;
            if (verification === "missing") throw { status: 404 };
            return { data: null };
          }
          if (route.startsWith("GET")) {
            return {
              data: [77, 78].map((id) => ({
                id,
                body,
                user: { login: "review-router[bot]" },
                issue_url: targetIssueUrl,
              })),
            };
          }
          if (route.startsWith("DELETE")) {
            deletes.push(Number(parameters.comment_id));
            return { data: undefined };
          }
          throw new Error(`unexpected:${route}`);
        },
      }));

      await expect(publisher.runMaintenance()).resolves.toMatchObject({
        claimed: 1,
        deferred: 1,
        published: 0,
      });
      expect(deletes).toEqual([78]);
      expect(store.complete).not.toHaveBeenCalled();
      expect(store.suppress).not.toHaveBeenCalled();
      expect(store.requeueAfterClaimLoss).toHaveBeenCalledOnce();
      if (verification === "missing") {
        expect(store.retry).toHaveBeenCalledWith(
          expect.objectContaining({
            safeCode: "review_progress_pagination_inconclusive",
            countFailure: false,
          }),
        );
      } else {
        expect(store.retry).not.toHaveBeenCalled();
      }
    },
  );

  it.each([
    { operation: "duplicate_deleted", hasDuplicate: true },
    { operation: "unchanged", hasDuplicate: false },
  ])("fences stale $operation settlements", async ({ hasDuplicate }) => {
    const publication = { ...claimed(), commentId: 77n };
    const store = fakeStore(publication);
    store.complete.mockResolvedValue(false);
    const canonicalBody = formatReviewProgressComment(
      formatGithubProgressComment(progressSnapshot()),
      githubProgressCommentMarker,
    );
    const comment = {
      body: canonicalBody,
      user: { login: "review-router[bot]" },
      issue_url: targetIssueUrl,
    };
    const deletedIds: number[] = [];
    const publisher = createPublisher(store, async () => ({
      botLogin: "review-router[bot]",
      request: async (route, parameters = {}) => {
        if (route.includes("/pulls/")) return pull();
        const known = testKnownComment(route, parameters, canonicalBody);
        if (known) return known;
        if (route.startsWith("GET")) {
          return {
            data: [
              { ...comment, id: 77 },
              ...(hasDuplicate ? [{ ...comment, id: 78 }] : []),
            ],
          };
        }
        if (route.startsWith("DELETE")) {
          deletedIds.push(Number(parameters.comment_id));
          return { data: {} };
        }
        throw new Error(`unexpected:${route}`);
      },
    }));

    await expect(publisher.runMaintenance()).resolves.toMatchObject({
      claimed: 1,
      published: 0,
      deferred: 1,
      failed: 0,
    });
    expect(deletedIds).toEqual(hasDuplicate ? [78] : []);
    expect(store.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        publication,
        commentId: 77n,
        repairOnFenceLoss: hasDuplicate,
      }),
    );
    expect(store.retry).not.toHaveBeenCalled();
  });

  it("backs off capped scans for an hour without exhausting retries", async () => {
    const publication = { ...claimed(), failureCount: 2 };
    const store = fakeStore(publication);
    const pages: number[] = [];
    const publisher = createPublisher(store, async () => ({
      botLogin: "review-router[bot]",
      request: async (route, parameters = {}) => {
        if (route.includes("/pulls/")) return pull();
        if (
          route === "GET /repos/{owner}/{repo}/issues/{issue_number}/comments"
        ) {
          const page = Number(parameters.page);
          pages.push(page);
          return {
            data: Array.from({ length: 100 }, (_, index) => ({
              id: page * 100 + index,
              body: "unrelated",
              user: { login: "someone-else" },
            })),
          };
        }
        throw new Error(`unexpected:${route}`);
      },
    }));

    await expect(publisher.runMaintenance()).resolves.toEqual({
      claimed: 1,
      published: 0,
      deferred: 1,
      suppressed: 0,
      failed: 0,
    });
    expect(pages).toEqual([1, 2, 1, 2]);
    expect(store.retry).toHaveBeenCalledWith(
      expect.objectContaining({
        publication,
        safeCode: "review_progress_pagination_inconclusive",
        retryAt: new Date(now.getTime() + 60 * 60_000),
        countFailure: false,
        maxFailures: 3,
      }),
    );
    expect(store.complete).not.toHaveBeenCalled();
    expect(store.suppress).not.toHaveBeenCalled();
  });

  it.each(["rate_limited"] as const)(
    "retains %s retry policy after an ambiguous PATCH reconciliation",
    async (kind) => {
      const publication = { ...claimed(), commentId: 77n, failureCount: 2 };
      const store = fakeStore(publication);
      store.retry.mockImplementationOnce(async (input) => {
        const mutation = retryMutationData(input);
        expect(mutation.reachesLimit).toBe(false);
        expect(mutation.data).not.toHaveProperty("publishedVersion");
        expect(mutation.data).not.toHaveProperty("failureCount");
        return "retried";
      });
      let commentReads = 0;
      const publisher = createPublisher(store, async () => ({
        botLogin: "review-router[bot]",
        request: async (route) => {
          if (route.includes("/pulls/")) return pull();
          if (
            route === "GET /repos/{owner}/{repo}/issues/{issue_number}/comments"
          ) {
            commentReads += 1;
            if (commentReads === 1) {
              return {
                data: [
                  {
                    id: 77,
                    body: "<!-- review-router-live-progress -->",
                    user: { login: "review-router[bot]" },
                    issue_url: targetIssueUrl,
                  },
                ],
              };
            }
            throw {
              status: 403,
              response: { headers: { "retry-after": "60" } },
            };
          }
          if (
            route === "GET /repos/{owner}/{repo}/issues/comments/{comment_id}"
          ) {
            return {
              data: {
                id: 77,
                body: "<!-- review-router-live-progress -->",
                user: { login: "review-router[bot]" },
                issue_url: targetIssueUrl,
              },
            };
          }
          if (route.startsWith("PATCH")) {
            throw new Error("transport_outcome_unknown");
          }
          throw new Error(`unexpected:${route}`);
        },
      }));
      const outcome = await publisher.runMaintenance();
      expect(outcome).toEqual({
        claimed: 1,
        published: 0,
        deferred: 1,
        suppressed: 0,
        failed: 0,
      });
      expect(commentReads).toBe(2);
      expect(store.retry).toHaveBeenCalledWith(
        expect.objectContaining({
          publication,
          safeCode: `review_progress_${kind}`,
          countFailure: false,
          installationCooldownUntil: expect.any(Date),
          retryAt: expect.any(Date),
          maxFailures: 3,
        }),
      );
      expect(store.complete).not.toHaveBeenCalled();
      expect(store.suppress).not.toHaveBeenCalled();
    },
  );

  it("keeps a short uncounted retry for an unconfirmed PATCH on a busy PR", async () => {
    const publication = { ...claimed(), commentId: 77n, failureCount: 2 };
    const store = fakeStore(publication);
    const oldComment = {
      id: 77,
      body: "<!-- review-router-live-progress -->",
      user: { login: "review-router[bot]" },
      issue_url: "https://api.github.com/repos/acme/rocket/issues/42",
    };
    let commentReads = 0;
    let patchAttempts = 0;
    const publisher = createPublisher(store, async () => ({
      botLogin: "review-router[bot]",
      request: async (route, parameters = {}) => {
        if (route.includes("/pulls/")) return pull();
        if (
          route === "GET /repos/{owner}/{repo}/issues/{issue_number}/comments"
        ) {
          commentReads += 1;
          if (commentReads === 1) return { data: [oldComment] };
          const page = Number(parameters.page);
          return {
            data: Array.from({ length: 100 }, (_, index) => ({
              id: (page - 1) * 100 + index + 1,
              body: "unrelated",
              user: { login: "other" },
            })),
          };
        }
        if (
          route === "GET /repos/{owner}/{repo}/issues/comments/{comment_id}"
        ) {
          return { data: oldComment };
        }
        if (route.startsWith("PATCH")) {
          patchAttempts += 1;
          throw new Error("transport_outcome_unknown");
        }
        throw new Error(`unexpected:${route}`);
      },
    }));

    await expect(publisher.runMaintenance()).resolves.toMatchObject({
      claimed: 1,
      deferred: 1,
      failed: 0,
    });
    expect(patchAttempts).toBe(1);
    const retry = store.retry.mock.calls[0]?.[0];
    expect(retry).toMatchObject({
      safeCode: "review_progress_ambiguous_mutation",
      countFailure: false,
    });
    expect(retry!.retryAt.getTime()).toBeLessThan(now.getTime() + 10_000);
  });

  it.each([
    { commentId: 77n, retryRejects: false },
    { commentId: null, retryRejects: false },
    { commentId: 77n, retryRejects: true },
    { commentId: null, retryRejects: true },
  ])(
    "repairs ambiguous PATCH ID $commentId when retry rejects=$retryRejects",
    async ({ commentId, retryRejects }) => {
      const publication = { ...claimed(), commentId };
      const store = fakeStore(publication);
      if (retryRejects) {
        store.retry.mockRejectedValueOnce(new Error("retry_unavailable"));
      } else {
        store.retry.mockResolvedValue("stale");
      }
      store.complete.mockResolvedValue(false);
      let commentReads = 0;
      const publisher = createPublisher(store, async () => ({
        botLogin: "review-router[bot]",
        request: async (route) => {
          if (route.includes("/pulls/")) return pull();
          if (
            route === "GET /repos/{owner}/{repo}/issues/{issue_number}/comments"
          ) {
            commentReads += 1;
            if (commentReads > 1) return { data: [] };
            return {
              data: [
                {
                  id: 77,
                  body: "<!-- review-router-live-progress -->",
                  user: { login: "review-router[bot]" },
                  issue_url: targetIssueUrl,
                },
              ],
            };
          }
          if (
            route === "GET /repos/{owner}/{repo}/issues/comments/{comment_id}"
          ) {
            return {
              data: {
                id: 77,
                body: "<!-- review-router-live-progress -->",
                user: { login: "review-router[bot]" },
                issue_url: targetIssueUrl,
              },
            };
          }
          if (route.startsWith("PATCH")) {
            throw new Error("transport_outcome_unknown");
          }
          throw new Error(`unexpected:${route}`);
        },
      }));

      if (retryRejects) {
        await expect(publisher.runMaintenance()).rejects.toThrow(
          "retry_unavailable",
        );
      } else {
        await expect(publisher.runMaintenance()).resolves.toEqual({
          claimed: 1,
          published: 0,
          deferred: 1,
          suppressed: 0,
          failed: 0,
        });
      }
      // Initial scan, empty reconciliation scan, terminal recheck.
      expect(commentReads).toBe(3);
      expect(store.retry).toHaveBeenCalledWith(
        expect.objectContaining({
          publication,
          safeCode: "review_progress_ambiguous_mutation",
        }),
      );
      expect(store.complete).not.toHaveBeenCalled();
      expect(store.requeueAfterClaimLoss).toHaveBeenCalledOnce();
      // The repair keeps the retry deadline that the stale retry dropped.
      expect(store.requeueAfterClaimLoss).toHaveBeenCalledWith({
        scope: publication.scope,
        now,
        retryAt: store.retry.mock.calls[0]![0].retryAt,
      });
    },
  );

  it.each([
    { commentId: 77n, retryRejects: false },
    { commentId: null, retryRejects: false },
    { commentId: 77n, retryRejects: true },
    { commentId: null, retryRejects: true },
  ])(
    "repairs successful write ID $commentId when retry rejects=$retryRejects",
    async ({ commentId, retryRejects }) => {
      const publication = { ...claimed(), commentId };
      const store = fakeStore(publication);
      store.complete.mockRejectedValueOnce(new Error("settlement_unavailable"));
      if (retryRejects) {
        store.retry.mockRejectedValueOnce(new Error("retry_unavailable"));
      } else {
        store.retry.mockResolvedValue("stale");
      }
      const publisher = createPublisher(store, async () => ({
        botLogin: "review-router[bot]",
        request: async (route, parameters = {}) => {
          if (route.includes("/pulls/")) return pull();
          if (
            route === "GET /repos/{owner}/{repo}/issues/comments/{comment_id}"
          ) {
            return {
              data: {
                id: 77,
                body: "<!-- review-router-live-progress -->",
                user: { login: "review-router[bot]" },
                issue_url: targetIssueUrl,
              },
            };
          }
          if (route.startsWith("GET")) {
            return {
              data:
                commentId === null
                  ? []
                  : [
                      {
                        id: 77,
                        body: "<!-- review-router-live-progress -->",
                        user: { login: "review-router[bot]" },
                        issue_url: targetIssueUrl,
                      },
                    ],
            };
          }
          if (route.startsWith("PATCH") || route.startsWith("POST")) {
            return {
              data: {
                id: 77,
                body: parameters.body,
                user: { login: "review-router[bot]" },
                issue_url: targetIssueUrl,
              },
            };
          }
          throw new Error(`unexpected:${route}`);
        },
      }));

      if (retryRejects) {
        await expect(publisher.runMaintenance()).rejects.toThrow(
          "retry_unavailable",
        );
      } else {
        await expect(publisher.runMaintenance()).resolves.toEqual({
          claimed: 1,
          published: 0,
          deferred: 1,
          suppressed: 0,
          failed: 0,
        });
      }
      expect(store.complete).toHaveBeenCalledOnce();
      expect(store.retry).toHaveBeenCalledOnce();
      expect(store.requeueAfterClaimLoss).toHaveBeenCalledWith({
        scope: publication.scope,
        now,
        retryAt: expect.any(Date),
      });
    },
  );

  it("preserves retry and claim-repair failures after a landed write", async () => {
    const publication = claimed();
    const store = fakeStore(publication);
    const retryError = new Error("retry_unavailable");
    const repairError = new Error("repair_unavailable");
    store.complete.mockRejectedValueOnce(new Error("settlement_unavailable"));
    store.retry.mockRejectedValueOnce(retryError);
    store.requeueAfterClaimLoss.mockRejectedValueOnce(repairError);
    const publisher = createPublisher(store, async () => ({
      botLogin: "review-router[bot]",
      request: async (route, parameters = {}) => {
        if (route.includes("/pulls/")) return pull();
        if (route.startsWith("GET")) return { data: [] };
        if (route.startsWith("POST")) {
          return {
            data: {
              id: 77,
              body: parameters.body,
              user: { login: "review-router[bot]" },
              issue_url: targetIssueUrl,
            },
          };
        }
        throw new Error(`unexpected:${route}`);
      },
    }));

    const run = publisher.runMaintenance();
    const error = await run.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AggregateError);
    expect((error as AggregateError).errors).toEqual([retryError, repairError]);
    expect((error as AggregateError).cause).toBe(repairError);
    expect(store.requeueAfterClaimLoss).toHaveBeenCalledWith({
      scope: publication.scope,
      now,
      retryAt: expect.any(Date),
    });
  });

  it("does not requeue failed bookkeeping before any GitHub write", async () => {
    const store = fakeStore(claimed());
    store.retry.mockRejectedValueOnce(new Error("retry_unavailable"));
    const publisher = createPublisher(store, async () => {
      throw new Error("installation_transient");
    });

    await expect(publisher.runMaintenance()).rejects.toThrow(
      "retry_unavailable",
    );
    expect(store.requeueAfterClaimLoss).not.toHaveBeenCalled();
  });

  it("suppresses a poison publication at the retry bound", async () => {
    const publication = { ...claimed(), failureCount: 2 };
    const store = fakeStore(publication);
    store.retry.mockResolvedValue("suppressed");
    const publisher = createPublisher(store, async () => {
      throw new Error("invalid_installation");
    });

    await expect(publisher.runMaintenance()).resolves.toMatchObject({
      claimed: 1,
      suppressed: 1,
      failed: 0,
    });
    expect(store.retry).toHaveBeenCalledWith(
      expect.objectContaining({ maxFailures: 3 }),
    );
  });

  it("defers throttled duplicate cleanup at the publication failure bound", async () => {
    const publication = { ...claimed(), commentId: 77n, failureCount: 2 };
    const store = fakeStore(publication);
    store.retry.mockImplementationOnce(async (input) => {
      const mutation = retryMutationData(input);
      expect(mutation.reachesLimit).toBe(false);
      expect(mutation.data).not.toHaveProperty("publishedVersion");
      expect(mutation.data).not.toHaveProperty("failureCount");
      return "retried";
    });
    const body = formatReviewProgressComment(
      formatGithubProgressComment(progressSnapshot()),
      githubProgressCommentMarker,
    );
    const deletes: number[] = [];
    const publisher = createPublisher(store, async () => ({
      botLogin: "review-router[bot]",
      request: async (route, parameters = {}) => {
        if (route.includes("/pulls/")) return pull();
        const known = testKnownComment(route, parameters, body);
        if (known) return known;
        if (route.startsWith("GET")) {
          return {
            data: [77, 78].map((id) => ({
              id,
              body,
              user: { login: "review-router[bot]" },
              issue_url: targetIssueUrl,
            })),
          };
        }
        if (route.startsWith("DELETE")) {
          deletes.push(Number(parameters.comment_id));
          throw { status: 429, response: { headers: { "retry-after": "60" } } };
        }
        throw new Error(`unexpected:${route}`);
      },
    }));

    await expect(publisher.runMaintenance()).resolves.toEqual({
      claimed: 1,
      published: 0,
      deferred: 1,
      suppressed: 0,
      failed: 0,
    });
    expect(deletes).toEqual([78]);
    const retry = store.retry.mock.calls[0]?.[0];
    expect(retry).toMatchObject({
      publication,
      safeCode: "review_progress_rate_limited",
      countFailure: false,
    });
    expect(retry?.retryAt.getTime()).toBeGreaterThanOrEqual(
      now.getTime() + 60_000,
    );
    expect(retry?.installationCooldownUntil).toEqual(retry?.retryAt);
    expect(store.complete).not.toHaveBeenCalled();
    expect(store.suppress).not.toHaveBeenCalled();
    expect(store.requeueAfterClaimLoss).not.toHaveBeenCalled();
  });

  it("uses the GitHub rate-limit retry boundary as installation cooldown", async () => {
    const publication = claimed();
    const store = fakeStore(publication);
    const retryAt = new Date(now.getTime() + 60_000);
    const factory = vi.fn(async () => {
      throw new ReviewProgressGitHubError("rate_limited", "limited", {
        retryable: true,
        retryAt,
      });
    });

    await expect(
      createPublisher(store, factory).runMaintenance(),
    ).resolves.toMatchObject({ claimed: 1, failed: 1, suppressed: 0 });
    expect(store.retry).toHaveBeenCalledWith(
      expect.objectContaining({
        publication,
        safeCode: "review_progress_rate_limited",
        retryAt,
        installationCooldownUntil: retryAt,
        maxFailures: 3,
      }),
    );
    expect(store.suppress).not.toHaveBeenCalled();
  });

  it.each([
    { status: 408, code: "review_progress_github_unavailable" },
    { status: 503, code: "review_progress_github_unavailable" },
    { status: 429, code: "review_progress_rate_limited" },
  ])(
    "honors raw factory HTTP $status Retry-After before the gateway exists",
    async ({ status, code }) => {
      const publication = claimed();
      const store = fakeStore(publication);
      const factory = vi.fn(async () => {
        throw Object.assign(new Error("requester_factory_http_failure"), {
          response: {
            status,
            headers: { "retry-after": "7200" },
          },
        });
      });

      await expect(
        createPublisher(store, factory).runMaintenance(),
      ).resolves.toMatchObject({ claimed: 1, failed: 1, suppressed: 0 });

      expect(store.retry).toHaveBeenCalledOnce();
      const retry = store.retry.mock.calls[0]?.[0];
      expect(retry).toMatchObject({ publication, safeCode: code, now });
      expect(retry?.retryAt.getTime()).toBeGreaterThanOrEqual(
        now.getTime() + 7_200_000,
      );
      expect(retry?.retryAt.getTime()).toBeLessThan(now.getTime() + 7_201_000);
      if (status === 429) {
        expect(retry?.installationCooldownUntil).toEqual(retry?.retryAt);
      } else {
        expect(retry?.installationCooldownUntil).toBeUndefined();
      }
      expect(store.suppress).not.toHaveBeenCalled();
    },
  );

  it("keeps a counted retry for a factory 401 instead of suppressing", async () => {
    const publication = claimed();
    const store = fakeStore(publication);
    const factory = vi.fn(async () => {
      throw Object.assign(new Error("installation_token_unauthorized"), {
        status: 401,
      });
    });

    await expect(
      createPublisher(store, factory).runMaintenance(),
    ).resolves.toMatchObject({ claimed: 1, failed: 1, suppressed: 0 });
    expect(store.retry).toHaveBeenCalledWith(
      expect.objectContaining({
        publication,
        safeCode: "review_progress_publish_failed",
      }),
    );
    expect(store.retry.mock.calls[0]?.[0]).not.toHaveProperty("countFailure");
    expect(store.suppress).not.toHaveBeenCalled();
  });

  it("retries unknown failures using the fallback delay", async () => {
    const publication = claimed();
    const store = fakeStore(publication);
    const publisher = createPublisher(store, async () => {
      throw new Error("installation_transient");
    });

    await expect(publisher.runMaintenance()).resolves.toMatchObject({
      claimed: 1,
      failed: 1,
      suppressed: 0,
    });
    expect(store.retry).toHaveBeenCalledWith(
      expect.objectContaining({
        publication,
        safeCode: "review_progress_publish_failed",
        retryAt: new Date(now.getTime() + 5_000),
        now,
      }),
    );
    expect(store.suppress).not.toHaveBeenCalled();
  });

  it("defers a retry when another worker owns the claim", async () => {
    const store = fakeStore(claimed());
    store.retry.mockResolvedValue("stale");
    const factory = vi.fn(async () => {
      throw new Error("installation_transient");
    });

    await expect(
      createPublisher(store, factory).runMaintenance(),
    ).resolves.toEqual({
      claimed: 1,
      published: 0,
      deferred: 1,
      suppressed: 0,
      failed: 0,
    });
    expect(store.retry).toHaveBeenCalledWith(
      expect.objectContaining({ safeCode: "review_progress_publish_failed" }),
    );
    expect(store.suppress).not.toHaveBeenCalled();
    expect(store.requeueAfterClaimLoss).not.toHaveBeenCalled();
  });

  it.each(["POST", "PATCH", "DELETE"] as const)(
    "suppresses definitive permission rejection on %s without requeue",
    async (operation) => {
      const publication = {
        ...claimed(),
        commentId: operation === "POST" ? null : 77n,
      };
      const store = fakeStore(publication);
      let suppressed = false;
      store.claimNext.mockImplementation(async () =>
        suppressed ? null : publication,
      );
      store.suppress.mockImplementation(async () => {
        suppressed = true;
        return true;
      });
      const body = formatReviewProgressComment(
        formatGithubProgressComment(progressSnapshot()),
        githubProgressCommentMarker,
      );
      const rows =
        operation === "POST"
          ? []
          : operation === "PATCH"
            ? [
                {
                  id: 77,
                  body: githubProgressCommentMarker,
                  user: { login: "review-router[bot]" },
                  issue_url: targetIssueUrl,
                },
              ]
            : [77, 78].map((id) => ({
                id,
                body,
                user: { login: "review-router[bot]" },
                issue_url: targetIssueUrl,
              }));
      const mutations: string[] = [];
      const publisher = createPublisher(store, async () => ({
        botLogin: "review-router[bot]",
        request: async (route, parameters = {}) => {
          if (route.includes("/pulls/")) return pull();
          const known = testKnownComment(
            route,
            parameters,
            operation === "PATCH" ? githubProgressCommentMarker : body,
          );
          if (known) return known;
          if (route.startsWith("GET")) return { data: rows };
          if (route.startsWith(operation)) {
            mutations.push(route);
            throw { status: 403, response: { headers: {} } };
          }
          throw new Error(`unexpected:${route}`);
        },
      }));

      await expect(publisher.runMaintenance()).resolves.toEqual({
        claimed: 1,
        published: 0,
        deferred: 0,
        suppressed: 1,
        failed: 0,
      });
      await expect(publisher.runMaintenance()).resolves.toEqual({
        claimed: 0,
        published: 0,
        deferred: 0,
        suppressed: 0,
        failed: 0,
      });
      expect(mutations).toHaveLength(1);
      expect(store.suppress).toHaveBeenCalledOnce();
      expect(store.suppress).toHaveBeenCalledWith(
        expect.objectContaining({
          publication,
          safeCode: "review_progress_revoked_app",
        }),
      );
      expect(store.requeueAfterClaimLoss).not.toHaveBeenCalled();
      expect(store.retry).not.toHaveBeenCalled();
    },
  );

  it("suppresses a non-retryable GitHub error without scheduling retry", async () => {
    const publication = claimed();
    const store = fakeStore(publication);
    const factory = vi.fn(async () => {
      throw new ReviewProgressGitHubError("revoked_app", "revoked", {
        retryable: false,
      });
    });

    await expect(
      createPublisher(store, factory).runMaintenance(),
    ).resolves.toMatchObject({ claimed: 1, suppressed: 1, failed: 0 });
    expect(store.suppress).toHaveBeenCalledWith(
      expect.objectContaining({
        publication,
        safeCode: "review_progress_revoked_app",
      }),
    );
    expect(store.retry).not.toHaveBeenCalled();
  });

  it("defers non-retryable failures if stale-claim suppression loses the fence", async () => {
    const store = fakeStore(claimed());
    store.suppress.mockResolvedValue(false);
    const factory = vi.fn(async () => {
      throw new ReviewProgressGitHubError("revoked_app", "revoked", {
        retryable: false,
      });
    });

    await expect(
      createPublisher(store, factory).runMaintenance(),
    ).resolves.toEqual({
      claimed: 1,
      published: 0,
      deferred: 1,
      suppressed: 0,
      failed: 0,
    });
    expect(store.suppress).toHaveBeenCalledOnce();
    expect(store.retry).not.toHaveBeenCalled();
  });
});

/** Model GitHub's single-comment REST GET, not the issue-comments list. */
function testKnownComment(
  route: string,
  parameters: Readonly<Record<string, unknown>>,
  body: string,
) {
  if (route !== "GET /repos/{owner}/{repo}/issues/comments/{comment_id}") {
    return null;
  }
  return {
    data: {
      id: Number(parameters.comment_id),
      body,
      user: { login: "review-router[bot]" },
      issue_url: targetIssueUrl,
    },
  };
}

function createPublisher(
  store: ReturnType<typeof fakeStore>,
  factory: ConstructorParameters<typeof ReviewProgressPublisher>[1],
  options: Partial<
    ConstructorParameters<typeof ReviewProgressPublisher>[4]
  > = {},
) {
  return new ReviewProgressPublisher(
    store,
    factory,
    { now: () => now },
    "a".repeat(64),
    {
      limit: 2,
      claimDurationMs: 60_000,
      minimumMutationIntervalMs: 1_000,
      retryDelayMs: 5_000,
      maxCommentPages: 2,
      maxFailures: 3,
      ...options,
    },
  );
}

function fakeStore(publication: ClaimedReviewProgress) {
  let claimedOnce = false;
  const retry = vi.fn<PrismaReviewProgressPublicationStore["retry"]>();
  retry.mockResolvedValue("retried");
  return {
    claimNext: vi.fn<PrismaReviewProgressPublicationStore["claimNext"]>(
      async () => {
        if (claimedOnce) return null;
        claimedOnce = true;
        return publication;
      },
    ),
    reserveInstallationMutation: vi.fn(
      async (): Promise<
        { allowed: true } | { allowed: false; retryAt: Date }
      > => ({ allowed: true as const }),
    ),
    complete: vi.fn(async () => true),
    requeueAfterClaimLoss: vi.fn(async () => undefined),
    releaseOwnStaleNoWriteClaim: vi.fn(async () => undefined),
    retry,
    suppress: vi.fn(async () => true),
  };
}

function claimed(
  snapshot: unknown = progressSnapshot(),
): ClaimedReviewProgress {
  return {
    scope: {
      workspaceId: "workspace-1",
      repositoryConnectionId: "repository-1",
      scmRepositoryIdentityId: "identity-1",
      pullRequestNumber: 42,
    },
    executionId: "execution-1",
    generation: 1n,
    headSha: "a".repeat(40),
    planHash: "b".repeat(64),
    desiredVersion: 2n,
    publishedVersion: 1n,
    commentId: null,
    publishedBodyHash: null,
    failureCount: 0,
    snapshot,
    terminal: false,
    repository: { owner: "acme", name: "rocket", githubInstallationId: 9n },
    claim: {
      claimId: "claim-1",
      ownerIdHash: "a".repeat(64),
      claimUntil: new Date(now.getTime() + 60_000),
    },
  };
}

function progressSnapshot(): ProgressSnapshot {
  return {
    schemaVersion: 1,
    generation: 1,
    phase: "reviewing",
    terminal: "none",
    updatedAt: now.toISOString(),
    counts: {
      total: 2,
      completed: 1,
      exhausted: 0,
      cancelled: 0,
      running: 1,
      pending: 0,
      retrying: 0,
      recovered: 0,
      requiredTotal: 2,
      requiredCompleted: 1,
      requiredExhausted: 0,
      requiredCancelled: 0,
      optionalTotal: 0,
      optionalCompleted: 0,
    },
    fileCoverage: { valid: false },
    sourceIdentity: { sourceRunId: "700001", sourceRunAttempt: "2" },
  };
}

/** A small GitHub issue-comment store for end-to-end publisher passes. */
function inMemoryComments(initial: Array<{ id: number; body: string }>) {
  const comments = initial.map((comment) => ({ ...comment }));
  const mutations: string[] = [];
  let nextId = 100;
  const view = (comment: { id: number; body: string }) => ({
    id: comment.id,
    body: comment.body,
    user: { login: "review-router[bot]" },
    issue_url: targetIssueUrl,
  });
  const request = async (
    route: string,
    parameters: Readonly<Record<string, unknown>> = {},
  ) => {
    if (route.includes("/pulls/")) return pull();
    if (route === "GET /repos/{owner}/{repo}/issues/{issue_number}/comments")
      return { data: comments.map(view) };
    const target = comments.find(({ id }) => id === parameters.comment_id);
    if (route === "GET /repos/{owner}/{repo}/issues/comments/{comment_id}") {
      if (!target) throw { status: 404 };
      return { data: view(target) };
    }
    if (route.startsWith("POST")) {
      mutations.push("POST");
      const created = { id: nextId++, body: String(parameters.body) };
      comments.push(created);
      return { data: view(created) };
    }
    if (route.startsWith("PATCH")) {
      mutations.push("PATCH");
      target!.body = String(parameters.body);
      return { data: view(target!) };
    }
    if (route.startsWith("DELETE")) {
      mutations.push(`DELETE ${String(parameters.comment_id)}`);
      if (!target) throw { status: 404 };
      comments.splice(comments.indexOf(target), 1);
      return { data: undefined };
    }
    throw new Error(`unexpected:${route}`);
  };
  return { request, mutations, bodies: () => comments.map(({ body }) => body) };
}

function pull() {
  return {
    data: {
      state: "open",
      head: { sha: "a".repeat(40) },
      base: { repo: { full_name: "acme/rocket" } },
    },
  };
}
