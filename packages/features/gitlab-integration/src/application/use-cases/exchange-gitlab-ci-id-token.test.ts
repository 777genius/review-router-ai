import { describe, expect, it, vi } from "vitest";
import type { Clock } from "@reviewrouter/shared";
import type { GitLabActionSessionTokenServicePort } from "../ports/gitlab-action-session-token-service-port";
import type { GitLabCiIdTokenVerifierPort } from "../ports/gitlab-ci-id-token-verifier-port";
import type {
  GitLabMergeRequestPort,
  GitLabRepositoryPort,
} from "../ports/gitlab-repository-port";
import {
  type GitLabActionSessionClaims,
  type GitLabCiIdTokenClaims,
  type GitLabMergeRequestIdentity,
  type GitLabRepositoryContext,
} from "../../domain/gitlab-ci-identity";
import { exchangeGitLabCiIdToken } from "./exchange-gitlab-ci-id-token";

const fixedNow = new Date("2026-05-30T12:00:00.000Z");
const clock: Clock = { now: () => fixedNow };
const headSha = "a".repeat(40);

const repository: GitLabRepositoryContext = {
  workspaceId: "workspace_1",
  repositoryId: "repo_1",
  gitlabProjectId: "123",
  fullName: "group/project",
  owner: "group",
  selected: true,
  installationStatus: "active",
};

const claims: GitLabCiIdTokenClaims = {
  iss: "https://gitlab.com",
  sub: "project_path:group/project:ref_type:branch:ref:feature",
  aud: "reviewrouter",
  namespace_id: "12",
  namespace_path: "group",
  project_id: "123",
  project_path: "group/project",
  job_project_id: "123",
  job_project_path: "group/project",
  user_id: "7",
  user_login: "ilya",
  pipeline_id: "1001",
  pipeline_source: "merge_request_event",
  job_id: "2002",
  ref: "feature",
  ref_type: "branch",
  sha: headSha,
};

const mergeRequest: GitLabMergeRequestIdentity = {
  projectId: "123",
  mergeRequestIid: "5",
  headSha,
  sourceProjectId: "123",
  targetProjectId: "123",
  sourceBranch: "feature",
  headPipelineId: "1001",
  state: "opened",
};

class StaticVerifier implements GitLabCiIdTokenVerifierPort {
  constructor(
    private readonly verifiedClaims: GitLabCiIdTokenClaims = claims,
  ) {}

  async verify(): Promise<GitLabCiIdTokenClaims> {
    return this.verifiedClaims;
  }
}

class InMemoryRepositories implements GitLabRepositoryPort {
  public repository: GitLabRepositoryContext | null = repository;

  async findRepositoryByGitLabProjectIdentity(input: {
    readonly gitlabProjectId: string;
    readonly sourceBaseUrl: string;
  }): Promise<GitLabRepositoryContext | null> {
    return this.repository?.gitlabProjectId === input.gitlabProjectId &&
      (this.repository.sourceBaseUrl ?? "https://gitlab.com") ===
        input.sourceBaseUrl
      ? this.repository
      : null;
  }
}

class StaticMergeRequests implements GitLabMergeRequestPort {
  constructor(
    private readonly result: GitLabMergeRequestIdentity = mergeRequest,
  ) {}

  async getMergeRequest(): Promise<GitLabMergeRequestIdentity> {
    return this.result;
  }
}

class StaticSessions implements GitLabActionSessionTokenServicePort {
  public signedClaims: GitLabActionSessionClaims | null = null;

  async sign(input: {
    readonly claims: GitLabActionSessionClaims;
    readonly expiresInSeconds: number;
    readonly issuedAt: Date;
  }) {
    this.signedClaims = input.claims;
    return {
      token: "signed-gitlab-session",
      expiresAt: new Date(
        input.issuedAt.getTime() + input.expiresInSeconds * 1000,
      ),
    };
  }

  async verify(): Promise<GitLabActionSessionClaims> {
    if (!this.signedClaims) {
      throw new Error("no_session_signed");
    }
    return this.signedClaims;
  }
}

