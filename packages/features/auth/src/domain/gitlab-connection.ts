import type { ScmConsentActor } from "./scm-consent-actor";

import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";

/** Product repository consent; never use a sign-in or job token here. */
export type GitLabConnectionConfiguration = {
  /** The instance key. */
  readonly sourceBaseUrl: string;
  readonly clientId: string;
  readonly callbackUrl: string;
  /** The registered app of a self-managed instance; absent for GitLab.com. */
  readonly instanceAppId?: string;
};

export const gitLabDotComCallbackPath = "/api/connections/gitlab/callback";
const instanceCallbackPath =
  /^\/api\/connections\/gitlab\/callback\/i\/[0-9a-f]{32}$/u;

/**
 * GitLab.com uses the product app and its own path. Every other instance needs
 * a registered app and its own redirect URI (RFC 9700 4.4).
 */
export function isGitLabConnectionTarget(
  configuration: GitLabConnectionConfiguration,
): boolean {
  const { pathname } = new URL(configuration.callbackUrl);
  if (configuration.sourceBaseUrl === gitLabDotComBaseUrl)
    return (
      configuration.instanceAppId === undefined &&
      pathname === gitLabDotComCallbackPath
    );
  return (
    Boolean(configuration.instanceAppId) &&
    /^https:\/\/[a-z0-9.-]+$/u.test(configuration.sourceBaseUrl) &&
    instanceCallbackPath.test(pathname)
  );
}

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
  readonly sourceBaseUrl: string;
  /** Administrator of a self-managed instance, as observed at consent. */
  readonly instanceAdmin?: boolean;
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
    /[\p{Cc}]/u.test(grant.login) ||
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

/** The refresh request never left this process, so the token is unused. */
export const gitLabRefreshNotSent = "gitlab_connection_refresh_not_sent";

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
