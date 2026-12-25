import {
  hasLiveScmConsentAuthority,
  isCentralConsentSessionId,
  sameScmConsentGeneration,
  type ScmConsentActor,
} from "./scm-consent-actor";

export {
  isCentralConsentSessionId,
  isNativeConsentSessionId,
} from "./scm-consent-actor";

/** Retain the existing public GitHub contract while sharing the local actor. */
export type GitHubConnectionActor = ScmConsentActor;

export interface GitHubConnectionConfiguration {
  readonly appSlug: string;
  readonly clientId: string;
  readonly callbackUrl: string;
}

export interface GitHubConnectionStatus {
  readonly revision: number | null;
  readonly state: "missing" | "connected" | "reconnect-required" | "conflict";
  readonly login: string | null;
}

export interface GitHubConsentStart {
  readonly state: string;
  readonly verifier: string;
  readonly authorizationUrl: string;
}

export interface GitHubConsentClaim {
  readonly stateDigest: string;
  readonly actor: GitHubConnectionActor;
  readonly configuration: GitHubConnectionConfiguration;
  readonly expectedRevision: number | null;
  readonly verifier: string;
}

export interface GitHubConnectionGrant {
  readonly githubUserId: string;
  readonly login: string;
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly accessTokenExpiresAt: Date | null;
  readonly refreshTokenExpiresAt: Date | null;
}

export type GitHubConnectionFailureCode =
  | "sign-in-required"
  | "connection-changed"
  | "owner-conflict"
  | "intent-unavailable"
  | "provider-unavailable"
  | "provider-invalid"
  | "connection-unavailable";

export class GitHubConnectionFailure extends Error {
  constructor(
    readonly code: GitHubConnectionFailureCode,
    options?: ErrorOptions,
  ) {
    super(code, options);
    this.name = "GitHubConnectionFailure";
  }
}

/** Native sessions retain their existing contract. Central authority never defaults to live. */
export function requireLiveGitHubConnectionActor(
  actor: GitHubConnectionActor,
): void {
  if (!isCentralConsentSessionId(actor.sessionId)) return;
  if (hasLiveScmConsentAuthority(actor)) return;
  throw new GitHubConnectionFailure("sign-in-required");
}

export function requireSameGitHubConnectionActor(
  expected: GitHubConnectionActor,
  current: GitHubConnectionActor | null,
): void {
  if (current === null || !sameScmConsentGeneration(expected, current))
    throw new GitHubConnectionFailure("sign-in-required");
  requireLiveGitHubConnectionActor(expected);
  requireLiveGitHubConnectionActor(current);
}
