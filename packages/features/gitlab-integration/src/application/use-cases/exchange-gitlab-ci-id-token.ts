import type { Clock } from "@reviewrouter/shared";
import { normalizeGitLabSourceBaseUrl } from "../../domain/gitlab-source-url";
import {
  buildGitLabActionSessionClaims,
  gitLabActionSessionTtlSeconds,
  validateGitLabCiClaimsAgainstRepository,
  validateGitLabMergeRequestForSession,
} from "../../domain/gitlab-ci-identity";
import type { GitLabActionSessionTokenServicePort } from "../ports/gitlab-action-session-token-service-port";
import type { GitLabCiIdTokenVerifierPort } from "../ports/gitlab-ci-id-token-verifier-port";
import type {
  GitLabMergeRequestPort,
  GitLabRepositoryPort,
} from "../ports/gitlab-repository-port";

export type ExchangeGitLabCiIdTokenDependencies = {
  readonly verifier: GitLabCiIdTokenVerifierPort;
  readonly repositories: GitLabRepositoryPort;
  readonly mergeRequests: GitLabMergeRequestPort;
  readonly sessions: GitLabActionSessionTokenServicePort;
  readonly clock: Clock;
};

export async function exchangeGitLabCiIdToken(
  input: {
    readonly idToken: string;
    readonly jobToken?: string | undefined;
    readonly audience: string;
    readonly mergeRequestIid: string;
    readonly headSha: string;
  },
  dependencies: ExchangeGitLabCiIdTokenDependencies,
): Promise<{
  readonly protocolVersion: 1;
  readonly sessionToken: string;
  readonly expiresAt: string;
  readonly repository: string;
  readonly publisherAccountId?: string | undefined;
}> {
  if (!/^[1-9][0-9]*$/.test(input.mergeRequestIid)) {
    throw new Error("gitlab_merge_request_iid_invalid");
  }
  if (!/^[a-fA-F0-9]{40}$/.test(input.headSha)) {
    throw new Error("gitlab_head_sha_invalid");
  }

  const claims = await dependencies.verifier.verify({
    token: input.idToken,
    audience: input.audience,
  });
  if (claims.sha.toLowerCase() !== input.headSha.toLowerCase()) {
    throw new Error("gitlab_ci_head_sha_mismatch");
  }
  const projectId = claims.job_project_id ?? claims.project_id;
  const identity = {
    gitlabProjectId: projectId,
    sourceBaseUrl: normalizeGitLabSourceBaseUrl(claims.iss),
  };
  const repository =
    await dependencies.repositories.findRepositoryByGitLabProjectIdentity(
      identity,
    );
  if (!repository) {
    throw new Error("repository_not_registered");
  }

  validateGitLabCiClaimsAgainstRepository({ claims, repository });
  if (repository.requiresJobToken && !input.jobToken?.trim()) {
    throw new Error("gitlab_job_token_required");
  }
  const mergeRequest = await dependencies.mergeRequests.getMergeRequest({
    sourceBaseUrl: identity.sourceBaseUrl,
    projectId: repository.gitlabProjectId,
    mergeRequestIid: input.mergeRequestIid,
    jobToken: input.jobToken,
    jobId: claims.job_id,
  });
  validateGitLabMergeRequestForSession({
    mergeRequest,
    repository,
    mergeRequestIid: input.mergeRequestIid,
    headSha: input.headSha,
    claims,
  });

  // Provider revalidation can take time. Observe the current product
  // admission again before issuing a new short-lived CI session.
  const current =
    await dependencies.repositories.findRepositoryByGitLabProjectIdentity(
      identity,
    );
  if (
    !current ||
    current.workspaceId !== repository.workspaceId ||
    current.repositoryId !== repository.repositoryId ||
    current.fullName !== repository.fullName ||
    current.owner !== repository.owner ||
    current.publisherAccountId !== repository.publisherAccountId ||
    current.sourceBaseUrl !== repository.sourceBaseUrl
  ) {
    throw new Error("repository_not_selected");
  }
  validateGitLabCiClaimsAgainstRepository({ claims, repository: current });
  // A managed setup may have appeared while the provider request was running.
  if (current.requiresJobToken && !input.jobToken?.trim()) {
    throw new Error("gitlab_job_token_required");
  }
  validateGitLabMergeRequestForSession({
    mergeRequest,
    repository: current,
    mergeRequestIid: input.mergeRequestIid,
    headSha: input.headSha,
    claims,
  });

  const issuedAt = dependencies.clock.now();
  const session = await dependencies.sessions.sign({
    claims: buildGitLabActionSessionClaims({
      repository,
      claims,
      mergeRequestIid: input.mergeRequestIid,
      headSha: input.headSha,
    }),
    expiresInSeconds: gitLabActionSessionTtlSeconds,
    issuedAt,
  });

  return {
    protocolVersion: 1,
    sessionToken: session.token,
    expiresAt: session.expiresAt.toISOString(),
    repository: repository.fullName,
    ...(current.publisherAccountId
      ? { publisherAccountId: current.publisherAccountId }
      : {}),
  };
}
