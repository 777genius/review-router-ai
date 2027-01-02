import { describe, expect, it, vi } from "vitest";
import { GitLabReviewPublicationLifecycleAdapter } from "../infrastructure/gitlab/gitlab-review-publication-lifecycle";
import { reviewLifecycleThreadStateHash } from "../infrastructure/review-lifecycle-thread-state-witness";
import { verifiedFixThreadReply } from "../domain/canonical-review-publication-renderer";
import { gitLabVerifiedFixThreadReply } from "../domain/gitlab-review-publication-renderer";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const scope = {
  workspaceId: "workspace",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
  pullRequestNumber: 5,
};
const target = {
  projectId: "123",
  botUserId: "57",
  token: "server-only-bot-secret",
};
const head = "a".repeat(40);
const threadId = "b".repeat(40);
const fingerprint = "c".repeat(64);
const note = {
  id: 101,
  author: { id: 57, username: "reviewbot" },
  body: `Issue\n<!-- review-router-finding:${fingerprint} -->`,
  created_at: "2026-12-14T12:00:00.000Z",
  updated_at: "2026-12-14T12:00:00.000Z",
  system: false,
  resolvable: true,
  resolved: false,
};
const discussion = { id: threadId, individual_note: false, notes: [note] };
function fixture(
  options: {
    first?: unknown[];
    second?: unknown[];
    userId?: number;
    head?: string;
    paged?: boolean;
  } = {},
) {
  let reads = 0;
  const fetchImpl = vi.fn(
    async (url: string | URL | Request, init?: RequestInit) => {
      expect(init?.headers).toMatchObject({ "PRIVATE-TOKEN": target.token });
      if (String(url).endsWith("/user"))
        return Response.json({ id: options.userId ?? 57 });
      const secondPage = String(url).endsWith("&page=2");
      if (secondPage) return Response.json([]);
      return Response.json(
        ++reads === 1
          ? (options.first ?? [discussion])
          : (options.second ?? options.first ?? [discussion]),
        options.paged ? { headers: { "x-next-page": "2" } } : {},
      );
    },
  );
  const adapter = new GitLabReviewPublicationLifecycleAdapter({
    resolveTarget: async () => target,
    resolveCurrentHead: async () => {
      // The head must be read after the threads it vouches for.
      expect(reads).toBeGreaterThan(0);
      return options.head ?? head;
    },
    instance: gitLabDotCom(fetchImpl as typeof fetch),
  });
  return { adapter, fetchImpl };
}

