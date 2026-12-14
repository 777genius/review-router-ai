import Fastify from "fastify";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { GitLabReviewRunAuthorization } from "./gitlab-review-run-authorization";
import { registerGitLabReviewRunAuthorizationRoute } from "./gitlab-review-run-authorization-route";
import { reviewActionV2AbsoluteProtocolMaxima } from "../review-action-v2-protocol-policy";
import { canonicalJson } from "@reviewrouter/features-review-run-control";
import { reviewActionV2PublishedSchemaDigest } from "@reviewrouter/protocol-review-action-v2";
import { authorizeGitLabReviewRun } from "../../../../packages/features/review-publishing/src/interface/cli/gitlab-review-run-authorization";

const input = {
  idToken: "oidc-secret",
  jobToken: "job-secret",
  requestId: `review-request-${"d".repeat(64)}`,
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
      workflowIdentityHash: "e".repeat(64),
      baseSha: input.targetSha,
      mergeBaseSha: input.mergeBaseSha,
      headSha: input.headSha,
      reviewRevisionHash: createHash("sha256")
        .update(
          canonicalJson({
            workspaceId: "workspace",
            repositoryConnectionId: "repository",
            scmRepositoryIdentityId: "identity",
            pullRequestNumber: 5,
            baseSha: input.targetSha,
            mergeBaseSha: input.mergeBaseSha,
            headSha: input.headSha,
          }),
        )
        .digest("hex"),
      trustDomain: "trusted_managed",
      selectedProtocolVersion: "review_action_v2",
      schemaDigest: reviewActionV2PublishedSchemaDigest,
      providerVoteLanes: [
        { providerKind: "codex", providerVoteIdentityHash: "a".repeat(64) },
      ],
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
      expect(
        JSON.parse(response.json().result.authorizationFactsCanonicalJson),
      ).toMatchObject({
        producerReleaseId: "release",
        workflowIdentityHash: "e".repeat(64),
      });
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

  it("returns an authorization consumed by the GitLab client", async () => {
    const app = Fastify(),
      f = fixture();
    try {
      await registerGitLabReviewRunAuthorizationRoute(app, {
        service: f.service,
        audience: "server",
      });
      const fetchImpl: typeof fetch = async (url, options) => {
        const response = await app.inject({
          method: "POST",
          url: new URL(String(url)).pathname,
          payload: options?.body as string,
          headers: { "content-type": "application/json" },
        });
        return new Response(response.body, {
          status: response.statusCode,
          headers: response.headers as Record<string, string>,
        });
      };
      const result = await authorizeGitLabReviewRun({
        apiUrl: "https://reviewrouter.example",
        idToken: input.idToken,
        jobToken: input.jobToken,
        requestId: input.requestId,
        pipelineId: "100",
        jobId: "200",
        revision: {
          mergeRequestIid: input.mergeRequestIid,
          headSha: input.headSha,
          targetBranch: input.targetBranch,
          targetSha: input.targetSha,
          mergeBaseSha: input.mergeBaseSha,
        },
        fetchImpl,
        now: () => new Date("2026-12-14T00:00:00Z"),
      });
      expect(result).toMatchObject({
        authorizationId: "run",
        authorizationToken: "scoped-capability",
      });
    } finally {
      await app.close();
    }
  });
});
