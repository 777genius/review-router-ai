import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  reviewActionV2PublishedProtocolVersion,
  reviewActionV2PublishedSchemaDigest,
} from "@reviewrouter/protocol-review-action-v2";
import { authorizeGitLabReviewRun } from "./gitlab-review-run-authorization";

const revision = {
  mergeRequestIid: "5",
  headSha: "a".repeat(40),
  targetBranch: "main",
  targetSha: "b".repeat(40),
  mergeBaseSha: "c".repeat(40),
};
const input = {
  apiUrl: "https://reviewrouter.example",
  idToken: "oidc-secret",
  jobToken: "job-secret",
  requestId: `review-request-${"d".repeat(64)}`,
  pipelineId: "100",
  jobId: "200",
  revision,
  now: () => new Date("2026-12-14T00:00:00Z"),
};
const canonical = (value: unknown): string => {
  const sort = (entry: unknown): unknown =>
    Array.isArray(entry)
      ? entry.map(sort)
      : entry && typeof entry === "object"
        ? Object.fromEntries(
            Object.entries(entry)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([key, item]) => [key, sort(item)]),
          )
        : entry;
  return JSON.stringify(sort(value));
};
const facts = {
  workspaceId: "workspace",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
  pullRequestNumber: 5,
  sourceRunId: "100",
  sourceRunAttempt: "200",
  baseSha: revision.targetSha,
  mergeBaseSha: revision.mergeBaseSha,
  headSha: revision.headSha,
  reviewRevisionHash: "",
  trustDomain: "trusted_managed",
  producerReleaseId: "release",
  selectedProtocolVersion: "review_action_v2",
  schemaDigest: reviewActionV2PublishedSchemaDigest,
  workflowIdentityHash: "f".repeat(64),
  providerVoteLanes: [
    { providerKind: "codex", providerVoteIdentityHash: "e".repeat(64) },
  ],
};
facts.reviewRevisionHash = createHash("sha256")
  .update(
    canonical({
      workspaceId: facts.workspaceId,
      repositoryConnectionId: facts.repositoryConnectionId,
      scmRepositoryIdentityId: facts.scmRepositoryIdentityId,
      pullRequestNumber: 5,
      baseSha: facts.baseSha,
      mergeBaseSha: facts.mergeBaseSha,
      headSha: facts.headSha,
    }),
  )
  .digest("hex");
const limitKeys = [
  "maxWorkSlots",
  "maxAttemptsPerSlot",
  "maxObservationBytes",
  "maxObservationFindings",
  "maxProjectionBytes",
  "maxProjectionFindings",
  "maxPublicationOperations",
  "maxPublicationChunks",
  "maxPublicationBodyBytes",
  "maxRequestBatchSize",
  "maxLeaseDurationMs",
  "maxResultReportDurationMs",
  "maxReconciliationDurationMs",
];
function response() {
  return {
    protocolVersion: reviewActionV2PublishedProtocolVersion,
    schemaDigest: reviewActionV2PublishedSchemaDigest,
    result: {
      status: "authorized",
      authorizationId: "run",
      authorizationToken: "run-capability",
      producerReleaseId: "release",
      protocolLimitsProfileId: "limits",
      operationalSloProfileId: "slo",
      mutationEpoch: "1",
      expiresAt: "2026-12-14T01:00:00.000Z",
      authorizationFactsCanonicalJson: canonical(facts),
      protocolLimitsCanonicalJson: canonical(
        Object.fromEntries(limitKeys.map((key) => [key, 1])),
      ),
    },
  };
}

describe("protected GitLab review-run client", () => {
  it("binds a server capability to the exact job and review revision", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json(response(), { status: 201 }));
    const result = await authorizeGitLabReviewRun({ ...input, fetchImpl });
    expect(result).toMatchObject({
      status: "authorized",
      authorizationId: "run",
      authorizationToken: "run-capability",
    });
    const [url, options] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(
      "https://reviewrouter.example/api/gitlab/action/v1/review-run/authorize",
    );
    expect(options?.redirect).toBe("error");
    expect(JSON.parse(String(options?.body))).toEqual({
      idToken: input.idToken,
      jobToken: input.jobToken,
      requestId: input.requestId,
      ...revision,
    });
    expect(JSON.stringify(result)).not.toContain(input.idToken);
    expect(JSON.stringify(result)).not.toContain(input.jobToken);
  });
  it("preserves restored runs so execution can resume without repeating effects", async () => {
    const value = response();
    value.result.status = "restored";
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json(value));
    await expect(
      authorizeGitLabReviewRun({ ...input, fetchImpl }),
    ).resolves.toMatchObject({
      status: "restored",
      authorizationId: "run",
    });
  });
  it.each([
    ["authorized", 200],
    ["restored", 201],
  ] as const)(
    "rejects mismatched authorization status and HTTP receipt",
    async (status, httpStatus) => {
      const value = response();
      value.result.status = status;
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json(value, { status: httpStatus }));
      await expect(
        authorizeGitLabReviewRun({ ...input, fetchImpl }),
      ).rejects.toThrow("gitlab_review_run_authorization_invalid");
    },
  );
  it.each([
    { sourceRunAttempt: "201" },
    { headSha: "f".repeat(40) },
    { reviewRevisionHash: "f".repeat(64) },
    { trustDomain: "untrusted_contribution" },
    { unexpectedSecret: "do-not-return" },
  ])("rejects a drifted or unrecognized authorization fact", async (change) => {
    const value = response();
    value.result.authorizationFactsCanonicalJson = canonical({
      ...facts,
      ...change,
    });
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json(value));
    await expect(
      authorizeGitLabReviewRun({ ...input, fetchImpl }),
    ).rejects.toThrow("gitlab_review_run_authorization_invalid");
  });
  it("rejects invalid origins and does not disclose upstream errors", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response("secret-provider-error", { status: 403 }),
      );
    await expect(
      authorizeGitLabReviewRun({
        ...input,
        apiUrl: "http://remote.example",
        fetchImpl,
      }),
    ).rejects.toThrow("gitlab_review_run_api_url_invalid");
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(
      authorizeGitLabReviewRun({ ...input, fetchImpl }),
    ).rejects.toThrow("gitlab_review_run_authorization_unavailable");
  });
  it("handles a size skip and bounds the response", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json(
          { error: { code: "gitlab_review_size_exceeded" } },
          { status: 422 },
        ),
      )
      .mockResolvedValueOnce(new Response("x".repeat(131_073)));
    await expect(
      authorizeGitLabReviewRun({ ...input, fetchImpl }),
    ).resolves.toEqual({ skipped: true });
    await expect(
      authorizeGitLabReviewRun({ ...input, fetchImpl }),
    ).rejects.toThrow("gitlab_review_run_authorization_invalid");
  });
});
