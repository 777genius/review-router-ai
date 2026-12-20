import { describe, expect, it, vi } from "vitest";
import { CurrentReviewRevisionStatus } from "@reviewrouter/features-review-executions";
import type { ReviewRunAuthorization } from "@reviewrouter/features-review-run-control";
import { createReviewRunGatewayCurrentAuthority } from "./review-run-gateway-current-authority";
import { ReviewRunAuthorityUnavailableError } from "./review-run-gateway-relay";

const authorization = {
  workspaceId: "workspace",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
  pullRequestNumber: 5,
  baseSha: "c".repeat(40),
  mergeBaseSha: "b".repeat(40),
  headSha: "a".repeat(40),
  reviewRevisionHash: "hash",
} as ReviewRunAuthorization;
const revision = {
  baseSha: authorization.baseSha,
  mergeBaseSha: authorization.mergeBaseSha,
  headSha: authorization.headSha,
  reviewRevisionHash: authorization.reviewRevisionHash,
};

function authority(result: unknown) {
  const resolve = vi.fn(async () => result as never);
  const hasCurrentLocalScope = vi.fn(async () => true);
  return {
    check: createReviewRunGatewayCurrentAuthority({
      resolve,
      hasCurrentLocalScope,
    }),
    resolve,
    hasCurrentLocalScope,
  };
}

describe("createReviewRunGatewayCurrentAuthority", () => {
  it("throws the retryable error only for a transient unavailable check", async () => {
    await expect(
      authority({
        status: CurrentReviewRevisionStatus.Unavailable,
        transient: true,
      }).check(authorization, "full"),
    ).rejects.toBeInstanceOf(ReviewRunAuthorityUnavailableError);
  });

  it("keeps a final unavailable or different revision a plain denial", async () => {
    await expect(
      authority({ status: CurrentReviewRevisionStatus.Unavailable }).check(
        authorization,
        "full",
      ),
    ).resolves.toBe(false);
    await expect(
      authority({
        status: CurrentReviewRevisionStatus.Found,
        revision: { ...revision, headSha: "d".repeat(40) },
      }).check(authorization, "full"),
    ).resolves.toBe(false);
  });

  it("accepts the exact current revision and uses the local scope for local checks", async () => {
    const f = authority({
      status: CurrentReviewRevisionStatus.Found,
      revision,
    });
    await expect(f.check(authorization, "full")).resolves.toBe(true);
    expect(f.resolve).toHaveBeenCalledWith({
      workspaceId: "workspace",
      repositoryConnectionId: "repository",
      scmRepositoryIdentityId: "identity",
      pullRequestNumber: 5,
    });
    await expect(f.check(authorization, "local")).resolves.toBe(true);
    expect(f.resolve).toHaveBeenCalledTimes(1);
    expect(f.hasCurrentLocalScope).toHaveBeenCalledTimes(1);
  });
});
