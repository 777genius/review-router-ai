import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { GitLabReviewV2PublicationClient } from "../infrastructure/gitlab/gitlab-review-publication-client";
import {
  canonicalReviewPublicationJson,
  ReviewV2PublicationPayloadKind,
  ReviewV2ScmMutationFailureOutcome,
  type ReviewPublicationOperation,
  type ReviewPublicationPermitIdentity,
} from "../index";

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
  it("publishes exactly one positioned bot discussion and reconciles its real position", async () => {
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
              old_path: "rr-diff-test.txt",
              new_path: "rr-diff-test.txt",
              diff: "@@ -0,0 +1,2 @@\n+one\n+two\n",
            },
          ]);
        if (path.includes("/discussions") && init?.method === "POST") {
          const request = JSON.parse(String(init.body));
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
      fetchImpl: fetchImpl as typeof fetch,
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
      fetchImpl: fetchImpl as typeof fetch,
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
      fetchImpl: fetchImpl as typeof fetch,
    });
    await expect(
      client.applyOperation({ operation, capability: {} as never }),
    ).rejects.toThrow("gitlab_publisher_identity_changed");
    expect(fetchImpl.mock.calls).toHaveLength(1);
  });

  it("refuses to publish after the scoped revision changes", async () => {
    const fetchImpl = vi.fn(async () => response({ id: 42 }));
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
      assertRevision: async () => {
        throw new Error("revision_changed");
      },
      fetchImpl: fetchImpl as typeof fetch,
    });
    await expect(
      client.applyOperation({ operation, capability: {} as never }),
    ).rejects.toThrow("revision_changed");
    expect(fetchImpl.mock.calls).toHaveLength(1);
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
      fetchImpl: fetchImpl as typeof fetch,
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
      fetchImpl: fetchImpl as typeof fetch,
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
