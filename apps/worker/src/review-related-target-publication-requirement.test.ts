import { describe, expect, it } from "vitest";
import {
  ProducerReleaseState,
  ScmProvider,
} from "@reviewrouter/features-review-run-control";
import { createRelatedTargetPublicationRequirementReader } from "./review-related-target-publication-requirement";
import {
  ReviewV2ScmProvider,
  type ReviewPublicationPermitIdentity,
} from "@reviewrouter/features-review-publishing/v2";

describe("related target publication requirement", () => {
  it("uses the immutable registered release profile and rejects stale scope or release", async () => {
    const permit = {
      workspaceId: "w",
      repositoryConnectionId: "repo",
      scmRepositoryIdentityId: "scm",
      pullRequestNumber: 1,
      executionId: "exec",
      generation: 1n,
      authorizationId: "auth",
      producerReleaseId: "release",
      reviewedHeadSha: "a".repeat(40),
      reviewRevisionHash: "b".repeat(64),
      projectionHash: "c".repeat(64),
    } as ReviewPublicationPermitIdentity;
    const authorization = {
      ...permit,
      headSha: "a".repeat(40),
      schemaDigest: "digest",
    };
    let release: {
      producerReleaseId: string;
      state: ProducerReleaseState;
      schemaDigest: string;
      relatedTargetProfile: object | null;
    } | null = {
      producerReleaseId: "release",
      state: ProducerReleaseState.Registered,
      schemaDigest: "digest",
      relatedTargetProfile: null,
    };
    let identity: {
      scmRepositoryIdentityId: string;
      currentWorkspaceId: string;
      currentRepositoryConnectionId: string;
      provider: ScmProvider;
    } | null = {
      scmRepositoryIdentityId: permit.scmRepositoryIdentityId,
      currentWorkspaceId: permit.workspaceId,
      currentRepositoryConnectionId: permit.repositoryConnectionId,
      provider: ScmProvider.GitHub,
    };
    const read = createRelatedTargetPublicationRequirementReader({
      authorizations: {
        findReviewRunAuthorizationById: async () => authorization as never,
      },
      releases: { findProducerReleaseById: async () => release as never },
      identities: {
        findScmRepositoryIdentityById: async () => identity as never,
      },
    });
    expect(await read(permit, ReviewV2ScmProvider.GitHub)).toBe(false);
    release.relatedTargetProfile = { extensionId: "related-target-context.v1" };
    expect(await read(permit, ReviewV2ScmProvider.GitHub)).toBe(false);
    await expect(read(permit, ReviewV2ScmProvider.GitLab)).rejects.toThrow(
      "related_target_publication_identity_unavailable",
    );
    identity.provider = ScmProvider.GitLab;
    expect(await read(permit, ReviewV2ScmProvider.GitLab)).toBe(true);
    identity.currentWorkspaceId = "other";
    await expect(read(permit, ReviewV2ScmProvider.GitLab)).rejects.toThrow(
      "related_target_publication_identity_unavailable",
    );
    identity = null;
    await expect(read(permit, ReviewV2ScmProvider.GitLab)).rejects.toThrow(
      "related_target_publication_identity_unavailable",
    );
    release.schemaDigest = "different";
    await expect(read(permit, ReviewV2ScmProvider.GitLab)).rejects.toThrow(
      "related_target_publication_release_unavailable",
    );
    release = null;
    await expect(read(permit, ReviewV2ScmProvider.GitLab)).rejects.toThrow(
      "related_target_publication_release_unavailable",
    );
  });
});
