import type { ScmConsentActor } from "./scm-consent-actor";

/** Product repository consent; never use a sign-in or job token here. */
export type GitLabConnectionConfiguration = {
  readonly sourceBaseUrl: "https://gitlab.com";
  readonly clientId: string;
  readonly callbackUrl: string;
};

export type GitLabConsentStart = {
  readonly state: string;
  readonly verifier: string;
  readonly authorizationUrl: string;
};

/** Only the owning consent store may supply this after its one-use claim. */
export type GitLabDiscoveryConsentClaim = {
  readonly configuration: GitLabConnectionConfiguration;
  readonly state: string;
  readonly verifier: string;
};

/** Server-only grant facts; never serialize this type to a UI or job. */
export type GitLabDiscoveryGrant = {
  readonly sourceBaseUrl: "https://gitlab.com";
  readonly externalUserId: string;
  readonly login: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly accessTokenExpiresAt: Date;
  readonly scope: "read_api";
};

/** Store claims include the actor and revision of the original intent. */
export type GitLabConnectionClaim = GitLabDiscoveryConsentClaim & {
  readonly actor: ScmConsentActor;
  readonly expectedRevision: number | null;
};

export type GitLabConnectionStatus = {
  readonly revision: number | null;
  readonly state: "missing" | "connected" | "reconnect-required" | "conflict";
  readonly login: string | null;
};
