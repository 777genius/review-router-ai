import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  canonicalReviewPublicationJson,
  ReviewV2ScmProvider,
  type ReviewPublicationPermitIdentity,
} from "@reviewrouter/features-review-publishing/v2";
import { GitLabPublicationLiveRevision } from "./gitlab-publication-live-revision";

describe("GitLab publication live revision", () => {
  const permit = {
    workspaceId: "workspace",
    repositoryConnectionId: "repo",
    scmRepositoryIdentityId: "identity",
    pullRequestNumber: 5,
  } as ReviewPublicationPermitIdentity;
  it("binds the current target, merge base and head to the exact publication scope", async () => {
    const revision = {
      targetSha: "a".repeat(40),
      mergeBaseSha: "b".repeat(40),
      headSha: "c".repeat(40),
    };
    const readCurrentRevision = vi.fn().mockResolvedValue(revision);
    const open = vi.fn().mockResolvedValue({ readCurrentRevision });
    const source = new GitLabPublicationLiveRevision({ open });
    const facts = {
      workspaceId: "workspace",
      repositoryConnectionId: "repo",
      scmRepositoryIdentityId: "identity",
      pullRequestNumber: 5,
      baseSha: revision.targetSha,
      mergeBaseSha: revision.mergeBaseSha,
      headSha: revision.headSha,
    };
    expect(source.provider).toBe(ReviewV2ScmProvider.GitLab);
    expect(await source.readLiveRevision(permit)).toEqual({
      baseSha: revision.targetSha,
      mergeBaseSha: revision.mergeBaseSha,
      headSha: revision.headSha,
      reviewRevisionHash: createHash("sha256")
        .update(canonicalReviewPublicationJson(facts))
        .digest("hex"),
    });
    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "workspace",
        scmRepositoryIdentityId: "identity",
      }),
    );
  });
  it("preserves an unavailable lease as an error so the worker retries", async () => {
    const source = new GitLabPublicationLiveRevision({
      open: vi.fn().mockRejectedValue(new Error("lease_unavailable")),
    });
    await expect(source.readLiveRevision(permit)).rejects.toThrow(
      "lease_unavailable",
    );
  });
});
