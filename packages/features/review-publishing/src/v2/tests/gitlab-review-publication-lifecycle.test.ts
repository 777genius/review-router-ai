import { describe, expect, it, vi } from "vitest";
import { GitLabReviewPublicationLifecycleAdapter } from "../infrastructure/gitlab/gitlab-review-publication-lifecycle";
import { reviewLifecycleThreadStateHash } from "../infrastructure/review-lifecycle-thread-state-witness";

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
    headAfter?: string;
  } = {},
) {
  let reads = 0,
    revisions = 0;
  const fetchImpl = vi.fn(
    async (url: string | URL | Request, init?: RequestInit) => {
      expect(init?.headers).toMatchObject({ "PRIVATE-TOKEN": target.token });
      if (String(url).endsWith("/user"))
        return Response.json({ id: options.userId ?? 57 });
      return Response.json(
        ++reads === 1
          ? (options.first ?? [discussion])
          : (options.second ?? options.first ?? [discussion]),
      );
    },
  );
  const adapter = new GitLabReviewPublicationLifecycleAdapter({
    resolveTarget: async () => target,
    resolveCurrentHead: async () =>
      ++revisions === 1 ? head : (options.headAfter ?? head),
    fetchImpl: fetchImpl as typeof fetch,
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
      fetchImpl: fetchImpl as typeof fetch,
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
  it("treats inaccessible custody as unavailable rather than a missing MR", async () => {
    const adapter = new GitLabReviewPublicationLifecycleAdapter({
      resolveTarget: async () => null,
      resolveCurrentHead: async () => head,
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
  it.each([
    { userId: 88 },
    { headAfter: "f".repeat(40) },
    {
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
