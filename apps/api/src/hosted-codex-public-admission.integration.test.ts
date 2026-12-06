import {
  workspacePolicyFixture,
  workspaceProviderFixture,
} from "../../../packages/features/review-config/src/tests/current-policy-fixture";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@reviewrouter/platform-db";
import type { GitHubActionsOidcClaims } from "@reviewrouter/features-action-control-plane";
import { PrismaActionControlPlaneRepository } from "@reviewrouter/features-action-control-plane";
import { canonicalJson } from "@reviewrouter/features-review-run-control";
import { hostedPoolWorkflowSchemaVersion } from "@reviewrouter/features-workflow-provisioning";
import { PrismaHostedCodexGrantAdmission } from "./prisma-hosted-codex-grant-admission.js";

const headSha = "a".repeat(40);
const review = {
  workspaceId: "workspace",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "scm",
  pullRequestNumber: 42,
  baseSha: "b".repeat(40),
  mergeBaseSha: "c".repeat(40),
  headSha,
};
const request = {
  claims: {
    repository_id: "123",
    run_id: "10",
    run_attempt: "1",
    ref: "refs/pull/42/merge",
    workflow_sha: headSha,
  } as GitHubActionsOidcClaims,
  bindingId: "binding",
  bindingVersion: 1,
  providerInstanceId: "hosted-pool:repository:123",
  workflowSchemaVersion: hostedPoolWorkflowSchemaVersion,
  now: new Date(),
};
afterEach(() => vi.restoreAllMocks());

