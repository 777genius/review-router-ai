import { describe, expect, it, vi } from "vitest";
import { ScmProvider } from "@reviewrouter/features-review-run-control";
import { resolveGitLabReviewRunFacts } from "./gitlab-review-run-facts";

const now = new Date("2026-12-14T12:00:00Z");
const headSha = "a".repeat(40);
const configSha = "b".repeat(40);
const targetSha = "c".repeat(40);
const mergeBaseSha = "d".repeat(40);
const requestId = `review-request-${"e".repeat(64)}`;
const configRefUri = "gitlab.com/group/project//.gitlab-ci.yml@refs/heads/main";
const input = {
  idToken: "synthetic-oidc",
  jobToken: "synthetic-job-token",
  audience: "reviewrouter",
  requestId,
  mergeRequestIid: "5",
  headSha,
  targetBranch: "main",
  targetSha,
  mergeBaseSha,
};
function fixture() {
  const repository = {
    workspaceId: "w",
    repositoryId: "r",
    gitlabProjectId: "123",
    fullName: "group/project",
    owner: "group",
    selected: true,
    requiresJobToken: true,
    publisherAccountId: "57",
    installationStatus: "active",
  };
  const claims = {
    iss: "https://gitlab.com",
    sub: "s",
    aud: "reviewrouter",
    namespace_id: "1",
    namespace_path: "group",
    project_id: "123",
    project_path: "group/project",
    user_id: "7",
    user_login: "tester",
    pipeline_id: "100",
    pipeline_source: "api",
    runner_environment: "gitlab-hosted",
    job_id: "200",
    ref: "main",
    ref_type: "branch",
    ref_protected: true,
    sha: configSha,
    ci_config_ref_uri: configRefUri,
    ci_config_sha: configSha,
  };
  const dispatch = {
    requestId,
    workspaceId: "w",
    repositoryId: "r",
    projectId: "123",
    pipelineId: "100",
    jobId: "200",
    mergeRequestIid: "5",
    headSha,
    targetBranch: "main",
    targetSha,
    mergeBaseSha,
    protectedBranch: "main",
    configSha,
    configRefUri,
    runtimeImage: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"f".repeat(64)}`,
    expiresAt: new Date("2026-12-14T12:30:00Z"),
  };
  const identity = {
    scmRepositoryIdentityId: "scm",
    provider: ScmProvider.GitLab,
    normalizedSourceBaseUrl: "https://gitlab.com",
    externalRepositoryId: "123",
    version: 2,
    currentWorkspaceId: "w",
    currentRepositoryConnectionId: "r",
    createdAt: now,
    boundAt: now,
    unboundAt: null,
  };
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
        headSha,
        sourceProjectId: "123",
        targetProjectId: "123",
        targetBranch: "main",
        state: "opened",
      }),
    },
    identities: {
      findScmRepositoryIdentityByExternalIdentity: vi
        .fn()
        .mockResolvedValue(identity),
    },
    clock: { now: () => now },
  };
}

describe("GitLab review-run facts", () => {
  it("binds an authenticated live job to the selected repository and full revision without credentials", async () => {
    const f = fixture();
    const result = await resolveGitLabReviewRunFacts(input, f);
    expect(result).toMatchObject({
      workspaceId: "w",
      repositoryConnectionId: "r",
      scmRepositoryIdentityId: "scm",
      pullRequestNumber: 5,
      sourceRunId: "100",
      sourceRunAttempt: "200",
      baseSha: targetSha,
      mergeBaseSha,
      headSha,
      bindingVersion: 2,
      requestId,
    });
    expect(result.reviewRevisionHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(result.workflowIdentityHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(JSON.stringify(result)).not.toContain("synthetic-");
    expect(result).not.toHaveProperty("trustDomain");
    expect(
      f.identities.findScmRepositoryIdentityByExternalIdentity,
    ).toHaveBeenCalledTimes(2);
  });
  it("rejects an SCM transfer during admission", async () => {
    const f = fixture();
    const binding =
      await f.identities.findScmRepositoryIdentityByExternalIdentity();
    f.identities.findScmRepositoryIdentityByExternalIdentity
      .mockResolvedValueOnce(binding)
      .mockResolvedValueOnce({
        ...binding,
        version: 3,
        currentWorkspaceId: "other",
      });
    await expect(resolveGitLabReviewRunFacts(input, f)).rejects.toThrow(
      "gitlab_review_run_binding_changed",
    );
  });
  it("rejects a stale protected run before resolving a binding", async () => {
    const f = fixture();
    f.dispatches.findActive.mockResolvedValue(null);
    await expect(resolveGitLabReviewRunFacts(input, f)).rejects.toThrow(
      "gitlab_protected_review_not_authorized",
    );
    expect(
      f.identities.findScmRepositoryIdentityByExternalIdentity,
    ).not.toHaveBeenCalled();
  });
});
