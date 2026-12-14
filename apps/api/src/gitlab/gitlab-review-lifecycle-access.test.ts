import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { createGitLabReviewLifecycleAccess } from "./gitlab-review-lifecycle-access";
import { registerReviewRunCheckoutRoute } from "../review-run-gateway-checkout";

const auth = {
  authorizationId: "run", version: 1, runtimeSnapshotCanonicalJson: "snapshot",
  workspaceId: "workspace", repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity", pullRequestNumber: 5,
  sourceRunId: "100", sourceRunAttempt: "200", workflowIdentityHash: "a".repeat(64),
  baseSha: "b".repeat(40), mergeBaseSha: "c".repeat(40), headSha: "d".repeat(40),
  reviewRevisionHash: "e".repeat(64), trustDomain: "trusted_managed",
};
const target = { projectId: "123", repositoryConnectionId: "repository", scmRepositoryIdentityId: "identity" };
const inventory = {
  status: "available", reviewedHeadSha: auth.headSha, commandLedgerWatermark: 0n,
  targets: [{ targetId: "target", threadId: "thread", markerFingerprint: "f".repeat(64),
    threadStateHash: "1".repeat(64), isResolved: false, parentOwnedByIntegration: true,
    hasRelevantInteractionAfterParent: false, parentCreatedAt: new Date("2026-12-14T00:00:00Z"),
    lastRelevantChangeAt: new Date("2026-12-14T00:00:00Z") }],
  observations: [{ targetId: "target", body: "Finding", parentUpdatedAt: "2026-12-14T00:00:00.000Z",
    threadCommentCount: 1, hasHumanReply: false, position: null }],
};
function fixture() {
  const resolve = vi.fn().mockResolvedValue({ status: "valid", authorization: auth });
  const confirm = vi.fn().mockResolvedValue(true);
  const readTarget = vi.fn().mockResolvedValue(target);
  const readInventory = vi.fn().mockResolvedValue(inventory);
  const service = createGitLabReviewLifecycleAccess({
    authorizations: { resolveReviewRunAuthorizationToken: resolve } as never,
    readTarget: readTarget as never,
    confirmAuthority: confirm,
    readInventory: readInventory as never,
    maxInFlight: 2, timeoutMs: 10_000,
  });
  return { service, resolve, confirm, readTarget, readInventory };
}

describe("GitLab protected review lifecycle access", () => {
  it("returns a scoped, serializable inventory after checking authority twice", async () => {
    const f = fixture(), app = Fastify();
    await registerReviewRunCheckoutRoute(app, f.service);
    try {
      const response = await app.inject({ method: "POST", url: "/api/gitlab/action/v1/review-run/lifecycle",
        headers: { authorization: "Bearer run-token", "content-type": "application/json" }, payload: "{}" });
      expect(response.statusCode).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.json()).toMatchObject({ protocolVersion: 1, reviewedHeadSha: auth.headSha,
        commandLedgerWatermark: "0", targets: [{ targetId: "target", body: "Finding" }] });
      expect(response.body).not.toContain("run-token");
      expect(f.confirm).toHaveBeenCalledTimes(2);
      expect(f.resolve).toHaveBeenCalledTimes(2);
    } finally { await app.close(); }
  });
  it("withholds inventory when the revision or run authority changes", async () => {
    const f = fixture();
    f.readInventory.mockResolvedValueOnce({ ...inventory, reviewedHeadSha: "9".repeat(40) });
    await expect(f.service.issue("run-token", new AbortController().signal)).rejects.toThrow("gitlab_review_lifecycle_unavailable");
    f.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(f.service.issue("run-token", new AbortController().signal)).rejects.toThrow("gitlab_review_lifecycle_unavailable");
    f.readInventory.mockResolvedValueOnce({ ...inventory, observations: [] });
    await expect(f.service.issue("run-token", new AbortController().signal)).rejects.toThrow("gitlab_review_lifecycle_unavailable");
  });
});