function fixture(visibility: string, observed: Record<string, unknown> = {}) {
  vi.spyOn(
    PrismaActionControlPlaneRepository.prototype,
    "findRuntimeReviewConfiguration",
  ).mockResolvedValue({
    version: 1,
    workspaceVersion: 1,
    repositoryVersion: 1,
    effectivePolicyDigest: "sha256:" + "a".repeat(64),
    config: {
      ...workspacePolicyFixture,
      providers: [
        {
          ...workspaceProviderFixture,
          kind: "codex",
          authMode: "codex_subscription_oauth_hosted_pool",
          model: "gpt-5.5",
        },
      ],
    },
    source: "repository",
  });
  const repository = {
    id: "repository",
    workspaceId: "workspace",
    scmRepositoryIdentityId: "scm",
    githubRepositoryId: 123n,
    owner: "owner",
    name: "repo",
    fullName: "owner/repo",
    visibility,
    selected: true,
    archived: false,
    installation: { githubInstallationId: 456n, status: "active" },
    hostedCodexBindings: [
      {
        id: "binding",
        status: "active",
        revision: 1n,
        workflowPath: ".github/workflows/reviewrouter-codex.yml",
        workflowActionRef: `777genius/review-router@${"d".repeat(40)}`,
        workflowSourceCommitSha: "e".repeat(40),
        workflowSourceBlobSha: "f".repeat(40),
        workflowSourceSha256: "1".repeat(64),
        workflowSemanticSha256: "2".repeat(64),
        workflowSourceTrust: "trusted_default_branch_revision",
        attestedGithubRepositoryId: 123n,
        attestedBindingRevision: 1n,
        pool: { status: "active", authzEpoch: 1n },
      },
    ],
  };
  const schedulingRows = [
    { scopeKey: "workspace", paused: false },
    { scopeKey: "repo:repository", paused: false },
  ];
  const prisma = {
    $transaction: vi.fn(
      async (callback: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
        callback(prisma),
    ),
    $queryRaw: vi.fn(async (query: TemplateStringsArray) => {
      const sql = query.join("");
      if (sql.includes("pg_advisory_xact_lock_shared")) return [{ locked: 1 }];
      if (sql.includes('FROM "ReviewSchedulingPause"')) return schedulingRows;
      throw new Error("unexpected_public_admission_fixture_query");
    }),
    repositoryConnection: { findFirst: vi.fn(async () => repository) },
    hostedCodexRuntimeGate: {
      findUnique: vi.fn(async () => ({ status: "active", authzEpoch: 1n })),
    },
    reviewRequestedIntent: {
      findFirst: vi.fn(
        async (): Promise<{
          readonly requestId: string;
          readonly workspaceId: string;
          readonly repositoryConnectionId: string;
          readonly scmRepositoryIdentityId: string;
          readonly pullRequestNumber: number;
          readonly baseSha: string;
          readonly mergeBaseSha: string;
          readonly headSha: string;
          readonly reviewRevisionHash: string;
          readonly sourceRunId: string | null;
          readonly sourceRunAttempt: string | null;
        } | null> => ({
          ...review,
          requestId: "request",
          reviewRevisionHash: createHash("sha256")
            .update(canonicalJson(review))
            .digest("hex"),
          sourceRunId: "10",
          sourceRunAttempt: "1",
        }),
      ),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
  };
  const reader = {
    readPullRequestAuthority: vi.fn(async () => ({
      number: 42,
      state: "open",
      baseRepositoryId: "123",
      headRepositoryId: "123",
      baseSha: review.baseSha,
      headSha,
      mergeCommitSha: "e".repeat(40),
      ...observed,
    })),
    readMergeBaseSha: vi.fn<
      (input: {
        githubInstallationId: string;
        owner: string;
        repository: string;
        baseSha: string;
        headSha: string;
      }) => Promise<string>
    >(async () => review.mergeBaseSha),
    readWorkflowAtRevision: vi.fn(async ({ revisionSha }) => ({
      commitSha: revisionSha,
      blobSha: "3".repeat(40),
      contents: "fixture source",
    })),
  };
  return {
    reader,
    repository,
    prisma,
    schedulingRows,
    resolver: new PrismaHostedCodexGrantAdmission(
      prisma as unknown as PrismaClient,
      reader,
      hostedPoolWorkflowSchemaVersion,
    ),
  };
}

describe("main integration: authoritative public admission", () => {
  it.each(["public", "private", "internal"])(
    "resolves %s using a server GitHub observation",
    async (visibility) => {
      const f = fixture(visibility);
      await expect(f.resolver.resolve(request)).resolves.toMatchObject({
        visibility,
        workspaceId: "workspace",
        reviewHeadSha: headSha,
        workflowJobSource: `777genius/review-router/.github/workflows/reviewrouter-t0-reusable.yml@${"d".repeat(40)}`,
        workflowExecutionSource: `777genius/review-router/.github/workflows/reviewrouter-execution-reusable.yml@${"d".repeat(40)}`,
      });
      expect(f.reader.readPullRequestAuthority).toHaveBeenCalledWith({
        githubInstallationId: "456",
        owner: "owner",
        repository: "repo",
        pullRequestNumber: 42,
      });
      expect(f.prisma.reviewRequestedIntent.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            workspaceId: "workspace",
            repositoryConnectionId: "repository",
            sourceRunId: "10",
            sourceRunAttempt: "1",
            admissionState: "admitted",
          }),
        }),
      );
    },
  );
  it.each([
    { headRepositoryId: "999" },
    { headRepositoryId: null },
    { baseRepositoryId: "999" },
    { number: 43 },
    { state: "closed" },
    { headSha: "9".repeat(40) },
  ])(
    "denies forged fork/client checks against actual server facts: %j",
    async (observed) => {
      const f = fixture("public", observed);
      const forgedClient = { ...request, sameRepository: true, fork: false };
      await expect(f.resolver.resolve(forgedClient)).rejects.toThrow(
        "hosted_pull_request_authority_mismatch",
      );
      expect(f.reader.readWorkflowAtRevision).not.toHaveBeenCalled();
    },
  );
  it("fails closed when the server cannot fetch PR authority", async () => {
    const f = fixture("public");
    f.reader.readPullRequestAuthority.mockRejectedValue(
      new Error("hosted_pull_request_authority_unavailable"),
    );
    await expect(f.resolver.resolve(request)).rejects.toThrow(
      "hosted_pull_request_authority_unavailable",
    );
    expect(f.reader.readWorkflowAtRevision).not.toHaveBeenCalled();
  });
  it("rejects archived repository state before the authority fetch", async () => {
    const f = fixture("public");
    f.repository.archived = true;
    await expect(f.resolver.resolve(request)).rejects.toThrow(
      "hosted_repository_not_eligible",
    );
    expect(f.reader.readPullRequestAuthority).not.toHaveBeenCalled();
  });
  it("rejects stale binding revision before the authority fetch", async () => {
    const f = fixture("public");
    await expect(
      f.resolver.resolve({ ...request, bindingVersion: 2 }),
    ).rejects.toThrow("hosted_grant_binding_mismatch");
    expect(f.reader.readPullRequestAuthority).not.toHaveBeenCalled();
  });
  it("creates and admits a review request when webhook ingress left none", async () => {
    const f = fixture("public");
    f.prisma.reviewRequestedIntent.findFirst.mockResolvedValue(null);
    f.prisma.reviewRequestedIntent.create.mockResolvedValue({
      requestId: "hosted-grant-created",
    });
    await expect(f.resolver.resolve(request)).resolves.toMatchObject({
      visibility: "public",
      pullRequestNumber: 42,
      reviewHeadSha: headSha,
    });
    expect(f.reader.readMergeBaseSha).toHaveBeenCalledWith({
      githubInstallationId: "456",
      owner: "owner",
      repository: "repo",
      baseSha: review.baseSha,
      headSha,
    });
    expect(f.prisma.reviewRequestedIntent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          workspaceId: "workspace",
          repositoryConnectionId: "repository",
          scmRepositoryIdentityId: "scm",
          pullRequestNumber: 42,
          headSha,
          sourceRunId: "10",
          sourceRunAttempt: "1",
          state: "awaiting_authorization",
          admissionState: "admitted",
          submissionStartedAt: expect.any(Date),
          nextResolutionAt: expect.any(Date),
          resolutionDeadlineAt: expect.any(Date),
        }),
      }),
    );
  });
  it.each(["workspace", "repo:repository"])(
    "refuses fresh admission while %s is paused",
    async (scopeKey) => {
      const f = fixture("public");
      f.prisma.reviewRequestedIntent.findFirst.mockResolvedValue(null);
      f.schedulingRows.find((row) => row.scopeKey === scopeKey)!.paused = true;
      await expect(f.resolver.resolve(request)).rejects.toThrow(
        "reviews_paused",
      );
      expect(f.prisma.$transaction).toHaveBeenCalledOnce();
      expect(f.prisma.reviewRequestedIntent.create).not.toHaveBeenCalled();
    },
  );
  it("binds an admitted webhook intent to the hosted Action run", async () => {
    const f = fixture("public");
    const bindable = {
      ...review,
      requestId: "webhook-intent",
      reviewRevisionHash: createHash("sha256")
        .update(canonicalJson(review))
        .digest("hex"),
      sourceRunId: null,
      sourceRunAttempt: null,
    };
    f.prisma.reviewRequestedIntent.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(bindable);
    f.prisma.reviewRequestedIntent.updateMany.mockResolvedValue({ count: 1 });
    await expect(f.resolver.resolve(request)).resolves.toMatchObject({
      reviewRequestId: "webhook-intent",
      reviewHeadSha: headSha,
    });
    expect(f.prisma.reviewRequestedIntent.create).not.toHaveBeenCalled();
    expect(f.prisma.reviewRequestedIntent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          requestId: "webhook-intent",
          sourceRunId: null,
        }),
        data: expect.objectContaining({
          sourceRunId: "10",
          sourceRunAttempt: "1",
        }),
      }),
    );
  });
  it("accepts the official pull request merge commit as the caller workflow revision", async () => {
    const mergeSha = "e".repeat(40);
    const f = fixture("public");
    f.reader.readWorkflowAtRevision.mockResolvedValue({
      commitSha: mergeSha,
      blobSha: "3".repeat(40),
      contents: "fixture source",
    });
    await expect(
      f.resolver.resolve({
        ...request,
        claims: { ...request.claims, workflow_sha: mergeSha },
      }),
    ).resolves.toMatchObject({
      reviewHeadSha: headSha,
      workflowSourceCommitSha: mergeSha,
    });
    expect(f.reader.readWorkflowAtRevision).toHaveBeenCalledWith(
      expect.objectContaining({ revisionSha: mergeSha }),
    );
  });
  it("accepts a last-changed workflow ancestor when the live YAML is pin-equivalent", async () => {
    const ancestorSha = "8".repeat(40);
    const f = fixture("public");
    const yaml = (sha: string) =>
      `uses: 777genius/review-router/.github/workflows/reviewrouter-t0-reusable.yml@${sha}\n      runtime_ref: "${sha}"\n`;
    f.reader.readMergeBaseSha.mockImplementation(
      async ({ baseSha, headSha: comparedHead }) =>
        baseSha === ancestorSha && comparedHead === headSha
          ? ancestorSha
          : review.mergeBaseSha,
    );
    f.reader.readWorkflowAtRevision.mockImplementation(
      async ({ revisionSha }) => ({
        commitSha: revisionSha,
        blobSha: "3".repeat(40),
        contents: yaml(
          revisionSha === ancestorSha ? "1".repeat(40) : "2".repeat(40),
        ),
      }),
    );
    await expect(
      f.resolver.resolve({
        ...request,
        claims: { ...request.claims, workflow_sha: ancestorSha },
      }),
    ).resolves.toMatchObject({
      reviewHeadSha: headSha,
      workflowSourceCommitSha: ancestorSha,
    });
  });
  it("rejects a workflow ancestor whose pin-normalized YAML differs from HEAD", async () => {
    const ancestorSha = "8".repeat(40);
    const f = fixture("public");
    f.reader.readMergeBaseSha.mockResolvedValue(ancestorSha);
    f.reader.readWorkflowAtRevision.mockImplementation(
      async ({ revisionSha }) => ({
        commitSha: revisionSha,
        blobSha: "3".repeat(40),
        contents: revisionSha === ancestorSha ? "name: old\n" : "name: new\n",
      }),
    );
    await expect(
      f.resolver.resolve({
        ...request,
        claims: { ...request.claims, workflow_sha: ancestorSha },
      }),
    ).rejects.toThrow("hosted_workflow_caller_revision_mismatch");
  });
  it("rejects a caller workflow SHA that is not an ancestor of HEAD", async () => {
    const outsiderSha = "9".repeat(40);
    const f = fixture("public");
    f.reader.readMergeBaseSha.mockResolvedValue(review.mergeBaseSha);
    await expect(
      f.resolver.resolve({
        ...request,
        claims: { ...request.claims, workflow_sha: outsiderSha },
      }),
    ).rejects.toThrow("hosted_workflow_caller_revision_mismatch");
    expect(f.reader.readWorkflowAtRevision).not.toHaveBeenCalled();
  });
  it("rejects a non-pull-request caller ref before creating an intent", async () => {
    const f = fixture("public");
    await expect(
      f.resolver.resolve({
        ...request,
        claims: { ...request.claims, ref: "refs/heads/main" },
      }),
    ).rejects.toThrow("hosted_pull_request_ref_invalid");
    expect(f.prisma.reviewRequestedIntent.findFirst).not.toHaveBeenCalled();
    expect(f.reader.readPullRequestAuthority).not.toHaveBeenCalled();
  });
});
