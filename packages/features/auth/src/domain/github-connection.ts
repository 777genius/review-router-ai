// Native sign-in issues a UUID v4; central sign-in uses the persisted CUID.
// These are local generation identifiers, not bearer credentials.
const nativeConsentSessionId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const centralConsentSessionId = /^c[0-9a-z]{24}$/u;

export function isNativeConsentSessionId(value: unknown): value is string {
  return typeof value === "string" && nativeConsentSessionId.test(value);
}

export function isCentralConsentSessionId(value: unknown): value is string {
  return typeof value === "string" && centralConsentSessionId.test(value);
}

/** Product consent is distinct from the credential used to sign in. */
export interface GitHubConnectionActor {
  readonly userId: string;
  readonly sessionId: string;
  /** Required for central sessions; the original in-memory proof is never serialized. */
  readonly centralAuthorityValid?: () => boolean;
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
  try {
    if (actor.centralAuthorityValid?.() === true) return;
  } catch {
    // A failed owning proof check is the same closed denial as an expired proof.
  }
  throw new GitHubConnectionFailure("sign-in-required");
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
  requireLiveGitHubConnectionActor(expected);
  requireLiveGitHubConnectionActor(current);
}
