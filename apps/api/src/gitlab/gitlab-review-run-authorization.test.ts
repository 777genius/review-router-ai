import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ReviewRequestAdmissionState,
  ReviewRequestedIntentState,
} from "@reviewrouter/features-review-executions";
import {
  ReviewRunAuthorizationUseCaseStatus,
  ReviewTrustDomain,
  canonicalReviewProtocolLimits,
} from "@reviewrouter/features-review-run-control";
import { reviewActionV2PublishedSchemaDigest } from "@reviewrouter/protocol-review-action-v2";
import { GitLabReviewRunAuthorization } from "./gitlab-review-run-authorization";
import { reviewActionV2AbsoluteProtocolMaxima } from "../review-action-v2-protocol-policy";

const mock = vi.hoisted(() => ({ facts: vi.fn() }));
vi.mock("./gitlab-review-run-facts", () => ({
  resolveGitLabReviewRunFacts: mock.facts,
}));
const facts = {
  workspaceId: "workspace",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
  pullRequestNumber: 5,
  sourceRunId: "100",
  sourceRunAttempt: "200",
  requestId: "request",
  baseSha: "a".repeat(40),
  mergeBaseSha: "b".repeat(40),
  headSha: "c".repeat(40),
  reviewRevisionHash: "d".repeat(64),
  workflowIdentityHash: "e".repeat(64),
  runtimeImage: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"f".repeat(64)}`,
  projectId: "123",
  publisherAccountId: "57",
  targetBranch: "main",
  bindingVersion: 1,
  expiresAt: new Date("2026-12-14T15:00:00Z"),
};
const input = {
  idToken: "synthetic-oidc",
  jobToken: "synthetic-job-token",
  audience: "reviewrouter",
  requestId: "request",
  mergeRequestIid: "5",
  headSha: facts.headSha,
  targetBranch: "main",
  targetSha: facts.baseSha,
  mergeBaseSha: facts.mergeBaseSha,
};
function fixture() {
  const limits = {
    ...reviewActionV2AbsoluteProtocolMaxima,
    protocolLimitsProfileId: "limits",
    mutationEpoch: 1n,
    limitsDigest: "",
  };
  limits.limitsDigest = createHash("sha256")
    .update(canonicalReviewProtocolLimits(limits))
    .digest("hex");
  const intent = {
    ...facts,
    state: ReviewRequestedIntentState.AwaitingAuthorization,
    authorizationId: null,
    executionId: null,
    supersededByRequestId: null,
    admission: {
      state: ReviewRequestAdmissionState.Admitted,
      decisionHash: "decision",
    },
    revision: {
      baseSha: facts.baseSha,
      mergeBaseSha: facts.mergeBaseSha,
      headSha: facts.headSha,
      reviewRevisionHash: facts.reviewRevisionHash,
    },
  };
  const authorization = {
    workspaceId: facts.workspaceId,
    repositoryConnectionId: facts.repositoryConnectionId,
    scmRepositoryIdentityId: facts.scmRepositoryIdentityId,
    pullRequestNumber: facts.pullRequestNumber,
    sourceRunId: facts.sourceRunId,
    sourceRunAttempt: facts.sourceRunAttempt,
    workflowIdentityHash: facts.workflowIdentityHash,
    baseSha: facts.baseSha,
    mergeBaseSha: facts.mergeBaseSha,
    headSha: facts.headSha,
    reviewRevisionHash: facts.reviewRevisionHash,
    trustDomain: ReviewTrustDomain.TrustedManaged,
    producerReleaseId: "release",
    schemaDigest: reviewActionV2PublishedSchemaDigest,
    authorizationId: "run",
    protocolLimitsProfileId: "limits",
  };
  const d = {
    facts: {},
    admission: {
      evaluate: vi
        .fn()
        .mockResolvedValue({ status: "admitted", decisionHash: "decision" }),
    },
    intents: {
      findByRepositorySourceRunIdentity: vi.fn().mockResolvedValue(intent),
    },
    releases: {
      resolve: vi.fn().mockResolvedValue({ producerReleaseId: "release" }),
    },
    authorizations: {
      authorizeReviewRun: vi.fn().mockResolvedValue({
        status: ReviewRunAuthorizationUseCaseStatus.Authorized,
        authorization,
        token: { token: "run-capability" },
        protocolLimits: limits,
      }),
      resolveReviewRunAuthorizationToken: vi.fn().mockResolvedValue({
        status: "valid",
        authorization,
      }),
      renewReviewRunAuthorization: vi.fn().mockResolvedValue({
        status: "renewed",
        authorization,
        token: { token: "renewed-capability" },
        protocolLimits: limits,
      }),
    },
    onDenied: vi.fn(),
    providerVoteLanes: [
      { providerKind: "codex", providerVoteIdentityHash: "1".repeat(64) },
    ],
    authorizationTtlMs: 60_000,
    maxAuthorizationLifetimeMs: 600_000,
  };
  return {
    intent,
    authorization,
    limits,
    d,
    service: new GitLabReviewRunAuthorization(
      d as unknown as ConstructorParameters<
        typeof GitLabReviewRunAuthorization
      >[0],
    ),
  };
}
beforeEach(() => {
  mock.facts.mockReset().mockResolvedValue(facts);
});

describe("GitLab protected review run authorization", () => {
  it("binds admission, exact image and revision to the existing account gateway authority", async () => {
    const f = fixture();
    await expect(f.service.authorize(input)).resolves.toMatchObject({
      status: "authorized",
      token: { token: "run-capability" },
    });
    expect(f.d.releases.resolve).toHaveBeenCalledWith(facts.runtimeImage);
    expect(f.d.authorizations.authorizeReviewRun).toHaveBeenCalledWith(
      expect.objectContaining({
        modelTransport: "account_gateway",
        producerReleaseId: "release",
        verifiedIdentity: expect.objectContaining({
          repositoryConnectionId: "repository",
          sourceRunId: "100",
          sourceRunAttempt: "200",
          trustDomain: "trusted_managed",
        }),
      }),
    );
    const call = JSON.stringify(
      f.d.authorizations.authorizeReviewRun.mock.calls,
    );
    expect(call).not.toContain(input.idToken);
    expect(call).not.toContain(input.jobToken);
    expect(mock.facts).toHaveBeenCalledTimes(3);
  });
  it("does not authorize a skipped or changed intent", async () => {
    const f = fixture();
    f.d.admission.evaluate.mockResolvedValueOnce({
      status: "skipped",
      reason: "max_changed_lines_exceeded",
    });
    await expect(f.service.authorize(input)).resolves.toMatchObject({
      status: "skipped",
    });
    expect(mock.facts).not.toHaveBeenCalled();
    f.d.intents.findByRepositorySourceRunIdentity.mockResolvedValueOnce({
      ...f.intent,
      admission: { ...f.intent.admission, decisionHash: "other" },
    });
    await expect(f.service.authorize(input)).rejects.toThrow(
      "gitlab_review_authorization_changed",
    );
    expect(f.d.authorizations.authorizeReviewRun).not.toHaveBeenCalled();
  });
  it("withholds the capability if the protected revision changes after authorization", async () => {
    const f = fixture();
    mock.facts
      .mockResolvedValueOnce(facts)
      .mockResolvedValueOnce(facts)
      .mockResolvedValueOnce({ ...facts, headSha: "9".repeat(40) });
    await expect(f.service.authorize(input)).rejects.toThrow(
      "gitlab_review_authorization_changed",
    );
    expect(f.d.authorizations.authorizeReviewRun).toHaveBeenCalledOnce();
  });
  it("does not return a mismatched or denied run capability", async () => {
    const f = fixture();
    f.d.authorizations.authorizeReviewRun.mockResolvedValueOnce({
      status: "denied",
      reason: "mutation_authority_unavailable",
    });
    await expect(f.service.authorize(input)).rejects.toThrow(
      "gitlab_review_authorization_denied",
    );
    expect(f.d.onDenied).toHaveBeenCalledWith("mutation_authority_unavailable");
    f.d.authorizations.authorizeReviewRun.mockResolvedValueOnce({
      status: "denied",
      reason: "untrusted upstream text",
    });
    await expect(f.service.authorize(input)).rejects.toThrow(
      "gitlab_review_authorization_denied",
    );
    expect(f.d.onDenied).toHaveBeenLastCalledWith("unavailable");
    f.d.authorizations.authorizeReviewRun.mockResolvedValueOnce({
      status: "authorized",
      authorization: { ...f.authorization, sourceRunId: "other" },
      token: { token: "capability" },
      protocolLimits: f.limits,
    });
    await expect(f.service.authorize(input)).rejects.toThrow(
      "gitlab_review_authorization_invalid",
    );
  });
  it("rejects a dispatched request linked to a different authorization", async () => {
    const f = fixture();
    f.d.intents.findByRepositorySourceRunIdentity.mockResolvedValue({
      ...f.intent,
      state: ReviewRequestedIntentState.Dispatched,
      authorizationId: "other",
      executionId: "execution",
    });
    await expect(f.service.authorize(input)).rejects.toThrow(
      "gitlab_review_authorization_changed",
    );
  });
  it("renews the exact protected job without passing its credentials to run control", async () => {
    const f = fixture();
    f.d.intents.findByRepositorySourceRunIdentity.mockResolvedValue({
      ...f.intent,
      state: ReviewRequestedIntentState.Dispatched,
      authorizationId: "run",
      executionId: "execution",
    });
    const renewal = {
      ...input,
      authorizationId: "run",
      authorizationToken: "run-capability",
      idempotencyKey: "renew:key",
      renewalRequestId: "renew-1",
      requestedTtlMs: 30_000,
    };
    await expect(f.service.renew(renewal)).resolves.toMatchObject({
      status: "renewed",
      token: { token: "renewed-capability" },
    });
    const call = JSON.stringify(
      f.d.authorizations.renewReviewRunAuthorization.mock.calls,
    );
    expect(call).not.toContain(input.idToken);
    expect(call).not.toContain(input.jobToken);
    f.d.authorizations.resolveReviewRunAuthorizationToken.mockResolvedValueOnce(
      { status: "expired" },
    );
    await expect(f.service.renew(renewal)).rejects.toThrow(
      "gitlab_review_authorization_denied",
    );
    f.d.intents.findByRepositorySourceRunIdentity.mockResolvedValueOnce({
      ...f.intent,
      state: ReviewRequestedIntentState.Dispatched,
      authorizationId: "different-run",
    });
    await expect(f.service.renew(renewal)).rejects.toThrow(
      "gitlab_review_authorization_changed",
    );
    expect(
      f.d.authorizations.renewReviewRunAuthorization,
    ).toHaveBeenCalledOnce();
  });
  it("recovers a lost renewal response only through the same restored protected run", async () => {
    const f = fixture();
    f.d.authorizations.resolveReviewRunAuthorizationToken.mockResolvedValueOnce(
      { status: "claim_drift" },
    );
    f.d.authorizations.authorizeReviewRun.mockResolvedValueOnce({
      status: "restored",
      authorization: f.authorization,
      token: { token: "recovered" },
      protocolLimits: f.limits,
    });
    f.d.authorizations.renewReviewRunAuthorization.mockResolvedValueOnce({
      status: "restored",
      authorization: f.authorization,
      token: { token: "renewed-capability" },
      protocolLimits: f.limits,
    });
    await expect(
      f.service.renew({
        ...input,
        authorizationId: "run",
        authorizationToken: "old-capability",
        idempotencyKey: "renew:key",
        renewalRequestId: "renew-1",
        requestedTtlMs: 30_000,
      }),
    ).resolves.toMatchObject({ status: "restored" });
  });
  it("withholds a renewed token if the protected revision changes", async () => {
    const f = fixture();
    mock.facts
      .mockResolvedValueOnce(facts)
      .mockResolvedValueOnce({ ...facts, headSha: "9".repeat(40) });
    await expect(
      f.service.renew({
        ...input,
        authorizationId: "run",
        authorizationToken: "run-capability",
        idempotencyKey: "renew:key",
        renewalRequestId: "renew-1",
        requestedTtlMs: 30_000,
      }),
    ).rejects.toThrow("gitlab_review_authorization_changed");
  });
  it("withholds a renewal that has already been superseded", async () => {
    const f = fixture();
    f.d.authorizations.resolveReviewRunAuthorizationToken
      .mockResolvedValueOnce({
        status: "valid",
        authorization: f.authorization,
      })
      .mockResolvedValueOnce({ status: "claim_drift" });
    await expect(
      f.service.renew({
        ...input,
        authorizationId: "run",
        authorizationToken: "run-capability",
        idempotencyKey: "renew:key",
        renewalRequestId: "renew-1",
        requestedTtlMs: 30_000,
      }),
    ).rejects.toThrow("gitlab_review_authorization_changed");
  });
});
