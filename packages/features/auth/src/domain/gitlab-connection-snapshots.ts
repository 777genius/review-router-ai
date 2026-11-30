import type {
  GitLabConnectionActor,
  GitLabConnectionGrant,
  GitLabConnectionLease,
  GitLabConsentClaim,
} from "./gitlab-connection";

/** Copy caller-owned facts before any lock or I/O; retain the original live owner. */
export function snapshotGitLabActor(
  actor: GitLabConnectionActor,
): GitLabConnectionActor {
  const expires = actor.sessionExpiresAt.getTime();
  const valid = actor.valid;
  return Object.freeze({
    userId: actor.userId,
    sessionId: actor.sessionId,
    sessionExpiresAt: new Date(expires),
    valid: () => valid() && expires > Date.now(),
    centralBinding:
      actor.centralBinding === null
        ? null
        : Object.freeze({
            bindingId: actor.centralBinding.bindingId,
            bindingRevision: actor.centralBinding.bindingRevision,
            accountRevision: actor.centralBinding.accountRevision,
            securityEpoch: actor.centralBinding.securityEpoch,
            attachmentGeneration: actor.centralBinding.attachmentGeneration,
          }),
    nativeIdentity:
      actor.nativeIdentity === null
        ? null
        : Object.freeze({ ...actor.nativeIdentity }),
  });
}

export function snapshotGitLabGrant(
  grant: GitLabConnectionGrant,
): GitLabConnectionGrant {
  return Object.freeze({
    nativeUserId: grant.nativeUserId,
    login: grant.login,
    scopes: Object.freeze([...grant.scopes]),
    accessToken: grant.accessToken,
    refreshToken: grant.refreshToken,
    accessTokenExpiresAt: new Date(grant.accessTokenExpiresAt.getTime()),
  });
}

export function snapshotGitLabClaim(
  claim: GitLabConsentClaim,
): GitLabConsentClaim {
  return Object.freeze({
    stateDigest: claim.stateDigest,
    actor: snapshotGitLabActor(claim.actor),
    configuration: Object.freeze({ ...claim.configuration }),
    purpose: claim.purpose,
    expectedRevision: claim.expectedRevision,
    verifier: claim.verifier,
    expiresAt: new Date(claim.expiresAt.getTime()),
    resume: Object.freeze({
      workspaceId: claim.resume.workspaceId,
      sourceUrl: claim.resume.sourceUrl,
      projectIds: Object.freeze([...claim.resume.projectIds]),
    }),
  });
}

export function snapshotGitLabLease(
  lease: GitLabConnectionLease,
): GitLabConnectionLease {
  return Object.freeze({
    authorizationId: lease.authorizationId,
    revision: lease.revision,
    attemptId: lease.attemptId,
    nativeUserId: lease.nativeUserId,
    purpose: lease.purpose,
    accessToken: lease.accessToken,
    accessTokenExpiresAt: new Date(lease.accessTokenExpiresAt.getTime()),
    resume:
      lease.resume === null
        ? null
        : Object.freeze({
            ...lease.resume,
            projectIds: Object.freeze([...lease.resume.projectIds]),
          }),
  });
}
