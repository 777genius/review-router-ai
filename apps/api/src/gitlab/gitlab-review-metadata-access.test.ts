import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import {
  ReviewRunAuthorizationTokenResolutionStatus,
  ReviewTrustDomain,
  type ReviewRunAuthorization,
} from "@reviewrouter/features-review-run-control";
import { registerReviewRunCheckoutRoute } from "../review-run-gateway-checkout";
import { createGitLabReviewMetadataAccess } from "./gitlab-review-metadata-access";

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
  trustDomain: ReviewTrustDomain.TrustedManaged,
} as ReviewRunAuthorization;
const target = {
  projectId: "123",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
};
const metadata = {
  number: 5,
  title: "Title",
  body: "Body",
  author: "author",
  draft: false,
  labels: ["bug"],
  baseSha: auth.baseSha,
  mergeBaseSha: auth.mergeBaseSha,
  headSha: auth.headSha,
};

function fixture() {
  const resolve = vi
    .fn()
    .mockResolvedValue({
      status: ReviewRunAuthorizationTokenResolutionStatus.Valid,
      authorization: auth,
    });
  const confirm = vi.fn().mockResolvedValue(true);
  const readMetadata = vi.fn().mockResolvedValue(metadata);
  const readTarget = vi.fn().mockResolvedValue(target);
  const service = createGitLabReviewMetadataAccess({
    authorizations: { resolveReviewRunAuthorizationToken: resolve },
    readTarget,
    confirmAuthority: confirm,
    readMetadata,
    maxInFlight: 2,
    timeoutMs: 10000,
  });
  return { service, resolve, confirm, readMetadata, readTarget };
}

describe("GitLab review metadata access", () => {
  it("serves only exact-run metadata after rechecking authority", async () => {
    const f = fixture();
    const app = Fastify();
    await registerReviewRunCheckoutRoute(app, f.service);
    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/gitlab/action/v1/review-run/metadata",
        headers: {
          authorization: "Bearer run-token",
          "content-type": "application/json",
        },
        payload: "{}",
      });
      expect(response.statusCode).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.json()).toEqual(metadata);
      expect(response.body).not.toContain("run-token");
      expect(f.confirm).toHaveBeenCalledTimes(2);
      expect(f.resolve).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });
  it("withholds metadata if authority or revision changes during the read", async () => {
    const f = fixture();
    f.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(
      f.service.issue("run-token", new AbortController().signal),
    ).rejects.toThrow("gitlab_review_metadata_unavailable");
    const changed = fixture();
    changed.readMetadata.mockResolvedValue({
      ...metadata,
      headSha: "f".repeat(40),
    });
    await expect(
      changed.service.issue("run-token", new AbortController().signal),
    ).rejects.toThrow("gitlab_review_metadata_unavailable");
  });
});
