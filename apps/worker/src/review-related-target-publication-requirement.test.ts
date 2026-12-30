import { describe, expect, it } from "vitest";
import { ProducerReleaseState } from "@reviewrouter/features-review-run-control";
import { createRelatedTargetPublicationRequirementReader } from "./review-related-target-publication-requirement";
import type { ReviewPublicationPermitIdentity } from "@reviewrouter/features-review-publishing/v2";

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
    const read = createRelatedTargetPublicationRequirementReader({
      authorizations: {
        findReviewRunAuthorizationById: async () => authorization as never,
      },
      releases: { findProducerReleaseById: async () => release as never },
    });
    expect(await read(permit)).toBe(false);
    release.relatedTargetProfile = { extensionId: "related-target-context.v1" };
    expect(await read(permit)).toBe(true);
    release.schemaDigest = "different";
    await expect(read(permit)).rejects.toThrow(
      "related_target_publication_release_unavailable",
    );
    release = null;
    await expect(read(permit)).rejects.toThrow(
      "related_target_publication_release_unavailable",
    );
  });
});
