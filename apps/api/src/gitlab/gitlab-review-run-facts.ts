import { createHash } from "node:crypto";
import {
  canonicalJson,
  ScmProvider,
  type ScmRepositoryIdentityQueryPort,
} from "@reviewrouter/features-review-run-control";
import {
  normalizeGitLabSourceBaseUrl,
  resolveProtectedGitLabReviewAdmission,
  type ProtectedGitLabReviewAdmissionDependencies,
  type ProtectedGitLabReviewAdmissionInput,
} from "@reviewrouter/features-gitlab-integration";
import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";

/**
 * Derive canonical run facts from the authenticated protected job and the
 * current SCM binding. These facts alone grant no model or mutation authority;
 * the caller must still attest a registered producer and use run control.
 */
export async function resolveGitLabReviewRunFacts(
  input: ProtectedGitLabReviewAdmissionInput,
  dependencies: ProtectedGitLabReviewAdmissionDependencies & {
    readonly identities: Pick<
      ScmRepositoryIdentityQueryPort,
      "findScmRepositoryIdentityByExternalIdentity"
    >;
  },
) {
  const { repository, dispatch, claims } =
    await resolveProtectedGitLabReviewAdmission(input, dependencies);
  // The issuer is verified; every lookup below stays inside its instance.
  const sourceBaseUrl = normalizeGitLabSourceBaseUrl(claims.iss);
  if ((repository.sourceBaseUrl ?? gitLabDotComBaseUrl) !== sourceBaseUrl)
    throw new Error("gitlab_review_run_identity_invalid");
  const externalIdentity = {
    provider: ScmProvider.GitLab,
    normalizedSourceBaseUrl: sourceBaseUrl,
    externalRepositoryId: repository.gitlabProjectId,
  } as const;
  const identity =
    await dependencies.identities.findScmRepositoryIdentityByExternalIdentity(
      externalIdentity,
    );
  if (
    !identity ||
    identity.provider !== externalIdentity.provider ||
    identity.normalizedSourceBaseUrl !==
      externalIdentity.normalizedSourceBaseUrl ||
    identity.externalRepositoryId !== externalIdentity.externalRepositoryId ||
    identity.currentWorkspaceId !== repository.workspaceId ||
    identity.currentRepositoryConnectionId !== repository.repositoryId ||
    !identity.boundAt ||
    identity.unboundAt !== null ||
    !Number.isSafeInteger(identity.version) ||
    identity.version < 1
  )
    throw new Error("gitlab_review_run_binding_unavailable");
  const pullRequestNumber = Number(dispatch.mergeRequestIid);
  if (
    !Number.isSafeInteger(pullRequestNumber) ||
    pullRequestNumber < 1 ||
    pullRequestNumber > 2_147_483_647
  )
    throw new Error("gitlab_review_run_identity_invalid");
  const revision = {
    workspaceId: repository.workspaceId,
    repositoryConnectionId: repository.repositoryId,
    scmRepositoryIdentityId: identity.scmRepositoryIdentityId,
    pullRequestNumber,
    baseSha: dispatch.targetSha,
    mergeBaseSha: dispatch.mergeBaseSha,
    headSha: dispatch.headSha,
  };
  const workflowIdentityHash = sha256(
    canonicalJson({
      provider: "gitlab",
      configRefUri: dispatch.configRefUri,
      configSha: dispatch.configSha,
      runtimeImage: dispatch.runtimeImage,
      protectedBranch: dispatch.protectedBranch,
    }),
  );
  const current =
    await dependencies.identities.findScmRepositoryIdentityByExternalIdentity(
      externalIdentity,
    );
  if (
    !current ||
    current.scmRepositoryIdentityId !== identity.scmRepositoryIdentityId ||
    current.version !== identity.version ||
    current.currentWorkspaceId !== identity.currentWorkspaceId ||
    current.currentRepositoryConnectionId !==
      identity.currentRepositoryConnectionId ||
    !current.boundAt ||
    current.unboundAt !== null
  )
    throw new Error("gitlab_review_run_binding_changed");
  return Object.freeze({
    ...revision,
    sourceBaseUrl,
    reviewRevisionHash: sha256(canonicalJson(revision)),
    sourceRunId: dispatch.pipelineId,
    sourceRunAttempt: dispatch.jobId,
    workflowIdentityHash,
    projectId: repository.gitlabProjectId,
    publisherAccountId: repository.publisherAccountId!,
    runtimeImage: dispatch.runtimeImage,
    targetBranch: dispatch.targetBranch,
    bindingVersion: identity.version,
    requestId: dispatch.requestId,
    expiresAt: new Date(dispatch.expiresAt),
  });
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
