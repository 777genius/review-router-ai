import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { GitLabReviewV2PublicationClient } from "../infrastructure/gitlab/gitlab-review-publication-client";
import {
  canonicalReviewPublicationJson,
  ReviewPublicationKind,
  ReviewV2PublicationPayloadKind,
  ReviewV2ScmMutationFailureOutcome,
  type ReviewPublicationOperation,
  type ReviewPublicationPermitIdentity,
} from "../index";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const sha = (x: string) => createHash("sha256").update(x).digest("hex");
const head = "a".repeat(40),
  base = "b".repeat(40),
  thread = "d".repeat(40);
const marker = "reviewrouter:finding:v2:" + "e".repeat(32);
const text = `A finding\n\n<!-- ${marker} -->`;
const permit = {
  reviewedHeadSha: head,
  pullRequestNumber: 3,
} as ReviewPublicationPermitIdentity;
const canonical = canonicalReviewPublicationJson({
  body: text,
  commitId: head,
  line: 2,
  path: "rr-diff-test.txt",
  startLine: 1,
});
const payload = {
  kind: ReviewV2PublicationPayloadKind.SubmittedReview as const,
  marker,
  markerHash: sha(marker),
  bodyHash: sha(canonical),
  bodyByteCount: Buffer.byteLength(canonical),
  body: text,
  comments: [{ path: "rr-diff-test.txt", line: 2, startLine: 1, body: text }],
};
const operation = {
  markerHash: payload.markerHash,
  bodyHash: payload.bodyHash,
  targetCommitId: head,
} as ReviewPublicationOperation;
const response = (value: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json" },
    ...init,
  });

