import { describe, expect, it, vi } from "vitest";
import {
  exchangeProtectedGitLabCiIdToken,
  resolveProtectedGitLabReviewAdmission,
} from "./exchange-protected-gitlab-ci-id-token";
import type {
  GitLabCiIdTokenClaims,
  GitLabRepositoryContext,
} from "../../domain/gitlab-ci-identity";

const now = new Date("2026-12-14T00:00:00.000Z");
const head = "a".repeat(40);
const configSha = "b".repeat(40);
const requestId = "147f7ae7-4166-4244-9dcc-3306d1e77f76";
const configRefUri = "gitlab.com/group/project//.gitlab-ci.yml@refs/heads/main";
const input = {
  idToken: "signed",
  jobToken: "job",
  audience: "reviewrouter",
  requestId,
  mergeRequestIid: "5",
  headSha: head,
  targetBranch: "release",
  targetSha: "c".repeat(40),
  mergeBaseSha: "d".repeat(40),
};
const claims: GitLabCiIdTokenClaims = {
  iss: "https://gitlab.com",
  sub: "fixture",
  aud: "reviewrouter",
  namespace_id: "1",
  namespace_path: "group",
  project_id: "123",
  project_path: "group/project",
  job_project_id: "123",
  job_project_path: "group/project",
  user_id: "7",
  user_login: "bot",
  pipeline_id: "100",
  pipeline_source: "api",
  job_id: "200",
  runner_environment: "gitlab-hosted",
  ref: "main",
  ref_type: "branch",
  ref_protected: "true",
  sha: configSha,
  ci_config_ref_uri: configRefUri,
  ci_config_sha: configSha,
};
const repository: GitLabRepositoryContext = {
  workspaceId: "workspace",
  repositoryId: "repository",
  gitlabProjectId: "123",
  fullName: "group/project",
  owner: "group",
  selected: true,
  requiresJobToken: true,
  publisherAccountId: "57",
  installationStatus: "active",
};
const dispatch = {
  requestId,
  workspaceId: "workspace",
  repositoryId: "repository",
  projectId: "123",
  pipelineId: "100",
  jobId: "200",
  mergeRequestIid: "5",
  headSha: head,
  targetBranch: "release",
  targetSha: "c".repeat(40),
  mergeBaseSha: "d".repeat(40),
  protectedBranch: "main",
  configSha,
  configRefUri,
  runtimeImage: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"e".repeat(64)}`,
  expiresAt: new Date("2026-12-14T00:30:00.000Z"),
};
function fixture() {
  return {
    verifier: { verify: vi.fn().mockResolvedValue(claims) },
    repositories: {
      findRepositoryByGitLabProjectIdentity: vi
        .fn()
        .mockResolvedValue(repository),
    },
    dispatches: { findActive: vi.fn().mockResolvedValue(dispatch) },
    mergeRequests: {
      getMergeRequest: vi.fn().mockResolvedValue({
        projectId: "123",
        mergeRequestIid: "5",
        headSha: head,
        sourceProjectId: "123",
        targetProjectId: "123",
        targetBranch: "release",
        state: "opened",
      }),
    },
    sessions: {
      sign: vi.fn().mockResolvedValue({
        token: "session",
        expiresAt: new Date("2026-12-14T00:15:00.000Z"),
      }),
      verify: vi.fn(),
    },
    clock: { now: () => now },
  };
}

describe("protected GitLab review session admission", () => {
  it.each([undefined, "self-hosted"])(
    "rejects runner environment %s",
    async (runnerEnvironment) => {
      const f = fixture();
      f.verifier.verify.mockResolvedValue({
        ...claims,
        runner_environment: runnerEnvironment,
      });
      await expect(exchangeProtectedGitLabCiIdToken(input, f)).rejects.toThrow(
        "gitlab_protected_review_not_authorized",
      );
    },
  );
  it("accepts a self-managed runner on a user instance only", async () => {
    const f = fixture();
    const iss = "https://gitlab.example.test";
    f.verifier.verify.mockResolvedValue({
      ...claims,
      iss,
      runner_environment: "self-hosted",
    });
    await expect(
      exchangeProtectedGitLabCiIdToken(input, f),
    ).resolves.toMatchObject({
      sourceBaseUrl: iss,
      runnerEnvironment: "self-hosted",
    });
  });
  it("rejects an MR that changes during protected admission", async () => {
    const f = fixture();
    const current = await f.mergeRequests.getMergeRequest();
    f.mergeRequests.getMergeRequest
      .mockResolvedValueOnce(current)
      .mockResolvedValueOnce({ ...current, headSha: "e".repeat(40) });
    await expect(exchangeProtectedGitLabCiIdToken(input, f)).rejects.toThrow(
      "gitlab_merge_request_head_sha_mismatch",
    );
    expect(f.sessions.sign).not.toHaveBeenCalled();
  });
  it("rejects a dispatch revoked during the final provider check", async () => {
    const f = fixture();
    f.dispatches.findActive
      .mockResolvedValueOnce(dispatch)
      .mockResolvedValueOnce(dispatch)
      .mockResolvedValueOnce(null);
    await expect(exchangeProtectedGitLabCiIdToken(input, f)).rejects.toThrow(
      "gitlab_protected_review_not_authorized",
    );
    expect(f.sessions.sign).not.toHaveBeenCalled();
  });
  it("returns only revalidated provider facts to server-side review-run admission", async () => {
    const f = fixture();
    const secrets = {
      ...input,
      idToken: "synthetic-oidc-token",
      jobToken: "synthetic-job-token",
    };
    const admitted = await resolveProtectedGitLabReviewAdmission(secrets, f);
    expect(admitted).toMatchObject({
      repository: { workspaceId: "workspace", repositoryId: "repository" },
      dispatch: {
        requestId,
        pipelineId: "100",
        jobId: "200",
        headSha: head,
        targetSha: input.targetSha,
        mergeBaseSha: input.mergeBaseSha,
        configSha,
      },
      claims: { pipeline_id: "100", job_id: "200", ci_config_sha: configSha },
    });
    expect(JSON.stringify(admitted)).not.toContain(secrets.idToken);
    expect(JSON.stringify(admitted)).not.toContain(secrets.jobToken);
    expect(f.dispatches.findActive).toHaveBeenCalledTimes(3);
    expect(f.sessions.sign).not.toHaveBeenCalled();
  });
  it.each(["other", undefined])(
    "rejects a target branch that does not match the admitted target branch",
    async (targetBranch) => {
      const f = fixture();
      f.mergeRequests.getMergeRequest.mockResolvedValue({
        projectId: "123",
        mergeRequestIid: "5",
        headSha: head,
        sourceProjectId: "123",
        targetProjectId: "123",
        targetBranch,
        state: "opened",
      });
      await expect(exchangeProtectedGitLabCiIdToken(input, f)).rejects.toThrow(
        "gitlab_merge_request_target_branch_mismatch",
      );
      expect(f.sessions.sign).not.toHaveBeenCalled();
    },
  );
  it.each([`review-request-${"d".repeat(64)}`, `review-request-${requestId}`])(
    "accepts an existing ingress or retry identity bound to the dispatch: %s",
    async (existingId) => {
      const f = fixture();
      f.dispatches.findActive.mockResolvedValue({
        ...dispatch,
        requestId: existingId,
      });
      await expect(
        exchangeProtectedGitLabCiIdToken(
          { ...input, requestId: existingId },
          f,
        ),
      ).resolves.toMatchObject({ publisherAccountId: "57" });
    },
  );
  it("binds a protected CI configuration and live job to the admitted MR revision", async () => {
    const f = fixture();
    await expect(
      exchangeProtectedGitLabCiIdToken(input, f),
    ).resolves.toMatchObject({
      repository: "group/project",
      publisherAccountId: "57",
    });
    expect(f.mergeRequests.getMergeRequest).toHaveBeenCalledWith({
      sourceBaseUrl: "https://gitlab.com",
      projectId: "123",
      mergeRequestIid: "5",
      jobToken: "job",
      jobId: "200",
      expectedJob: { name: "reviewrouter:protected-review", pipelineId: "100" },
    });
    expect(f.dispatches.findActive).toHaveBeenCalledTimes(3);
    expect(f.sessions.sign).toHaveBeenCalledWith(
      expect.objectContaining({
        claims: expect.objectContaining({ headSha: head, eventName: "api" }),
      }),
    );
  });

  it.each([
    { pipeline_source: "merge_request_event" },
    { ref_protected: "false" },
    { ref_type: "tag" },
    { pipeline_id: "101" },
    { ref: "feature" },
    { sha: head },
    { ci_config_sha: head },
    {
      ci_config_ref_uri: "gitlab.com/group/project//other.yml@refs/heads/main",
    },
    { job_project_id: "999" },
    { job_project_path: "other/project" },
  ])("rejects untrusted signed pipeline facts: %j", async (change) => {
    const f = fixture();
    f.verifier.verify.mockResolvedValue({ ...claims, ...change });
    await expect(exchangeProtectedGitLabCiIdToken(input, f)).rejects.toThrow(
      "gitlab_protected_review_not_authorized",
    );
    expect(f.mergeRequests.getMergeRequest).not.toHaveBeenCalled();
    expect(f.sessions.sign).not.toHaveBeenCalled();
  });

  it.each([
    { targetBranch: "other" },
    { targetSha: "e".repeat(40) },
    { mergeBaseSha: "e".repeat(40) },
    { pipelineId: "101" },
    { jobId: "201" },
    { headSha: "c".repeat(40) },
    { workspaceId: "other" },
    { expiresAt: now },
    { configSha: head },
    { mergeRequestIid: "6" },
  ])("rejects a stale or mismatched durable dispatch: %j", async (change) => {
    const f = fixture();
    f.dispatches.findActive.mockResolvedValue({ ...dispatch, ...change });
    await expect(exchangeProtectedGitLabCiIdToken(input, f)).rejects.toThrow(
      "gitlab_protected_review_not_authorized",
    );
    expect(f.sessions.sign).not.toHaveBeenCalled();
  });

  it("rejects a revoked dispatch or changed MR head during provider validation", async () => {
    const f = fixture();
    f.dispatches.findActive
      .mockResolvedValueOnce(dispatch)
      .mockResolvedValueOnce(null);
    await expect(exchangeProtectedGitLabCiIdToken(input, f)).rejects.toThrow(
      "gitlab_protected_review_not_authorized",
    );
    expect(f.sessions.sign).not.toHaveBeenCalled();
    const stale = fixture();
    stale.mergeRequests.getMergeRequest.mockResolvedValueOnce({
      projectId: "123",
      mergeRequestIid: "5",
      headSha: "c".repeat(40),
      sourceProjectId: "123",
      targetProjectId: "123",
      targetBranch: "release",
      state: "opened",
    });
    await expect(
      exchangeProtectedGitLabCiIdToken(input, stale),
    ).rejects.toThrow("gitlab_merge_request_head_sha_mismatch");
    expect(stale.sessions.sign).not.toHaveBeenCalled();
  });
});
