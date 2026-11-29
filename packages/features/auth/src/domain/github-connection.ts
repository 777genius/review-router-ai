/** Product consent is distinct from the credential used to sign in. */
export interface GitHubConnectionActor {
  readonly userId: string;
  readonly sessionId: string;
}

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
  constructor(readonly code: GitHubConnectionFailureCode) {
    super(code);
    this.name = "GitHubConnectionFailure";
  }
}

export function requireSameGitHubConnectionActor(
  expected: GitHubConnectionActor,
  current: GitHubConnectionActor | null,
): void {
  if (
    current === null ||
    current.userId !== expected.userId ||
    current.sessionId !== expected.sessionId
  )
    throw new GitHubConnectionFailure("sign-in-required");
}
