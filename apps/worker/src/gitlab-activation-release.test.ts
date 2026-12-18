import { describe, expect, it, vi } from "vitest";
import {
  ProducerReleaseAttestationStatus,
  ProducerReleaseState,
  type ProducerRelease,
} from "@reviewrouter/features-review-run-control";
import { reviewActionV2PublishedSchemaDigest } from "@reviewrouter/protocol-review-action-v2";
import { GitLabActivationRelease } from "./gitlab-activation-release";

const image = `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}`;
const binding = {
  image,
  imageSourceCommitSha: "b".repeat(40),
  producerActionCommitSha: "c".repeat(40),
  producerRuntimeCommitSha: "d".repeat(40),
  producerReleaseId: "gitlab-release",
};

describe("GitLab activation release", () => {
  it("requires the exact image and registers the same compiled producer as run authorization", async () => {
    const release = {
      producerReleaseId: binding.producerReleaseId,
      actionCommitSha: binding.producerActionCommitSha,
      runtimeCommitSha: binding.producerRuntimeCommitSha,
      schemaDigest: reviewActionV2PublishedSchemaDigest,
      state: ProducerReleaseState.Registered,
    } as ProducerRelease;
    const attestations = {
      attest: vi
        .fn()
        .mockResolvedValue({
          status: ProducerReleaseAttestationStatus.Attested,
          release,
        }),
    };
    const materializer = {
      ensureRegistered: vi.fn().mockResolvedValue(undefined),
    };
    const resolve = new GitLabActivationRelease(
      JSON.stringify([binding]),
      image,
      attestations,
      materializer,
    );
    await expect(resolve.inspect()).resolves.toBe(release);
    expect(materializer.ensureRegistered).toHaveBeenCalledWith(release);
    attestations.attest.mockResolvedValue({
      status: ProducerReleaseAttestationStatus.Revoked,
    });
    await expect(resolve.inspect()).rejects.toThrow(
      "gitlab_runtime_release_unavailable",
    );
    await expect(
      new GitLabActivationRelease(
        JSON.stringify([binding]),
        image.replace("a".repeat(64), "e".repeat(64)),
        attestations,
        materializer,
      ).inspect(),
    ).rejects.toThrow("gitlab_runtime_release_unavailable");
  });
});
