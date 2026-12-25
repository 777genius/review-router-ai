import type { Clock } from "@reviewrouter/shared";
import {
  buildGitLabActionSessionClaims,
  gitLabActionSessionTtlSeconds,
  isAllowedGitLabRunner,
  validateGitLabMergeRequestCurrent,
  type GitLabCiIdTokenClaims,
  type GitLabRepositoryContext,
} from "../../domain/gitlab-ci-identity";
import { normalizeGitLabSourceBaseUrl } from "../../domain/gitlab-source-url";
import { gitLabReviewRequestIdPattern } from "../../domain/gitlab-review-request-id";
import { gitLabProtectedReviewJobName } from "../../domain/gitlab-protected-review-config";
import type { GitLabActionSessionTokenServicePort } from "../ports/gitlab-action-session-token-service-port";
import type { GitLabCiIdTokenVerifierPort } from "../ports/gitlab-ci-id-token-verifier-port";
import type { GitLabProtectedReviewDispatchPort } from "../ports/gitlab-protected-review-dispatch-port";
import type {
  GitLabMergeRequestPort,
  GitLabRepositoryPort,
} from "../ports/gitlab-repository-port";

type Dispatch = NonNullable<
  Awaited<ReturnType<GitLabProtectedReviewDispatchPort["findActive"]>>
>;

/**
 * Admission for a previously dispatched protected-branch pipeline. This is
 * intentionally separate from MR-pipeline admission: the latter's signed SHA
 * is the MR head; here it is the trusted CI configuration revision.
 * A production caller must supply a durable, revocation-aware dispatch store.
 */
export type ProtectedGitLabReviewAdmissionInput = {
  readonly idToken: string;
  readonly jobToken: string;
  readonly audience: string;
  readonly requestId: string;
  readonly mergeRequestIid: string;
  readonly headSha: string;
  readonly targetBranch: string;
  readonly targetSha: string;
  readonly mergeBaseSha: string;
};
export type ProtectedGitLabReviewAdmissionDependencies = {
  readonly verifier: GitLabCiIdTokenVerifierPort;
  readonly repositories: GitLabRepositoryPort;
  readonly mergeRequests: GitLabMergeRequestPort;
  readonly dispatches: GitLabProtectedReviewDispatchPort;
  readonly clock: Clock;
};

/** Resolve server-owned admission facts for reuse by review-run control.
 * Credentials are consumed here and never included in the result. This is
 * admission only: callers must independently prove their producer release
 * and obtain the normal mutation and model authorities before executing. */
export async function resolveProtectedGitLabReviewAdmission(
  input: ProtectedGitLabReviewAdmissionInput,
  dependencies: ProtectedGitLabReviewAdmissionDependencies,
): Promise<{
  readonly repository: GitLabRepositoryContext;
  readonly dispatch: Dispatch;
  readonly claims: GitLabCiIdTokenClaims;
}> {
  if (
    !gitLabReviewRequestIdPattern.test(input.requestId) ||
    !/^[1-9][0-9]*$/u.test(input.mergeRequestIid) ||
    !/^[a-f0-9]{40}$/u.test(input.headSha) ||
    !/^[a-f0-9]{40}$/u.test(input.targetSha) ||
    !/^[a-f0-9]{40}$/u.test(input.mergeBaseSha) ||
    !input.targetBranch ||
    input.targetBranch.length > 255 ||
    /[\p{Cc}\u0020]/u.test(input.targetBranch) ||
    !input.jobToken.trim() ||
    input.jobToken.length > 4096
  )
    throw new Error("gitlab_protected_review_input_invalid");

  const claims = await dependencies.verifier.verify({
    token: input.idToken,
    audience: input.audience,
  });
  const identity = {
    gitlabProjectId: claims.job_project_id ?? claims.project_id,
    sourceBaseUrl: normalizeGitLabSourceBaseUrl(claims.iss),
  };
  const dispatchKey = {
    requestId: input.requestId,
    sourceBaseUrl: identity.sourceBaseUrl,
  };
  const [repository, dispatch] = await Promise.all([
    dependencies.repositories.findRepositoryByGitLabProjectIdentity(identity),
    dependencies.dispatches.findActive(dispatchKey),
  ]);
  assertAdmission({
    input,
    claims,
    repository,
    dispatch,
    now: dependencies.clock.now(),
  });
  const selected = repository!;
  const mergeRequest = await dependencies.mergeRequests.getMergeRequest({
    sourceBaseUrl: identity.sourceBaseUrl,
    projectId: selected.gitlabProjectId,
    mergeRequestIid: input.mergeRequestIid,
    jobToken: input.jobToken,
    jobId: claims.job_id,
    expectedJob: {
      name: gitLabProtectedReviewJobName,
      pipelineId: claims.pipeline_id,
    },
  });
  validateGitLabMergeRequestCurrent({
    mergeRequest,
    repository: selected,
    mergeRequestIid: input.mergeRequestIid,
    headSha: input.headSha,
    expectedTargetBranch: dispatch!.targetBranch,
  });
  const [current, currentDispatch] = await Promise.all([
    dependencies.repositories.findRepositoryByGitLabProjectIdentity(identity),
    dependencies.dispatches.findActive(dispatchKey),
  ]);
  assertAdmission({
    input,
    claims,
    repository: current,
    dispatch: currentDispatch,
    now: dependencies.clock.now(),
  });
  if (
    current!.workspaceId !== selected.workspaceId ||
    current!.repositoryId !== selected.repositoryId ||
    current!.fullName !== selected.fullName ||
    current!.owner !== selected.owner ||
    current!.publisherAccountId !== selected.publisherAccountId ||
    JSON.stringify(dispatch) !== JSON.stringify(currentDispatch)
  )
    throw new Error("gitlab_protected_review_changed");
  validateGitLabMergeRequestCurrent({
    mergeRequest,
    repository: current!,
    mergeRequestIid: input.mergeRequestIid,
    headSha: input.headSha,
    expectedTargetBranch: currentDispatch!.targetBranch,
  });
  // The MR may change while the durable dispatch is being re-read. Verify the
  // live job and MR a second time, then fence a concurrent revocation again.
  const latestMergeRequest = await dependencies.mergeRequests.getMergeRequest({
    sourceBaseUrl: identity.sourceBaseUrl,
    projectId: current!.gitlabProjectId,
    mergeRequestIid: input.mergeRequestIid,
    jobToken: input.jobToken,
    jobId: claims.job_id,
    expectedJob: {
      name: gitLabProtectedReviewJobName,
      pipelineId: claims.pipeline_id,
    },
  });
  validateGitLabMergeRequestCurrent({
    mergeRequest: latestMergeRequest,
    repository: current!,
    mergeRequestIid: input.mergeRequestIid,
    headSha: input.headSha,
    expectedTargetBranch: currentDispatch!.targetBranch,
  });
  const [finalRepository, finalDispatch] = await Promise.all([
    dependencies.repositories.findRepositoryByGitLabProjectIdentity(identity),
    dependencies.dispatches.findActive(dispatchKey),
  ]);
  assertAdmission({
    input,
    claims,
    repository: finalRepository,
    dispatch: finalDispatch,
    now: dependencies.clock.now(),
  });
  if (
    JSON.stringify(current) !== JSON.stringify(finalRepository) ||
    JSON.stringify(currentDispatch) !== JSON.stringify(finalDispatch)
  )
    throw new Error("gitlab_protected_review_changed");
  return { repository: finalRepository!, dispatch: finalDispatch!, claims };
}

