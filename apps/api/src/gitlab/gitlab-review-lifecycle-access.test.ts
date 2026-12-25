import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { createGitLabReviewLifecycleAccess } from "./gitlab-review-lifecycle-access";
import { registerReviewRunCheckoutRoute } from "../review-run-gateway-checkout";
import { GitLabReviewPublicationLifecycleAdapter } from "@reviewrouter/features-review-publishing/v2/composition";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const auth = {
  authorizationId: "run",
  version: 1,
  runtimeSnapshotCanonicalJson: "snapshot",
  workspaceId: "workspace",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
  pullRequestNumber: 5,
  sourceRunId: "100",
  sourceRunAttempt: "200",
  workflowIdentityHash: "a".repeat(64),
  baseSha: "b".repeat(40),
  mergeBaseSha: "c".repeat(40),
  headSha: "d".repeat(40),
  reviewRevisionHash: "e".repeat(64),
  trustDomain: "trusted_managed",
};
const target = {
  projectId: "123",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
};
const inventory = {
  status: "available",
  reviewedHeadSha: auth.headSha,
  commandLedgerWatermark: 0n,
  targets: [
    {
      targetId: "target",
      threadId: "thread",
      markerFingerprint: "f".repeat(64),
      threadStateHash: "1".repeat(64),
      isResolved: false,
      parentOwnedByIntegration: true,
      hasRelevantInteractionAfterParent: false,
      parentCreatedAt: new Date("2026-12-14T00:00:00Z"),
      lastRelevantChangeAt: new Date("2026-12-14T00:00:00Z"),
    },
  ],
  observations: [
    {
      targetId: "target",
      body: "Finding",
      parentUpdatedAt: "2026-12-14T00:00:00.000Z",
      threadCommentCount: 1,
      hasHumanReply: false,
      position: null,
    },
  ],
};
function fixture() {
  const resolve = vi
    .fn()
    .mockResolvedValue({ status: "valid", authorization: auth });
  const confirm = vi.fn().mockResolvedValue(true);
  const readTarget = vi.fn().mockResolvedValue(target);
  const readInventory = vi.fn().mockResolvedValue(inventory);
  const service = createGitLabReviewLifecycleAccess({
    authorizations: { resolveReviewRunAuthorizationToken: resolve } as never,
    readTarget: readTarget as never,
    confirmAuthority: confirm,
    readInventory: readInventory as never,
    maxInFlight: 2,
    timeoutMs: 10_000,
  });
  return { service, resolve, confirm, readTarget, readInventory };
}

describe("GitLab protected review lifecycle access", () => {
  it("returns a scoped, serializable inventory after checking authority twice", async () => {
    const f = fixture(),
      app = Fastify();
    await registerReviewRunCheckoutRoute(app, f.service);
    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/gitlab/action/v1/review-run/lifecycle",
        headers: {
          authorization: "Bearer run-token",
          "content-type": "application/json",
        },
        payload: "{}",
      });
      expect(response.statusCode).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.json()).toMatchObject({
        protocolVersion: 1,
        reviewedHeadSha: auth.headSha,
        commandLedgerWatermark: "0",
        targets: [{ targetId: "target", body: "Finding" }],
      });
      expect(response.body).not.toContain("run-token");
      expect(f.confirm).toHaveBeenCalledTimes(2);
      expect(f.resolve).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });
  it("withholds inventory when the revision or run authority changes", async () => {
    const f = fixture();
    f.readInventory.mockResolvedValueOnce({
      ...inventory,
      reviewedHeadSha: "9".repeat(40),
    });
    await expect(
      f.service.issue("run-token", new AbortController().signal),
    ).rejects.toThrow("gitlab_review_lifecycle_unavailable");
    f.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(
      f.service.issue("run-token", new AbortController().signal),
    ).rejects.toThrow("gitlab_review_lifecycle_unavailable");
    f.readInventory.mockResolvedValueOnce({ ...inventory, observations: [] });
    await expect(
      f.service.issue("run-token", new AbortController().signal),
    ).rejects.toThrow("gitlab_review_lifecycle_unavailable");
  });
  it("passes a real GitLab discussion adapter through the protected route", async () => {
    const f = fixture(),
      app = Fastify();
    const note = {
      id: 101,
      author: { id: 57, username: "reviewbot" },
      body: `Finding\n<!-- review-router-finding:${"f".repeat(64)} -->`,
      created_at: "2026-12-14T00:00:00.000Z",
      updated_at: "2026-12-14T00:00:00.000Z",
      system: false,
      resolvable: true,
      resolved: false,
      position: {
        old_path: "old.ts",
        new_path: "new.ts",
        old_line: null,
        new_line: 7,
        head_sha: auth.headSha,
      },
    };
    const adapter = new GitLabReviewPublicationLifecycleAdapter({
      resolveTarget: async () => ({
        projectId: "123",
        botUserId: "57",
        token: "bot-secret",
      }),
      resolveCurrentHead: async () => auth.headSha,
      instance: gitLabDotCom(async (url) =>
        String(url).endsWith("/user")
          ? Response.json({ id: 57 })
          : Response.json([{ id: "b".repeat(40), notes: [note] }]),
      ),
    });
    const service = createGitLabReviewLifecycleAccess({
      authorizations: {
        resolveReviewRunAuthorizationToken: f.resolve,
      } as never,
      readTarget: f.readTarget as never,
      confirmAuthority: f.confirm,
      readInventory: (scope) => adapter.resolveForReview(scope),
      maxInFlight: 2,
      timeoutMs: 10_000,
    });
    await registerReviewRunCheckoutRoute(app, service);
    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/gitlab/action/v1/review-run/lifecycle",
        headers: {
          authorization: "Bearer run-token",
          "content-type": "application/json",
        },
        payload: "{}",
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().targets).toMatchObject([
        {
          body: note.body,
          parentCommentId: "101",
          resolvable: true,
          position: {
            oldPath: "old.ts",
            newPath: "new.ts",
            oldLine: null,
            newLine: 7,
            headSha: auth.headSha,
          },
        },
      ]);
      expect(response.body).not.toContain("bot-secret");
    } finally {
      await app.close();
    }
  });
});
