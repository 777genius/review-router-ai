import { describe, expect, it, vi } from "vitest";
import {
  ProducerReleaseAttestationStatus,
  ProducerReleaseState,
  type ProducerRelease,
} from "@reviewrouter/features-review-run-control";
import { reviewActionV2PublishedSchemaDigest } from "@reviewrouter/protocol-review-action-v2";
import { GitLabRuntimeReleaseResolver } from "./gitlab-runtime-release";

const image = `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}`;
const sourceCommitSha = "b".repeat(40);
const binding = { image, sourceCommitSha, producerReleaseId: "gitlab-release" };
function fixture(overrides: Record<string, unknown> = {}) {
  const release = {
    producerReleaseId: "gitlab-release",
    actionCommitSha: sourceCommitSha,
    runtimeCommitSha: sourceCommitSha,
    schemaDigest: reviewActionV2PublishedSchemaDigest,
    state: ProducerReleaseState.Registered,
    ...overrides,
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
  return {
    release,
    attestations,
    materializer,
    resolver: new GitLabRuntimeReleaseResolver(
      JSON.stringify([binding]),
      attestations,
      materializer,
    ),
  };
}

describe("GitLab runtime producer release binding", () => {
  it("resolves only the exact receipt and attested protocol producer", async () => {
    const f = fixture();
    await expect(f.resolver.resolve(image)).resolves.toBe(f.release);
    expect(f.attestations.attest).toHaveBeenCalledWith(
      expect.objectContaining({
        actionCommitSha: sourceCommitSha,
        expectedSchemaDigest: reviewActionV2PublishedSchemaDigest,
      }),
    );
    expect(f.materializer.ensureRegistered).toHaveBeenCalledWith(f.release);
    await expect(
      f.resolver.resolve(image.replace("a".repeat(64), "c".repeat(64))),
    ).rejects.toThrow("gitlab_runtime_release_unavailable");
    expect(f.materializer.ensureRegistered).toHaveBeenCalledOnce();
  });
  it.each([
    { producerReleaseId: "other" },
    { runtimeCommitSha: "c".repeat(40) },
    { actionCommitSha: "c".repeat(40) },
    { schemaDigest: "c".repeat(64) },
    { state: ProducerReleaseState.Revoked },
  ])("refuses a mismatched or revoked producer: %j", async (override) => {
    const f = fixture(override);
    await expect(f.resolver.resolve(image)).rejects.toThrow(
      "gitlab_runtime_release_unavailable",
    );
    expect(f.materializer.ensureRegistered).not.toHaveBeenCalled();
  });
  it("refuses an unregistered contract and propagates materialization failures", async () => {
    const f = fixture();
    f.attestations.attest.mockResolvedValue({
      status: ProducerReleaseAttestationStatus.Unregistered,
    });
    await expect(f.resolver.resolve(image)).rejects.toThrow(
      "gitlab_runtime_release_unavailable",
    );
    f.attestations.attest.mockResolvedValue({
      status: ProducerReleaseAttestationStatus.Attested,
      release: f.release,
    });
    f.materializer.ensureRegistered.mockRejectedValue(
      new Error("registration_conflict"),
    );
    await expect(f.resolver.resolve(image)).rejects.toThrow(
      "registration_conflict",
    );
  });
  it.each([
    "not-json",
    "[]",
    JSON.stringify([
      {
        ...binding,
        image: "ghcr.io/777genius/review-router-gitlab-runtime:v1",
      },
    ]),
    JSON.stringify([{ ...binding, sourceCommitSha: "B".repeat(40) }]),
    JSON.stringify([{ ...binding, unexpected: true }]),
    JSON.stringify([binding, binding]),
  ])("rejects malformed or ambiguous operator receipts", (raw) => {
    const f = fixture();
    expect(
      () =>
        new GitLabRuntimeReleaseResolver(raw, f.attestations, f.materializer),
    ).toThrow("gitlab_runtime_release_bindings_invalid");
  });
});