export async function exchangeProtectedGitLabCiIdToken(
  input: ProtectedGitLabReviewAdmissionInput,
  dependencies: ProtectedGitLabReviewAdmissionDependencies & {
    readonly sessions: GitLabActionSessionTokenServicePort;
  },
) {
  const { repository: current, claims } =
    await resolveProtectedGitLabReviewAdmission(input, dependencies);
  const session = await dependencies.sessions.sign({
    claims: buildGitLabActionSessionClaims({
      repository: current,
      claims,
      mergeRequestIid: input.mergeRequestIid,
      headSha: input.headSha,
    }),
    expiresInSeconds: gitLabActionSessionTtlSeconds,
    issuedAt: dependencies.clock.now(),
  });
  return {
    protocolVersion: 1 as const,
    sessionToken: session.token,
    expiresAt: session.expiresAt.toISOString(),
    repository: current.fullName,
    publisherAccountId: current.publisherAccountId!,
    // The job sends its tokens only to this instance.
    sourceBaseUrl: normalizeGitLabSourceBaseUrl(claims.iss),
    runnerEnvironment: claims.runner_environment!,
  };
}

function assertAdmission(input: {
  readonly input: {
    readonly requestId: string;
    readonly mergeRequestIid: string;
    readonly headSha: string;
    readonly targetBranch: string;
    readonly targetSha: string;
    readonly mergeBaseSha: string;
  };
  readonly claims: GitLabCiIdTokenClaims;
  readonly repository: GitLabRepositoryContext | null;
  readonly dispatch: Dispatch | null;
  readonly now: Date;
}): void {
  const { claims, repository, dispatch, now } = input;
  if (
    !repository ||
    !dispatch ||
    !repository.requiresJobToken ||
    !repository.publisherAccountId ||
    repository.selected !== true ||
    repository.installationStatus !== "active" ||
    claims.pipeline_source !== "api" ||
    !isAllowedGitLabRunner(
      normalizeGitLabSourceBaseUrl(claims.iss),
      claims.runner_environment,
    ) ||
    claims.ref_type !== "branch" ||
    (claims.ref_protected !== true && claims.ref_protected !== "true") ||
    (claims.job_project_id ?? claims.project_id) !==
      repository.gitlabProjectId ||
    (claims.job_project_path ?? claims.project_path).toLowerCase() !==
      repository.fullName.toLowerCase() ||
    dispatch.requestId !== input.input.requestId ||
    dispatch.workspaceId !== repository.workspaceId ||
    dispatch.repositoryId !== repository.repositoryId ||
    dispatch.projectId !== repository.gitlabProjectId ||
    dispatch.pipelineId !== claims.pipeline_id ||
    dispatch.jobId !== claims.job_id ||
    dispatch.mergeRequestIid !== input.input.mergeRequestIid ||
    dispatch.headSha !== input.input.headSha ||
    dispatch.targetBranch !== input.input.targetBranch ||
    dispatch.targetSha !== input.input.targetSha ||
    dispatch.mergeBaseSha !== input.input.mergeBaseSha ||
    dispatch.protectedBranch !== claims.ref ||
    !/^[a-f0-9]{40}$/u.test(dispatch.configSha) ||
    claims.sha !== dispatch.configSha ||
    claims.ci_config_sha !== dispatch.configSha ||
    claims.ci_config_ref_uri !== dispatch.configRefUri ||
    !dispatch.configRefUri ||
    !/^ghcr\.io\/777genius\/review-router-gitlab-runtime@sha256:[a-f0-9]{64}$/u.test(
      dispatch.runtimeImage,
    ) ||
    !(dispatch.expiresAt instanceof Date) ||
    !Number.isFinite(now.getTime()) ||
    !Number.isFinite(dispatch.expiresAt.getTime()) ||
    dispatch.expiresAt <= now
  )
    throw new Error("gitlab_protected_review_not_authorized");
}
