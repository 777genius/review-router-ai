import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import type { GitLabReviewRunAuthorization } from "./gitlab-review-run-authorization";
import { registerGitLabReviewRunAuthorizationRoute } from "./gitlab-review-run-authorization-route";
import { reviewActionV2AbsoluteProtocolMaxima } from "../review-action-v2-protocol-policy";

const input = {
  idToken: "oidc-secret",
  jobToken: "job-secret",
  requestId: "request",
  mergeRequestIid: "5",
  headSha: "a".repeat(40),
  targetBranch: "main",
  targetSha: "b".repeat(40),
  mergeBaseSha: "c".repeat(40),
};
function fixture() {
  const authorize = vi.fn().mockResolvedValue({
    status: "authorized",
    token: { token: "scoped-capability" },
    protocolLimits: reviewActionV2AbsoluteProtocolMaxima,
    authorization: {
      authorizationId: "run",
      producerReleaseId: "release",
      protocolLimitsProfileId: "limits",
      operationalSloProfileId: "slo",
      mutationEpoch: 1n,
      expiresAt: new Date("2026-12-14T15:00:00Z"),
      workspaceId: "workspace",
      repositoryConnectionId: "repository",
      scmRepositoryIdentityId: "identity",
      pullRequestNumber: 5,
      sourceRunId: "100",
      sourceRunAttempt: "200",
      baseSha: input.targetSha,
      mergeBaseSha: input.mergeBaseSha,
      headSha: input.headSha,
      reviewRevisionHash: "d".repeat(64),
      trustDomain: "trusted_managed",
      providerVoteLanes: [],
      runtimeSnapshotCanonicalJson: "internal-snapshot-secret",
      oidcReplayKeyHash: "internal-replay-hash",
    },
  });
  return {
    authorize,
    service: { authorize } as unknown as Pick<
      GitLabReviewRunAuthorization,
      "authorize"
    >,
  };
}

describe("GitLab review-run authorization route", () => {
  it("uses the server audience and returns only the scoped capability and public facts", async () => {
    const app = Fastify(),
      f = fixture();
    try {
      await registerGitLabReviewRunAuthorizationRoute(app, {
        service: f.service,
        audience: "server-audience",
      });
      const response = await app.inject({
        method: "POST",
        url: "/api/gitlab/action/v1/review-run/authorize",
        payload: input,
      });
      expect(response.statusCode).toBe(201);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.json().result.authorizationToken).toBe(
        "scoped-capability",
      );
      expect(f.authorize).toHaveBeenCalledWith({
        ...input,
        audience: "server-audience",
      });
      for (const secret of [
        input.idToken,
        input.jobToken,
        "internal-snapshot-secret",
        "internal-replay-hash",
      ])
        expect(response.body).not.toContain(secret);
    } finally {
      await app.close();
    }
  });
  it("does not accept a caller-supplied audience or expose denial details", async () => {
    const app = Fastify(),
      f = fixture();
    try {
      await registerGitLabReviewRunAuthorizationRoute(app, {
        service: f.service,
        audience: "server",
      });
      const forged = await app.inject({
        method: "POST",
        url: "/api/gitlab/action/v1/review-run/authorize",
        payload: { ...input, audience: "attacker" },
      });
      expect(forged.statusCode).toBe(400);
      expect(f.authorize).not.toHaveBeenCalled();
      f.authorize.mockRejectedValueOnce(new Error("sensitive-provider-error"));
      const denied = await app.inject({
        method: "POST",
        url: "/api/gitlab/action/v1/review-run/authorize",
        payload: input,
      });
      expect(denied.statusCode).toBe(403);
      expect(denied.body).not.toContain("sensitive-provider-error");
      f.authorize.mockResolvedValueOnce({ status: "skipped" });
      const skipped = await app.inject({
        method: "POST",
        url: "/api/gitlab/action/v1/review-run/authorize",
        payload: input,
      });
      expect(skipped.statusCode).toBe(422);
      expect(skipped.json()).toEqual({
        error: { code: "gitlab_review_size_exceeded" },
      });
    } finally {
      await app.close();
    }
  });
});
