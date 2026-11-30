import type { AuthenticatedPrincipal } from "./authenticated-principal";

export type GitLabConnectionPurpose = "inventory" | "setup";

/** A fresh existing principal, never identity evidence derived from a product token. */
export interface GitLabConnectionActor {
  readonly userId: string;
  readonly sessionId: string;
  readonly sessionExpiresAt: Date;
  readonly valid: () => boolean;
  readonly centralBinding: AuthenticatedPrincipal["centralBinding"];
  readonly nativeIdentity: AuthenticatedPrincipal["nativeIdentity"];
}

export interface GitLabConnectionConfiguration {
  readonly providerInstance: string;
  readonly clientId: string;
  readonly callbackUrl: string;
}

/** Only local navigation and selected resource IDs survive an OAuth round trip. */
export interface GitLabResumeContext {
  readonly workspaceId: string | null;
  readonly sourceUrl: string | null;
  readonly projectIds: readonly string[];
}

export interface GitLabConsentStart {
  readonly state: string;
  readonly verifier: string;
  readonly authorizationUrl: string;
}

export interface GitLabConsentClaim {
  readonly stateDigest: string;
  readonly actor: GitLabConnectionActor;
  readonly configuration: GitLabConnectionConfiguration;
  readonly purpose: GitLabConnectionPurpose;
  readonly expectedRevision: number | null;
  readonly verifier: string;
  readonly expiresAt: Date;
  readonly resume: GitLabResumeContext;
}

export interface GitLabConnectionGrant {
  readonly nativeUserId: string;
  readonly login: string;
  readonly scopes: readonly string[];
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly accessTokenExpiresAt: Date;
}

export interface GitLabConnectionStatus {
  readonly revision: number | null;
  readonly state: "missing" | "connected" | "reconnect-required" | "busy";
  readonly login: string | null;
  readonly nativeUserId: string | null;
}

export interface GitLabConsentConfirmation {
  readonly login: string;
  readonly nativeUserId: string;
  readonly purpose: GitLabConnectionPurpose;
  readonly scopes: readonly string[];
  readonly expiresAt: Date;
  readonly resume: GitLabResumeContext;
}

export interface GitLabConnectionLease {
  readonly authorizationId: string;
  readonly revision: number;
  readonly attemptId: string | null;
  readonly nativeUserId: string;
  readonly purpose: GitLabConnectionPurpose;
  readonly accessToken: string;
  readonly accessTokenExpiresAt: Date;
  readonly resume: GitLabResumeContext | null;
}

export interface GitLabRefreshClaim {
  readonly authorizationId: string;
  readonly revision: number;
  readonly attemptId: string;
  readonly nativeUserId: string;
  readonly refreshToken: string;
}

export type GitLabConnectionFailureCode =
  | "sign-in-required"
  | "connection-unavailable"
  | "connection-changed"
  | "intent-unavailable"
  | "owner-conflict"
  | "instance-conflict"
  | "provider-invalid"
  | "provider-unavailable"
  | "permission-required"
  | "reconnect-required"
  | "connection-busy"
  | "setup-expired";

export class GitLabConnectionFailure extends Error {
  constructor(readonly code: GitLabConnectionFailureCode) {
    super(code);
    this.name = "GitLabConnectionFailure";
  }
}

/** Immutable issued generations are compared; display names cannot change authority. */
export function sameGitLabConnectionActor(
  expected: GitLabConnectionActor,
  actual: GitLabConnectionActor | null,
): boolean {
  if (
    !expected.valid() ||
    actual === null ||
    !actual.valid() ||
    expected.userId !== actual.userId ||
    expected.sessionId !== actual.sessionId ||
    expected.sessionExpiresAt.getTime() !== actual.sessionExpiresAt.getTime() ||
    actual.sessionExpiresAt.getTime() <= Date.now() ||
    expected.nativeIdentity?.provider !== actual.nativeIdentity?.provider ||
    expected.nativeIdentity?.instance !== actual.nativeIdentity?.instance ||
    expected.nativeIdentity?.externalUserId !==
      actual.nativeIdentity?.externalUserId
  )
    return false;
  const left = expected.centralBinding,
    right = actual.centralBinding;
  return left === null
    ? right === null
    : right !== null &&
        left.bindingId === right.bindingId &&
        left.bindingRevision === right.bindingRevision &&
        left.accountRevision === right.accountRevision &&
        left.securityEpoch === right.securityEpoch &&
        left.attachmentGeneration === right.attachmentGeneration;
}

export function requireSameGitLabConnectionActor(
  expected: GitLabConnectionActor,
  actual: GitLabConnectionActor | null,
): void {
  if (!sameGitLabConnectionActor(expected, actual))
    throw new GitLabConnectionFailure("sign-in-required");
}
