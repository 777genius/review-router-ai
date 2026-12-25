import {
  Issuer,
  custom,
  generators,
  type BaseClient,
  type TokenSet,
} from "openid-client";
import type { Agent } from "node:http";
import { findSafeOutboundError } from "@reviewrouter/platform-safe-outbound";
import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";
import { z } from "zod";
import type { GitLabConnectionOAuthPort } from "../../application/ports/gitlab-connection-oauth-port";
import {
  gitLabRefreshNotSent,
  isGitLabConnectionTarget,
  type GitLabConnectionConfiguration,
  GitLabConsentStart,
  GitLabDiscoveryConsentClaim,
  GitLabDiscoveryGrant,
  GitLabRefreshClaim,
  type GitLabConnectionScope,
} from "../../domain/gitlab-connection";
import { requestDeadlineAgent } from "../oauth/request-deadline-agent";

const timeoutMs = 5_000;
/** First version with project service accounts on every edition. */
const minimumInstanceMajorVersion = 19;
const profileSchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  username: z.string().min(1).max(255),
  is_admin: z.boolean().optional(),
});
const metadataSchema = z.object({ version: z.string().max(64) });
const tokenInfoSchema = z.object({
  resource_owner_id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  scope: z.tuple([z.enum(["read_api", "api"])]),
  application: z.object({ uid: z.string() }),
  expires_in: z.number().int().positive().max(86_400),
});

const connectFailureCodes = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ENETUNREACH",
  "EHOSTUNREACH",
]);

/** Timeouts and resets can follow a sent request, so they do not qualify. */
function raisedBeforeRequestSent(error: unknown): boolean {
  const outbound = findSafeOutboundError(error);
  if (outbound) return outbound.raisedBeforeRequestSent;
  const code = (error as { code?: unknown } | null)?.code;
  return (
    typeof code === "string" &&
    (connectFailureCodes.has(code) ||
      /CERT|SELF_SIGNED|^ERR_TLS|UNABLE_TO_VERIFY/u.test(code))
  );
}

/** Read-only transport. The application must consume a durable intent first. */
export class OpenIdGitLabConnectionOAuth implements GitLabConnectionOAuthPort {
  private readonly client: BaseClient;
  private readonly configuration: GitLabConnectionConfiguration;
  private readonly resourceOrigin: string;

  constructor(
    configuration: GitLabConnectionConfiguration,
    clientSecret: string,
    options: {
      // The fixture supplies a real loopback OAuth peer, not production inputs.
      readonly issuer?: Issuer;
      readonly resourceOrigin?: string;
      /** Guarded connections, required for an instance chosen by a user. */
      readonly agent?: (url: URL) => Agent;
    } = {},
  ) {
    const origin = configuration.sourceBaseUrl;
    const callback = new URL(configuration.callbackUrl);
    const loopback =
      callback.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(callback.hostname);
    if (
      !isGitLabConnectionTarget(configuration) ||
      (origin !== gitLabDotComBaseUrl && !options.agent) ||
      !configuration.clientId.trim() ||
      configuration.clientId !== configuration.clientId.trim() ||
      !clientSecret.trim() ||
      callback.username ||
      callback.password ||
      callback.search ||
      callback.hash ||
      (callback.protocol !== "https:" && !loopback)
    ) {
      throw new Error("gitlab_connection_unavailable");
    }
    const issuer =
      options.issuer ??
      new Issuer({
        issuer: origin,
        authorization_endpoint: origin + "/oauth/authorize",
        token_endpoint: origin + "/oauth/token",
      });
    this.resourceOrigin = options.resourceOrigin ?? origin;
    this.configuration = Object.freeze({ ...configuration });
    this.client = new issuer.Client({
      client_id: configuration.clientId,
      client_secret: clientSecret,
      redirect_uris: [configuration.callbackUrl],
      response_types: ["code"],
      token_endpoint_auth_method: "client_secret_post",
    });
    this.client[custom.http_options] = (url) => ({
      timeout: timeoutMs,
      agent: options.agent?.(url) ?? requestDeadlineAgent(url, timeoutMs),
    });
  }

  begin(scope: GitLabConnectionScope = "read_api"): GitLabConsentStart {
    if (scope !== "read_api" && scope !== "api")
      throw new Error("gitlab_connection_unavailable");
    const state = generators.state();
    const verifier = generators.codeVerifier();
    return {
      scope,
      state,
      verifier,
      authorizationUrl: this.client.authorizationUrl({
        state,
        scope,
        code_challenge: generators.codeChallenge(verifier),
        code_challenge_method: "S256",
        redirect_uri: this.configuration.callbackUrl,
      }),
    };
  }