describe("exchangeGitLabCiIdToken", () => {
  it.each([
    { headPipelineId: "1002" },
    { headPipelineId: undefined },
    { sourceBranch: "other" },
  ])(
    "rejects managed sessions whose MR does not match the signed pipeline",
    async (changes) => {
      const repositories = new InMemoryRepositories();
      repositories.repository = { ...repository, requiresJobToken: true };
      const sessions = new StaticSessions();
      await expect(
        exchangeGitLabCiIdToken(
          {
            idToken: "id-token",
            jobToken: "ci-job-token",
            audience: "reviewrouter",
            mergeRequestIid: "5",
            headSha,
          },
          {
            verifier: new StaticVerifier(),
            repositories,
            mergeRequests: new StaticMergeRequests({
              ...mergeRequest,
              ...changes,
            }),
            sessions,
            clock,
          },
        ),
      ).rejects.toThrow("gitlab_merge_request_pipeline_mismatch");
      expect(sessions.signedClaims).toBeNull();
    },
  );
  it("requires a live job token for a managed account installation", async () => {
    const repositories = new InMemoryRepositories();
    repositories.repository = {
      ...repository,
      requiresJobToken: true,
      publisherAccountId: "57",
    };
    const mergeRequests = new StaticMergeRequests();
    const lookup = vi.spyOn(mergeRequests, "getMergeRequest");
    const sessions = new StaticSessions();
    const dependencies = {
      verifier: new StaticVerifier(),
      repositories,
      mergeRequests,
      sessions,
      clock,
    };
    const input = {
      idToken: "id-token",
      audience: "reviewrouter",
      mergeRequestIid: "5",
      headSha,
    };
    await expect(exchangeGitLabCiIdToken(input, dependencies)).rejects.toThrow(
      "gitlab_job_token_required",
    );
    expect(lookup).not.toHaveBeenCalled();
    expect(sessions.signedClaims).toBeNull();
    await expect(
      exchangeGitLabCiIdToken(
        { ...input, jobToken: "ci-job-token" },
        dependencies,
      ),
    ).resolves.toMatchObject({
      repository: "group/project",
      publisherAccountId: "57",
    });
    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: "2002", jobToken: "ci-job-token" }),
    );
  });

  it("rechecks job token requirement if management starts during provider IO", async () => {
    const repositories = new InMemoryRepositories();
    const mergeRequests = new StaticMergeRequests();
    vi.spyOn(mergeRequests, "getMergeRequest").mockImplementation(async () => {
      repositories.repository = { ...repository, requiresJobToken: true };
      return mergeRequest;
    });
    const sessions = new StaticSessions();
    await expect(
      exchangeGitLabCiIdToken(
        {
          idToken: "id-token",
          audience: "reviewrouter",
          mergeRequestIid: "5",
          headSha,
        },
        {
          verifier: new StaticVerifier(),
          repositories,
          mergeRequests,
          sessions,
          clock,
        },
      ),
    ).rejects.toThrow("gitlab_job_token_required");
    expect(sessions.signedClaims).toBeNull();
  });

  it("issues a provider-neutral action session after GitLab API revalidation", async () => {
    const sessions = new StaticSessions();
    const mergeRequests = new StaticMergeRequests();
    const getMergeRequest = vi.spyOn(mergeRequests, "getMergeRequest");

    await expect(
      exchangeGitLabCiIdToken(
        {
          idToken: "id-token",
          jobToken: "ci-job-token",
          audience: "reviewrouter",
          mergeRequestIid: "5",
          headSha,
        },
        {
          verifier: new StaticVerifier(),
          repositories: new InMemoryRepositories(),
          mergeRequests,
          sessions,
          clock,
        },
      ),
    ).resolves.toEqual({
      protocolVersion: 1,
      sessionToken: "signed-gitlab-session",
      expiresAt: "2026-05-30T12:15:00.000Z",
      repository: "group/project",
    });

    expect(getMergeRequest).toHaveBeenCalledWith({
      sourceBaseUrl: "https://gitlab.com",
      projectId: "123",
      mergeRequestIid: "5",
      jobId: "2002",
      jobToken: "ci-job-token",
    });
    expect(sessions.signedClaims).toMatchObject({
      provider: "gitlab",
      repositoryExternalId: "123",
      repositoryFullName: "group/project",
      changeRequestExternalId: "5",
      headSha,
      ciRun: {
        provider: "gitlab-ci",
        externalRepositoryId: "123",
        runId: "1001",
        runAttempt: "2002",
      },
      repository: {
        provider: "gitlab",
        externalRepositoryId: "123",
        fullName: "group/project",
      },
    });
  });

  it("uses the signed GitLab issuer, not only a reusable numeric project ID", async () => {
    const repositories = new InMemoryRepositories();
    repositories.repository = {
      ...repository,
      sourceBaseUrl: "https://gitlab.example",
    };
    const sessions = new StaticSessions();
    await expect(
      exchangeGitLabCiIdToken(
        {
          idToken: "id-token",
          audience: "reviewrouter",
          mergeRequestIid: "5",
          headSha,
        },
        {
          verifier: new StaticVerifier(),
          repositories,
          mergeRequests: new StaticMergeRequests(),
          sessions,
          clock,
        },
      ),
    ).rejects.toThrow("repository_not_registered");
    expect(sessions.signedClaims).toBeNull();
  });

  it("normalizes the signed issuer before an exact repository lookup", async () => {
    const repositories = new InMemoryRepositories();
    repositories.repository = {
      ...repository,
      sourceBaseUrl: "https://gitlab.example",
    };
    await expect(
      exchangeGitLabCiIdToken(
        {
          idToken: "id-token",
          audience: "reviewrouter",
          mergeRequestIid: "5",
          headSha,
        },
        {
          verifier: new StaticVerifier({
            ...claims,
            iss: "https://gitlab.example/",
          }),
          repositories,
          mergeRequests: new StaticMergeRequests(),
          sessions: new StaticSessions(),
          clock,
        },
      ),
    ).resolves.toMatchObject({ repository: "group/project" });
  });

  it("rejects fork merge requests for the MVP trust boundary", async () => {
    await expect(
      exchangeGitLabCiIdToken(
        {
          idToken: "id-token",
          audience: "reviewrouter",
          mergeRequestIid: "5",
          headSha,
        },
        {
          verifier: new StaticVerifier(),
          repositories: new InMemoryRepositories(),
          mergeRequests: new StaticMergeRequests({
            ...mergeRequest,
            sourceProjectId: "999",
          }),
          sessions: new StaticSessions(),
          clock,
        },
      ),
    ).rejects.toThrow("gitlab_merge_request_fork_unsupported");
  });

  it("rejects a different SHA from the signed job before reading the merge request", async () => {
    const mergeRequests = new StaticMergeRequests();
    const lookup = vi.spyOn(mergeRequests, "getMergeRequest");
    const sessions = new StaticSessions();
    await expect(
      exchangeGitLabCiIdToken(
        {
          idToken: "id-token",
          jobToken: "ci-job-token",
          audience: "reviewrouter",
          mergeRequestIid: "5",
          headSha,
        },
        {
          verifier: new StaticVerifier({ ...claims, sha: "c".repeat(40) }),
          repositories: new InMemoryRepositories(),
          mergeRequests,
          sessions,
          clock,
        },
      ),
    ).rejects.toThrow("gitlab_ci_head_sha_mismatch");
    expect(lookup).not.toHaveBeenCalled();
    expect(sessions.signedClaims).toBeNull();
  });

  it.each(["deselected", "removed", "reassigned"] as const)(
    "denies a new session when repository admission changes during provider IO: %s",
    async (change) => {
      const repositories = new InMemoryRepositories();
      const sessions = new StaticSessions();
      const mergeRequests = new StaticMergeRequests();
      vi.spyOn(mergeRequests, "getMergeRequest").mockImplementation(
        async () => {
          repositories.repository =
            change === "removed"
              ? null
              : change === "reassigned"
                ? { ...repository, workspaceId: "other_workspace" }
                : { ...repository, selected: false };
          return mergeRequest;
        },
      );
      await expect(
        exchangeGitLabCiIdToken(
          {
            idToken: "id-token",
            jobToken: "ci-job-token",
            audience: "reviewrouter",
            mergeRequestIid: "5",
            headSha,
          },
          {
            verifier: new StaticVerifier(),
            repositories,
            mergeRequests,
            sessions,
            clock,
          },
        ),
      ).rejects.toThrow("repository_not_selected");
      expect(sessions.signedClaims).toBeNull();
    },
  );

  it("rejects stale head SHA before issuing a session", async () => {
    await expect(
      exchangeGitLabCiIdToken(
        {
          idToken: "id-token",
          audience: "reviewrouter",
          mergeRequestIid: "5",
          headSha,
        },
        {
          verifier: new StaticVerifier(),
          repositories: new InMemoryRepositories(),
          mergeRequests: new StaticMergeRequests({
            ...mergeRequest,
            headSha: "b".repeat(40),
          }),
          sessions: new StaticSessions(),
          clock,
        },
      ),
    ).rejects.toThrow("gitlab_merge_request_head_sha_mismatch");
  });
});
