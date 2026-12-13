import type { ScmConsentActor } from "./scm-consent-actor";

/** Product repository consent; never use a sign-in or job token here. */
export type GitLabConnectionConfiguration = {
  readonly sourceBaseUrl: "https://gitlab.com";
  readonly clientId: string;
  readonly callbackUrl: string;
};

export type GitLabConsentStart = {
  readonly scope: GitLabConnectionScope;
  readonly state: string;
  readonly verifier: string;
  readonly authorizationUrl: string;
};

/** Only the owning consent store may supply this after its one-use claim. */
export type GitLabDiscoveryConsentClaim = {
  readonly scope: GitLabConnectionScope;
  readonly configuration: GitLabConnectionConfiguration;
  readonly state: string;
  readonly verifier: string;
};

/** Server-only grant facts; never serialize this type to a UI or job. */
export type GitLabConnectionScope = "read_api" | "api";

export function isGitLabConnectionScope(
  value: string,
): value is GitLabConnectionScope {
  return value === "read_api" || value === "api";
}

export type GitLabDiscoveryGrant = {
  readonly sourceBaseUrl: "https://gitlab.com";
  readonly externalUserId: string;
  readonly login: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly accessTokenExpiresAt: Date;
  readonly scope: GitLabConnectionScope;
};

/** Store claims include the actor and revision of the original intent. */
export type GitLabConnectionClaim = GitLabDiscoveryConsentClaim & {
  readonly actor: ScmConsentActor;
  readonly expectedRevision: number | null;
};

export type GitLabConnectionStatus = {
  readonly revision: number | null;
  readonly state:
    | "missing"
    | "connected"
    | "reconnect-required"
    | "conflict"
    | "busy";
  readonly login: string | null;
  readonly scope?: GitLabConnectionScope | null;
};

export function validateGitLabDiscoveryGrant(
  grant: GitLabDiscoveryGrant,
  configuration: GitLabConnectionConfiguration,
  now: Date,
): void {
  if (
    grant.sourceBaseUrl !== configuration.sourceBaseUrl ||
    (grant.scope !== "read_api" && grant.scope !== "api") ||
    !/^[1-9][0-9]{0,19}$/u.test(grant.externalUserId) ||
    !grant.login ||
    grant.login.length > 255 ||
    /[\u0000-\u001f\u007f]/u.test(grant.login) ||
    !grant.accessToken ||
    grant.accessToken.length > 16_384 ||
    !grant.refreshToken ||
    grant.refreshToken.length > 16_384 ||
    !Number.isFinite(grant.accessTokenExpiresAt.getTime()) ||
    grant.accessTokenExpiresAt.getTime() <= now.getTime()
  ) {
    throw new Error("gitlab_connection_provider_invalid");
  }
}

/** Server-only credential lease. Callers receive only a scoped operation result. */
export type GitLabConnectionLease = {
  readonly userId: string;
  readonly scope: GitLabConnectionScope;
  readonly kind: "ready";
  readonly authorizationId: string;
  readonly revision: number;
  readonly externalUserId: string;
  readonly accessToken: string;
  readonly accessTokenExpiresAt: Date;
};

export type GitLabRefreshClaim = {
  readonly scope: GitLabConnectionScope;
  readonly kind: "refresh";
  readonly authorizationId: string;
  readonly revision: number;
  readonly attemptId: string;
  readonly externalUserId: string;
  readonly refreshToken: string;
};