  async exchange(input: {
    readonly code: string;
    readonly state: string;
    readonly claim: GitLabDiscoveryConsentClaim;
  }): Promise<GitLabDiscoveryGrant> {
    const configuration = this.configuration;
    if (
      input.claim.state !== input.state ||
      input.claim.configuration.sourceBaseUrl !== configuration.sourceBaseUrl ||
      input.claim.configuration.clientId !== configuration.clientId ||
      input.claim.configuration.callbackUrl !== configuration.callbackUrl
    ) {
      throw new Error("gitlab_connection_intent_unavailable");
    }
    try {
      const tokens = await this.client.oauthCallback(
        configuration.callbackUrl,
        { state: input.state, code: input.code },
        {
          state: input.claim.state,
          code_verifier: input.claim.verifier,
          response_type: "code",
        },
      );
      const grant = await this.observeGrant(tokens, input.claim.scope);
      // Checked at consent only: failing a refresh would drop a good grant.
      if (
        configuration.sourceBaseUrl === gitLabDotComBaseUrl ||
        (await this.isSupportedVersion(tokens))
      )
        return grant;
    } catch {
      // Never return provider response bodies, authorization codes or secrets.
      throw new Error("gitlab_connection_provider_unavailable");
    }
    throw new Error("gitlab_instance_version_unsupported");
  }

  async refresh(claim: GitLabRefreshClaim): Promise<GitLabDiscoveryGrant> {
    // Only this first request carries the token. Later failures never release
    // it. The provider error is dropped: it may hold response bodies.
    const tokens = await this.client
      .refresh(claim.refreshToken, {
        exchangeBody: { redirect_uri: this.configuration.callbackUrl },
      })
      .catch((error: unknown) => {
        throw new Error(
          raisedBeforeRequestSent(error)
            ? gitLabRefreshNotSent
            : "gitlab_connection_provider_unavailable",
        );
      });
    try {
      const grant = await this.observeGrant(tokens, claim.scope);
      if (grant.externalUserId !== claim.externalUserId) {
        throw new Error("gitlab_connection_provider_invalid");
      }
      return grant;
    } catch {
      throw new Error("gitlab_connection_provider_unavailable");
    }
  }

  private async observeGrant(
    tokens: TokenSet,
    expectedScope: GitLabConnectionScope,
  ): Promise<GitLabDiscoveryGrant> {
    const configuration = this.configuration;
    const expiry = (tokens.expires_at ?? 0) * 1_000;
    if (
      !tokens.access_token ||
      !tokens.refresh_token ||
      tokens.access_token.length > 16_384 ||
      tokens.refresh_token.length > 16_384 ||
      tokens.token_type?.toLowerCase() !== "bearer" ||
      !Number.isSafeInteger(expiry) ||
      expiry <= Date.now()
    ) {
      throw new Error("gitlab_connection_provider_invalid");
    }
    // GitLab token responses may omit scope. Read effective grant facts from
    // the token-info endpoint and bound expiry by the earlier provider fact.
    const infoStartedAt = Date.now();
    const info = tokenInfoSchema.parse(
      await this.readJson(this.resourceOrigin + "/oauth/token/info", tokens),
    );
    const expiresAt = new Date(
      Math.min(expiry, infoStartedAt + info.expires_in * 1_000),
    );
    if (
      info.application.uid !== configuration.clientId ||
      info.scope[0] !== expectedScope
    ) {
      throw new Error("gitlab_connection_provider_invalid");
    }
    const profile = profileSchema.parse(
      await this.readJson(this.resourceOrigin + "/api/v4/user", tokens),
    );
    if (
      profile.id !== info.resource_owner_id ||
      !Number.isFinite(expiresAt.getTime()) ||
      expiresAt.getTime() <= Date.now()
    ) {
      throw new Error("gitlab_connection_provider_invalid");
    }
    return {
      sourceBaseUrl: configuration.sourceBaseUrl,
      externalUserId: String(profile.id),
      login: profile.username,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      accessTokenExpiresAt: expiresAt,
      scope: expectedScope,
      ...(configuration.sourceBaseUrl !== gitLabDotComBaseUrl
        ? { instanceAdmin: profile.is_admin === true }
        : {}),
    };
  }

  private async isSupportedVersion(tokens: TokenSet): Promise<boolean> {
    const { version } = metadataSchema.parse(
      await this.readJson(this.resourceOrigin + "/api/v4/metadata", tokens),
    );
    return Number.parseInt(version, 10) >= minimumInstanceMajorVersion;
  }

  private async readJson(url: string, tokens: TokenSet): Promise<unknown> {
    const response = await this.client.requestResource(url, tokens, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (
      response.statusCode !== 200 ||
      !response.body ||
      response.body.length > 65_536
    ) {
      throw new Error("gitlab_connection_provider_invalid");
    }
    return JSON.parse(response.body.toString("utf8")) as unknown;
  }
}