describe("GitLab publication lifecycle inventory", () => {
  it("uses a fenced owner grant for reads while still trusting only the bot's notes", async () => {
    const assertCurrent = vi.fn().mockResolvedValue(undefined);
    const fetchImpl = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        expect(init?.headers).toMatchObject({
          authorization: "Bearer owner-server-grant",
        });
        return String(url).endsWith("/user")
          ? Response.json({ id: 88 })
          : Response.json([discussion]);
      },
    );
    const adapter = new GitLabReviewPublicationLifecycleAdapter({
      resolveTarget: async () => ({
        ...target,
        token: "owner-server-grant",
        credentialUserId: "88",
        credentialMode: "bearer",
        assertCurrent,
      }),
      resolveCurrentHead: async () => head,
      instance: gitLabDotCom(fetchImpl as typeof fetch),
    });
    const result = await adapter.resolve(scope);
    expect(result.status).toBe("available");
    if (result.status === "available") expect(result.targets).toHaveLength(1);
    expect(assertCurrent).toHaveBeenCalled();
    assertCurrent.mockRejectedValue(new Error("revoked"));
    await expect(adapter.resolve(scope)).resolves.toEqual({
      status: "unavailable",
    });
  });
  it("bounds the combined streamed bytes across discussion pages", async () => {
    const huge = "x".repeat(700_000);
    const makeThread = (id: string, offset: number) => ({
      id,
      notes: [0, 1, 2].map((index) => ({
        ...note,
        id: offset + index,
        body: huge,
      })),
    });
    const readHead = vi.fn(async () => head);
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith("/user")) return Response.json({ id: 57 });
      if (String(url).endsWith("&page=2"))
        return Response.json([makeThread("d".repeat(40), 200)]);
      return Response.json([makeThread("e".repeat(40), 100)], {
        headers: { "x-next-page": "2" },
      });
    });
    const adapter = new GitLabReviewPublicationLifecycleAdapter({
      resolveTarget: async () => target,
      resolveCurrentHead: readHead,
      instance: gitLabDotCom(fetchImpl as typeof fetch),
    });
    await expect(adapter.resolve(scope)).resolves.toEqual({
      status: "unavailable",
    });
    expect(readHead).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("treats inaccessible custody as unavailable rather than a missing MR", async () => {
    const adapter = new GitLabReviewPublicationLifecycleAdapter({
      resolveTarget: async () => null,
      resolveCurrentHead: async () => head,
      instance: gitLabDotCom(),
    });
    await expect(adapter.resolve(scope)).resolves.toEqual({
      status: "unavailable",
    });
  });
  it("reads stable bot-owned threads and preserves a canonical witness", async () => {
    const result = await fixture().adapter.resolve(scope);
    expect(result.status).toBe("available");
    if (result.status !== "available") throw new Error();
    expect(result.reviewedHeadSha).toBe(head);
    expect(result.commandLedgerWatermark).toBe(0n);
    expect(result.targets).toHaveLength(1);
    expect(result.targets[0]).toMatchObject({
      threadId,
      markerFingerprint: fingerprint,
      parentCommentId: "101",
      isResolved: false,
      hasRelevantInteractionAfterParent: false,
    });
    expect(result.targets[0]?.threadStateHash).toBe(
      reviewLifecycleThreadStateHash({
        threadId,
        comments: [
          {
            id: "101",
            authorLogin: "reviewbot",
            body: note.body,
            createdAt: note.created_at,
            updatedAt: note.updated_at,
          },
        ],
      }),
    );
    expect(JSON.stringify(result.targets)).not.toContain(target.token);
  });
  it("provides only bot-owned parent text and a verified position to the review run", async () => {
    const parent = {
      ...note,
      position: {
        old_path: "old.ts",
        new_path: "new.ts",
        old_line: null,
        new_line: 12,
        head_sha: head,
      },
    };
    const human = {
      ...note,
      id: 102,
      author: { id: 88, username: "human" },
      body: "private reply",
    };
    const spoof = {
      id: "d".repeat(40),
      notes: [{ ...human, id: 103, body: note.body }],
    };
    const result = await fixture({
      first: [{ ...discussion, notes: [parent, human] }, spoof],
    }).adapter.resolveForReview(scope);
    if (result.status !== "available") throw new Error();
    expect(result.targets).toHaveLength(1);
    expect(result.observations).toEqual([
      expect.objectContaining({
        targetId: result.targets[0]?.targetId,
        body: note.body,
        hasHumanReply: true,
        threadCommentCount: 2,
        position: {
          oldPath: "old.ts",
          newPath: "new.ts",
          oldLine: null,
          newLine: 12,
          headSha: head,
        },
      }),
    ]);
    expect(JSON.stringify(result.observations)).not.toContain("private reply");
    expect(JSON.stringify(result.observations)).not.toContain(target.token);
  });
  it("retains system activity without treating it as a human reply", async () => {
    const system = {
      ...note,
      id: 102,
      system: true,
      body: "changed discussion",
    };
    const result = await fixture({
      first: [{ ...discussion, notes: [note, system] }],
    }).adapter.resolveForReview(scope);
    if (result.status !== "available") throw new Error();
    expect(result.observations[0]?.hasHumanReply).toBe(false);
    expect(result.observations[0]?.threadCommentCount).toBe(2);
    expect(result.targets[0]?.hasRelevantInteractionAfterParent).toBe(true);
  });
  it("ignores a human copying the bot marker and records a human reply as interaction", async () => {
    const human = { ...note, id: 102, author: { id: 88, username: "human" } };
    const spoof = { id: "d".repeat(40), notes: [human] };
    const replied = {
      ...discussion,
      notes: [note, { ...human, body: "Please clarify" }],
    };
    const result = await fixture({ first: [spoof, replied] }).adapter.resolve(
      scope,
    );
    expect(result.status).toBe("available");
    if (result.status === "available")
      expect(result.targets).toMatchObject([
        { threadId, hasRelevantInteractionAfterParent: true },
      ]);
  });
  it("recognizes only exact trailing bot acknowledgements as its own effects", async () => {
    const initial = await fixture().adapter.resolve(scope);
    if (initial.status !== "available") throw new Error();
    const original = initial.targets[0]!;
    const acknowledgement = {
      ...note,
      id: 102,
      resolvable: false,
      body: gitLabVerifiedFixThreadReply(original.targetId).body,
    };
    const read = async (reply: typeof acknowledgement) =>
      fixture({
        first: [{ ...discussion, notes: [note, reply] }],
      }).adapter.resolve(scope);
    const confirmed = await read(acknowledgement);
    if (confirmed.status !== "available") throw new Error();
    expect(confirmed.targets[0]?.verifiedReplyPrefixHashes).toEqual([
      original.threadStateHash,
    ]);
    const legacy = await read({
      ...acknowledgement,
      body: verifiedFixThreadReply(original.targetId).body,
    });
    if (legacy.status !== "available") throw new Error();
    expect(legacy.targets[0]?.verifiedReplyPrefixHashes).toEqual([
      original.threadStateHash,
    ]);
    for (const reply of [
      { ...acknowledgement, author: { id: 88, username: "human" } },
      { ...acknowledgement, body: `${acknowledgement.body} changed` },
      { ...acknowledgement, system: true },
    ]) {
      const changed = await read(reply);
      if (changed.status !== "available") throw new Error();
      expect(changed.targets[0]?.verifiedReplyPrefixHashes).toBeUndefined();
      expect(changed.targets[0]?.threadStateHash).not.toBe(
        original.threadStateHash,
      );
    }
  });
  it.each([
    { userId: 88 },
    { head: "not-a-commit" },
    {
      paged: true,
      first: [discussion],
      second: [{ ...discussion, notes: [{ ...note, body: "changed" }] }],
    },
    {
      first: [
        {
          ...discussion,
          notes: [
            {
              ...note,
              body: "<!-- reviewrouter-ledger:v1 payload=unverified -->",
            },
          ],
        },
      ],
    },
    { first: [discussion, discussion] },
  ])(
    "refuses uncertain identity, changed discussions or an unqualified ledger",
    async (options) => {
      await expect(fixture(options).adapter.resolve(scope)).resolves.toEqual({
        status: "unavailable",
      });
    },
  );
});