describe("GitLab V2 discussion publication", () => {
  it.each(["rr-diff-test.txt", "old-name.txt"])(
    "publishes and reconciles a positioned bot discussion when the old path is %s",
    async (oldPath) => {
      let created: Record<string, unknown> | null = null;
      const fetchImpl = vi.fn(
        async (url: string | URL | Request, init?: RequestInit) => {
          const path = String(url);
          if (path.endsWith("/user")) return response({ id: 42 });
          if (path.includes("/versions?"))
            return response([
              {
                head_commit_sha: head,
                base_commit_sha: base,
                start_commit_sha: base,
              },
            ]);
          if (path.includes("/diffs?"))
            return response([
              {
                old_path: oldPath,
                new_path: "rr-diff-test.txt",
                diff: "@@ -0,0 +1,2 @@\n+one\n+two\n",
              },
            ]);
          if (path.includes("/discussions") && init?.method === "POST") {
            const request = JSON.parse(String(init.body));
            expect(request.position.old_path).toBe(oldPath);
            expect(request.position.new_path).toBe("rr-diff-test.txt");
            expect(request.position.line_range.start.new_line).toBe(1);
            created = {
              id: 11,
              author: { id: 42 },
              body: request.body,
              position: request.position,
            };
            return response({ id: thread, notes: [created] });
          }
          if (path.includes("/discussions?"))
            return response([{ id: thread, notes: [created] }]);
          throw new Error("unexpected GitLab request");
        },
      );
      const client = new GitLabReviewV2PublicationClient({
        projectId: "1",
        botUserId: "42",
        token: "bot-token",
        permit,
        payloads: {
          async resolve() {
            return payload;
          },
        },
        assertCurrent: async () => {},
        assertRevision: async () => {},
        instance: gitLabDotCom(fetchImpl as typeof fetch),
      });
      const object = await client.applyOperation({
        operation,
        capability: {} as never,
      });
      expect(object).toMatchObject({
        externalObjectId: `gitlab-discussion:${thread}:11`,
        bodyHash: payload.bodyHash,
      });
      expect(
        (await client.findAllByMarker({ operation, cursor: null })).objects[0]
          ?.bodyHash,
      ).toBe(payload.bodyHash);
      expect(
        fetchImpl.mock.calls.filter(([, init]) => init?.method === "POST"),
      ).toHaveLength(1);
    },
  );

  it("reports a failure before any write as no effect, and a lost write as unknown", async () => {
    let failRevision = true;
    const client = new GitLabReviewV2PublicationClient({
      projectId: "1",
      botUserId: "42",
      token: "bot-token",
      permit,
      payloads: {
        async resolve() {
          return { ...payload, kind: ReviewV2PublicationPayloadKind.Summary };
        },
      },
      assertCurrent: async () => {},
      assertRevision: async () => {
        if (failRevision)
          throw new Error("gitlab_publication_freshness_changed");
      },
      instance: gitLabDotCom((async (
        url: string | URL | Request,
        init?: RequestInit,
      ) => {
        if (init?.method === "POST") throw new Error("socket closed");
        return response(String(url).endsWith("/user") ? { id: 42 } : []);
      }) as typeof fetch),
    });
    const apply = () =>
      client.applyOperation({ operation, capability: {} as never });
    await expect(apply()).rejects.toMatchObject({
      safeCode: "gitlab_publication_freshness_changed",
      outcome: ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
      retryable: false,
    });
    await expect(
      client.applyOperation({
        operation: {
          ...operation,
          publicationKind: ReviewPublicationKind.ThreadLifecycle,
        },
        capability: {} as never,
      }),
    ).rejects.toMatchObject({ retryable: true });
    failRevision = false;
    await expect(apply()).rejects.toMatchObject({
      outcome: ReviewV2ScmMutationFailureOutcome.EffectMayExist,
    });
  });

  it.each([
    [
      "an interrupted response body",
      {
        fetchImpl: async () =>
          new Response(
            new ReadableStream({
              pull: (controller) => controller.error(new Error("terminated")),
            }),
          ),
      },
    ],
    [
      "a database error in the custody check",
      {
        assertCurrent: async () => {
          throw new Error("Can't reach database server");
        },
      },
    ],
  ])("retries later after %s before the write", async (_, broken) => {
    const client = summaryClient(broken);
    await expect(
      client.applyOperation({ operation, capability: {} as never }),
    ).rejects.toMatchObject({
      safeCode: "gitlab_publication_prewrite_failed",
      outcome: ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
      retryable: true,
    });
  });

  it("stops waiting for throttled reads within its budget and never writes afterwards", async () => {
    vi.useFakeTimers();
    try {
      const methods: string[] = [];
      const client = summaryClient({
        prewriteBudgetMs: 25_000,
        // Every read is throttled twice before it succeeds: 16 s each.
        fetchImpl: async (url, init) => {
          methods.push(init?.method ?? "GET");
          return methods.length % 3 === 0
            ? response(String(url).endsWith("/user") ? { id: 42 } : [])
            : new Response(null, {
                status: 429,
                headers: { "retry-after": "60" },
              });
        },
      });
      const started = Date.now();
      let failedAt = 0;
      let requestsAtFailure = 0;
      const failure = client
        .applyOperation({ operation, capability: {} as never })
        .catch((error: unknown) => {
          failedAt = Date.now();
          requestsAtFailure = methods.length;
          return error;
        });
      await vi.advanceTimersByTimeAsync(300_000);
      await expect(failure).resolves.toMatchObject({
        safeCode: "gitlab_publication_prewrite_timeout",
        outcome: ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
        retryable: true,
      });
      expect(failedAt - started).toBe(25_000);
      // The abandoned run must not keep spending the throttled request quota.
      expect(methods).toHaveLength(requestsAtFailure);
      expect(methods).not.toContain("POST");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [403, "gitlab_publication_read_rejected", false],
    [503, "gitlab_publication_read_unavailable", true],
  ])(
    "classifies a marker inventory read answered with %i",
    async (status, safeCode, retryable) => {
      const client = summaryClient({
        fetchImpl: async (url) =>
          String(url).endsWith("/user")
            ? response({ id: 42 })
            : new Response(null, { status }),
      });
      await expect(
        client.findAllByMarker({ operation, cursor: null }),
      ).rejects.toMatchObject({ safeCode, retryable });
    },
  );

  it("does not cut off a write that already started", async () => {
    vi.useFakeTimers();
    try {
      const client = summaryClient({
        prewriteBudgetMs: 1_000,
        fetchImpl: async (url, init) => {
          if (init?.method !== "POST")
            return response(String(url).endsWith("/user") ? { id: 42 } : []);
          await new Promise((resolve) => setTimeout(resolve, 5_000));
          throw new Error("socket closed");
        },
      });
      const failure = client
        .applyOperation({ operation, capability: {} as never })
        .catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(6_000);
      await expect(failure).resolves.toMatchObject({
        outcome: ReviewV2ScmMutationFailureOutcome.EffectMayExist,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("confirms a single-line comment that GitLab returns with a one-line range", async () => {
    const single = {
      ...payload,
      bodyHash: sha(
        canonicalReviewPublicationJson({
          body: text,
          commitId: head,
          line: 2,
          path: "rr-diff-test.txt",
          startLine: null,
        }),
      ),
      comments: [
        { path: "rr-diff-test.txt", line: 2, startLine: null, body: text },
      ],
    };
    const singleOperation = { ...operation, bodyHash: single.bodyHash };
    const discussions: unknown[] = [];
    const client = summaryClient({
      payloads: {
        async resolve() {
          return single as never;
        },
      },
      fetchImpl: async (url, init) => {
        const path = String(url);
        if (init?.method === "POST") {
          const { body, position } = JSON.parse(String(init.body));
          expect(position.line_range).toBeUndefined();
          const endpoint = {
            line_code: "code_0_2",
            type: "new",
            old_line: null,
            new_line: position.new_line,
          };
          const created = {
            id: thread,
            notes: [
              {
                id: 11,
                author: { id: 42 },
                body,
                position: {
                  ...position,
                  line_range: { start: endpoint, end: endpoint },
                },
              },
            ],
          };
          discussions.push(created);
          return response(created);
        }
        if (path.endsWith("/user")) return response({ id: 42 });
        if (path.includes("/versions?"))
          return response([
            {
              head_commit_sha: head,
              base_commit_sha: base,
              start_commit_sha: base,
            },
          ]);
        if (path.includes("/diffs?"))
          return response([
            {
              old_path: "rr-diff-test.txt",
              new_path: "rr-diff-test.txt",
              diff: "@@ -0,0 +1,2 @@\n+one\n+two\n",
            },
          ]);
        return response(discussions);
      },
    });
    await expect(
      client.applyOperation({
        operation: singleOperation,
        capability: {} as never,
      }),
    ).resolves.toMatchObject({ bodyHash: single.bodyHash });
    // A retry after a lost answer has to recognise the same comment.
    await expect(
      client.findAllByMarker({ operation: singleOperation, cursor: null }),
    ).resolves.toMatchObject({ objects: [{ bodyHash: single.bodyHash }] });
  });

  it("does not treat a copied marker from a human as the bot's note", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith("/user")
        ? response({ id: 42 })
        : response([
            { id: thread, notes: [{ id: 11, author: { id: 43 }, body: text }] },
          ]),
    );
    const client = new GitLabReviewV2PublicationClient({
      projectId: "1",
      botUserId: "42",
      token: "bot-token",
      permit,
      payloads: {
        async resolve() {
          return payload;
        },
      },
      assertCurrent: async () => {},
      assertRevision: async () => {},
      instance: gitLabDotCom(fetchImpl as typeof fetch),
    });
    expect(
      (await client.findAllByMarker({ operation, cursor: null })).objects,
    ).toEqual([]);
  });

  it("refuses a different publisher identity before any write", async () => {
    const fetchImpl = vi.fn(async () => response({ id: 43 }));
    const client = new GitLabReviewV2PublicationClient({
      projectId: "1",
      botUserId: "42",
      token: "bot-token",
      permit,
      payloads: {
        async resolve() {
          return payload;
        },
      },
      assertCurrent: async () => {},
      assertRevision: async () => {},
      instance: gitLabDotCom(fetchImpl as typeof fetch),
    });
    await expect(
      client.applyOperation({ operation, capability: {} as never }),
    ).rejects.toThrow("gitlab_publisher_identity_changed");
    expect(fetchImpl.mock.calls).toHaveLength(1);
  });

  it("resolves only a bot-owned finding thread and confirms its observed state", async () => {
    let resolved = false;
    const fingerprint = "e".repeat(32);
    const parent = () => ({
      id: 11,
      author: { id: 42 },
      body: `<!-- reviewrouter:finding:v2:${fingerprint} -->`,
      system: false,
      resolvable: true,
      resolved,
    });
    const lifecycleMarker = "reviewrouter-lifecycle:test:resolved";
    const bodyHash = sha(
      canonicalReviewPublicationJson({ resolve: true, threadId: thread }),
    );
    const lifecycle = {
      kind: ReviewV2PublicationPayloadKind.ThreadLifecycle as const,
      marker: lifecycleMarker,
      markerHash: sha(lifecycleMarker),
      bodyHash,
      bodyByteCount: 1,
      threadId: thread,
      resolve: true,
    };
    const op = { ...operation, markerHash: lifecycle.markerHash, bodyHash };
    const fetchImpl = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).endsWith("/user")) return response({ id: 42 });
        if (init?.method === "PUT") resolved = true;
        return response({ id: thread, notes: [parent()] });
      },
    );
    const client = new GitLabReviewV2PublicationClient({
      projectId: "1",
      botUserId: "42",
      token: "bot-token",
      permit,
      payloads: {
        async resolve() {
          return lifecycle;
        },
      },
      assertCurrent: async () => {},
      assertRevision: async () => {},
      instance: gitLabDotCom(fetchImpl as typeof fetch),
    });
    expect(
      (await client.findAllByMarker({ operation: op, cursor: null })).objects,
    ).toEqual([]);
    const result = await client.applyOperation({
      operation: op,
      capability: {} as never,
    });
    expect(result).toMatchObject({
      externalObjectId: `gitlab-thread:${thread}`,
      bodyHash,
    });
    expect(
      (await client.findAllByMarker({ operation: op, cursor: null })).objects,
    ).toHaveLength(1);
  });

  it("rejects lifecycle operations against a human-owned thread", async () => {
    const lifecycleMarker = "reviewrouter-lifecycle:test:resolved";
    const lifecycle = {
      kind: ReviewV2PublicationPayloadKind.ThreadLifecycle as const,
      marker: lifecycleMarker,
      markerHash: sha(lifecycleMarker),
      bodyHash: sha("state"),
      bodyByteCount: 1,
      threadId: thread,
      resolve: true,
    };
    const op = {
      ...operation,
      markerHash: lifecycle.markerHash,
      bodyHash: lifecycle.bodyHash,
    };
    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith("/user")
        ? response({ id: 42 })
        : response({
            id: thread,
            notes: [
              {
                id: 11,
                author: { id: 43 },
                body: `<!-- ${marker} -->`,
                system: false,
                resolvable: true,
                resolved: false,
              },
            ],
          }),
    );
    const client = new GitLabReviewV2PublicationClient({
      projectId: "1",
      botUserId: "42",
      token: "bot-token",
      permit,
      payloads: {
        async resolve() {
          return lifecycle;
        },
      },
      assertCurrent: async () => {},
      assertRevision: async () => {},
      instance: gitLabDotCom(fetchImpl as typeof fetch),
    });
    await expect(
      client.applyOperation({ operation: op, capability: {} as never }),
    ).rejects.toThrow("gitlab_thread_parent_invalid");
  });

  it("reconciles a bot reply only on the matching original finding", async () => {
    const fingerprint = "e".repeat(32),
      parent = {
        id: 11,
        author: { id: 42 },
        body: `<!-- reviewrouter:finding:v2:${fingerprint} -->`,
        system: false,
        resolvable: true,
        resolved: false,
      };
    const targetId = `rrt_${sha(`${thread}\n11\n${fingerprint}`).slice(0, 16)}`;
    const replyBody = "Verified fix\n\n<!-- verified-reply -->",
      replyMarker = "<!-- verified-reply -->";
    const reply = {
      kind: ReviewV2PublicationPayloadKind.ThreadReply as const,
      marker: replyMarker,
      markerHash: sha(replyMarker),
      bodyHash: sha(replyBody),
      bodyByteCount: Buffer.byteLength(replyBody),
      body: replyBody,
      threadId: thread,
      targetId,
    };
    const op = {
      ...operation,
      markerHash: reply.markerHash,
      bodyHash: reply.bodyHash,
    };
    let replyNote: Record<string, unknown> | null = null;
    const fetchImpl = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).endsWith("/user")) return response({ id: 42 });
        if (init?.method === "POST") {
          replyNote = { id: 12, author: { id: 42 }, body: replyBody };
          return response(replyNote);
        }
        return response({
          id: thread,
          notes: [parent, ...(replyNote ? [replyNote] : [])],
        });
      },
    );
    const client = new GitLabReviewV2PublicationClient({
      projectId: "1",
      botUserId: "42",
      token: "bot-token",
      permit,
      payloads: {
        async resolve() {
          return reply;
        },
      },
      assertCurrent: async () => {},
      assertRevision: async () => {},
      instance: gitLabDotCom(fetchImpl as typeof fetch),
    });
    const written = await client.applyOperation({
      operation: op,
      capability: {} as never,
    });
    expect(written).toMatchObject({
      externalObjectId: `gitlab-discussion:${thread}:12`,
      bodyHash: reply.bodyHash,
    });
    expect(
      (await client.findAllByMarker({ operation: op, cursor: null })).objects,
    ).toHaveLength(1);
    await client.applyOperation({ operation: op, capability: {} as never });
    expect(
      fetchImpl.mock.calls.filter(([, init]) => init?.method === "POST"),
    ).toHaveLength(1);
    const wrong = new GitLabReviewV2PublicationClient({
      projectId: "1",
      botUserId: "42",
      token: "bot-token",
      permit,
      payloads: {
        async resolve() {
          return { ...reply, targetId: "rrt_incorrect" };
        },
      },
      assertCurrent: async () => {},
      assertRevision: async () => {},
      instance: gitLabDotCom(fetchImpl as typeof fetch),
    });
    await expect(
      wrong.findAllByMarker({ operation: op, cursor: null }),
    ).rejects.toThrow("gitlab_thread_target_mismatch");
  });

  it("refuses to publish after the scoped revision changes", async () => {
    const fetchImpl = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        expect(init?.method).toBe("GET");
        return response(String(url).endsWith("/user") ? { id: 42 } : []);
      },
    );
    const client = new GitLabReviewV2PublicationClient({
      projectId: "1",
      botUserId: "42",
      token: "bot-token",
      permit,
      payloads: {
        async resolve() {
          return { ...payload, kind: ReviewV2PublicationPayloadKind.Summary };
        },
      },
      assertCurrent: async () => {},
      assertRevision: async () => {
        throw new Error("gitlab_publication_freshness_changed");
      },
      instance: gitLabDotCom(fetchImpl as typeof fetch),
    });
    await expect(
      client.applyOperation({ operation, capability: {} as never }),
    ).rejects.toThrow("gitlab_publication_freshness_changed");
  });

  it("reports a lost write response as ambiguous", async () => {
    const summary = {
      kind: ReviewV2PublicationPayloadKind.Summary as const,
      marker: "summary",
      markerHash: sha("summary"),
      bodyHash: sha("summary"),
      bodyByteCount: 7,
      body: "summary",
    };
    const summaryOperation = {
      ...operation,
      markerHash: summary.markerHash,
      bodyHash: summary.bodyHash,
    };
    const fetchImpl = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        if (init?.method === "POST") throw new Error("timeout");
        return String(url).endsWith("/user")
          ? response({ id: 42 })
          : response([]);
      },
    );
    const client = new GitLabReviewV2PublicationClient({
      projectId: "1",
      botUserId: "42",
      token: "bot-token",
      permit,
      payloads: {
        async resolve() {
          return summary;
        },
      },
      assertCurrent: async () => {},
      assertRevision: async () => {},
      instance: gitLabDotCom(fetchImpl as typeof fetch),
    });
    await expect(
      client.applyOperation({
        operation: summaryOperation,
        capability: {} as never,
      }),
    ).rejects.toMatchObject({
      outcome: ReviewV2ScmMutationFailureOutcome.EffectMayExist,
    });
  });

  it("waits out a throttled read and never repeats a throttled write itself", async () => {
    const summary = {
      kind: ReviewV2PublicationPayloadKind.Summary as const,
      marker: "summary",
      markerHash: sha("summary"),
      bodyHash: sha("summary"),
      bodyByteCount: 7,
      body: "summary",
    };
    const throttled = () => new Response(null, { status: 429 });
    let userReads = 0;
    let writes = 0;
    const sleep = vi.fn(async () => {});
    const client = new GitLabReviewV2PublicationClient({
      projectId: "1",
      botUserId: "42",
      token: "bot-token",
      permit,
      payloads: { resolve: async () => summary },
      assertCurrent: async () => {},
      assertRevision: async () => {},
      sleep,
      instance: gitLabDotCom((async (
        url: string | URL | Request,
        init?: RequestInit,
      ) => {
        if (init?.method === "POST") {
          writes += 1;
          return throttled();
        }
        if (!String(url).endsWith("/user")) return response([]);
        userReads += 1;
        return userReads === 1 ? throttled() : response({ id: 42 });
      }) as typeof fetch),
    });
    await expect(
      client.applyOperation({
        operation: {
          ...operation,
          markerHash: summary.markerHash,
          bodyHash: summary.bodyHash,
        },
        capability: {} as never,
      }),
    ).rejects.toMatchObject({
      safeCode: "gitlab_publication_write_throttled",
      outcome: ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
      retryable: true,
    });
    expect(sleep).toHaveBeenCalledOnce();
    expect(writes).toBe(1);
  });

  it("treats a changed write response as an uncertain effect", async () => {
    const summary = {
      kind: ReviewV2PublicationPayloadKind.Summary as const,
      marker: "summary",
      markerHash: sha("summary"),
      bodyHash: sha("summary"),
      bodyByteCount: 7,
      body: "summary",
    };
    const summaryOperation = {
      ...operation,
      markerHash: summary.markerHash,
      bodyHash: summary.bodyHash,
    };
    const fetchImpl = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        if (init?.method === "POST")
          return response({
            id: thread,
            notes: [{ id: 11, author: { id: 42 }, body: "summary changed" }],
          });
        return String(url).endsWith("/user")
          ? response({ id: 42 })
          : response([]);
      },
    );
    const client = new GitLabReviewV2PublicationClient({
      projectId: "1",
      botUserId: "42",
      token: "bot-token",
      permit,
      payloads: {
        async resolve() {
          return summary;
        },
      },
      assertCurrent: async () => {},
      assertRevision: async () => {},
      instance: gitLabDotCom(fetchImpl as typeof fetch),
    });
    await expect(
      client.applyOperation({
        operation: summaryOperation,
        capability: {} as never,
      }),
    ).rejects.toMatchObject({
      outcome: ReviewV2ScmMutationFailureOutcome.EffectMayExist,
    });
  });
});

function summaryClient({
  fetchImpl,
  ...overrides
}: Partial<ConstructorParameters<typeof GitLabReviewV2PublicationClient>[0]> & {
  readonly fetchImpl?: typeof fetch;
}) {
  return new GitLabReviewV2PublicationClient({
    projectId: "1",
    botUserId: "42",
    token: "bot-token",
    permit,
    payloads: {
      async resolve() {
        return { ...payload, kind: ReviewV2PublicationPayloadKind.Summary };
      },
    },
    assertCurrent: async () => {},
    assertRevision: async () => {},
    ...overrides,
    instance: gitLabDotCom(fetchImpl),
  });
}
