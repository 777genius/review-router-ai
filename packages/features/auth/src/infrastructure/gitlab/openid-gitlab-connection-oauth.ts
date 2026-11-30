import { createHash } from "node:crypto";
import { Agent as HttpAgent } from "node:http";
import { Agent as HttpsAgent } from "node:https";
import { performance } from "node:perf_hooks";
import {
  Issuer,
  custom,
  generators,
  type BaseClient,
  type TokenSet,
} from "openid-client";
import type { GitLabConnectionOAuthPort } from "../../application/ports/gitlab-connection-port";
import {
  GitLabConnectionFailure,
  type GitLabConnectionConfiguration,
  type GitLabConnectionGrant,
  type GitLabConnectionPurpose,
  type GitLabConsentClaim,
  type GitLabConsentStart,
  type GitLabRefreshClaim,
} from "../../domain/gitlab-connection";
import { validateGitLabConfiguration } from "../../domain/gitlab-connection-policy";

const requestTimeoutMs = 5_000;

/** Fixed trusted GitLab endpoints and the existing public OAuth protocol owner. */
export class OpenIdGitLabConnectionOAuth implements GitLabConnectionOAuthPort {
  private readonly client: BaseClient;
  private readonly configuration: GitLabConnectionConfiguration;
  private readonly tokenInfoUrl: string;
  private readonly userUrl: string;

  constructor(
    configuration: GitLabConnectionConfiguration,
    clientSecret: string,
  ) {
    validateGitLabConfiguration(configuration);
    if (!clientSecret || clientSecret.length > 16_384)
      throw new GitLabConnectionFailure("connection-unavailable");
    this.configuration = Object.freeze({ ...configuration });
    const root = configuration.providerInstance;
    this.tokenInfoUrl = root + "/oauth/token/info";
    this.userUrl = root + "/api/v4/user";
    const tokenUrl = root + "/oauth/token";
    const issuer = new Issuer({
      issuer: root,
      authorization_endpoint: root + "/oauth/authorize",
      token_endpoint: tokenUrl,
    });
    this.client = new issuer.Client({
      client_id: configuration.clientId,
      client_secret: clientSecret,
      redirect_uris: [configuration.callbackUrl],
      response_types: ["code"],
      token_endpoint_auth_method: "client_secret_post",
    });
    this.client[custom.http_options] = (url) => {
      if (![tokenUrl, this.tokenInfoUrl, this.userUrl].includes(url.href))
        throw new GitLabConnectionFailure("instance-conflict");
      return { timeout: requestTimeoutMs, agent: requestDeadlineAgent(url) };
    };
  }

  begin(purpose: GitLabConnectionPurpose): GitLabConsentStart {
    const state = generators.state();
    const verifier = generators.codeVerifier();
    return {
      state,
      verifier,
      authorizationUrl: this.client.authorizationUrl({
        state,
        code_challenge: generators.codeChallenge(verifier),
        code_challenge_method: "S256",
        redirect_uri: this.configuration.callbackUrl,
        scope: purpose === "inventory" ? "read_api" : "api",
      }),
    };
  }

  async exchange(input: {
    readonly state: string;
    readonly code: string;
    readonly issuer?: string;
    readonly claim: GitLabConsentClaim;
  }): Promise<GitLabConnectionGrant> {
    const expected = input.claim.configuration;
    if (
      expected.providerInstance !== this.configuration.providerInstance ||
      expected.clientId !== this.configuration.clientId ||
      expected.callbackUrl !== this.configuration.callbackUrl ||
      createHash("sha256").update(input.state).digest("hex") !==
        input.claim.stateDigest ||
      input.claim.expiresAt.getTime() <= Date.now()
    )
      throw new GitLabConnectionFailure("intent-unavailable");
    const startedAt = Date.now();
    try {
      const tokens = await this.client.oauthCallback(
        this.configuration.callbackUrl,
        {
          state: input.state,
          code: input.code,
          ...(input.issuer === undefined ? {} : { iss: input.issuer }),
        },
        {
          state: input.state,
          code_verifier: input.claim.verifier,
          response_type: "code",
        },
      );
      return await this.observeGrant(tokens, input.claim.purpose, startedAt);
    } catch (error) {
      return closedFailure(error);
    }
  }

  async refresh(claim: GitLabRefreshClaim): Promise<GitLabConnectionGrant> {
    const startedAt = Date.now();
    try {
      const tokens = await this.client.refresh(claim.refreshToken, {
        exchangeBody: { redirect_uri: this.configuration.callbackUrl },
      });
      const grant = await this.observeGrant(tokens, "inventory", startedAt);
      if (
        grant.nativeUserId !== claim.nativeUserId ||
        grant.refreshToken === null
      )
        throw new GitLabConnectionFailure("provider-invalid");
      return grant;
    } catch (error) {
      return closedFailure(error);
    }
  }

  private async observeGrant(
    tokens: TokenSet,
    purpose: GitLabConnectionPurpose,
    requestStartedAt: number,
  ): Promise<GitLabConnectionGrant> {
    const tokenSeconds = tokens.expires_in;
    if (
      typeof tokens.access_token !== "string" ||
      !tokens.access_token ||
      tokens.access_token.length > 16_384 ||
      tokens.token_type?.toLowerCase() !== "bearer" ||
      (tokens.refresh_token !== undefined &&
        (typeof tokens.refresh_token !== "string" ||
          !tokens.refresh_token ||
          tokens.refresh_token.length > 16_384))
    )
      throw new GitLabConnectionFailure("provider-invalid");
    const tokenDeadline = finiteDeadline(tokenSeconds, requestStartedAt);
    const infoStartedAt = Date.now();
    const info = await this.resource(this.tokenInfoUrl, tokens);
    const profile = await this.resource(this.userUrl, tokens);
    const required = purpose === "inventory" ? "read_api" : "api";
    if (
      info === null ||
      typeof info !== "object" ||
      Array.isArray(info) ||
      !("resource_owner_id" in info) ||
      typeof info.resource_owner_id !== "number" ||
      !Number.isSafeInteger(info.resource_owner_id) ||
      info.resource_owner_id <= 0 ||
      !("scope" in info) ||
      !Array.isArray(info.scope) ||
      info.scope.length !== 1 ||
      info.scope[0] !== required ||
      !("application" in info) ||
      info.application === null ||
      typeof info.application !== "object" ||
      !("uid" in info.application) ||
      info.application.uid !== this.configuration.clientId ||
      !("created_at" in info) ||
      typeof info.created_at !== "number" ||
      !Number.isSafeInteger(info.created_at) ||
      info.created_at <= 0 ||
      !("expires_in" in info) ||
      profile === null ||
      typeof profile !== "object" ||
      Array.isArray(profile) ||
      !("id" in profile) ||
      profile.id !== info.resource_owner_id ||
      !("username" in profile) ||
      typeof profile.username !== "string" ||
      !profile.username ||
      profile.username.length > 256 ||
      /[\r\n]/u.test(profile.username)
    )
      throw new GitLabConnectionFailure("provider-invalid");
    const infoDeadline = finiteDeadline(info.expires_in, infoStartedAt);
    const accessTokenExpiresAt = new Date(
      Math.min(tokenDeadline, infoDeadline),
    );
    if (accessTokenExpiresAt.getTime() <= Date.now())
      throw new GitLabConnectionFailure("provider-invalid");
    return {
      nativeUserId: String(info.resource_owner_id),
      login: profile.username,
      scopes: [required],
      accessToken: tokens.access_token,
      refreshToken: purpose === "setup" ? null : (tokens.refresh_token ?? null),
      accessTokenExpiresAt,
    };
  }

  private async resource(url: string, tokens: TokenSet): Promise<unknown> {
    const response = await this.client.requestResource(url, tokens, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (response.statusCode === 401)
      throw new GitLabConnectionFailure("reconnect-required");
    if (response.statusCode === 403)
      throw new GitLabConnectionFailure("permission-required");
    if (
      response.statusCode !== 200 ||
      !response.body ||
      response.body.length > 16_384
    )
      throw new GitLabConnectionFailure("provider-invalid");
    return JSON.parse(response.body.toString("utf8"));
  }
}

function finiteDeadline(seconds: unknown, startedAt: number): number {
  if (
    typeof seconds !== "number" ||
    !Number.isSafeInteger(seconds) ||
    seconds <= 0 ||
    !Number.isSafeInteger(startedAt + seconds * 1_000)
  )
    throw new GitLabConnectionFailure("provider-invalid");
  return startedAt + seconds * 1_000;
}

function closedFailure(error: unknown): never {
  if (error instanceof GitLabConnectionFailure) throw error;
  throw new GitLabConnectionFailure("provider-unavailable");
}

/** One private connection owns the request deadline, including response reads. */
function requestDeadlineAgent(url: URL): HttpAgent {
  const expiresAt = performance.now() + requestTimeoutMs;
  const agent: HttpAgent =
    url.protocol === "https:"
      ? new HttpsAgent({ keepAlive: false })
      : new HttpAgent({ keepAlive: false });
  const createConnection = agent.createConnection.bind(agent);
  agent.createConnection = (options, callback) => {
    // The public native HTTP/HTTPS agents synchronously return their socket.
    const socket = createConnection(options, callback);
    if (socket === null || socket === undefined)
      throw new GitLabConnectionFailure("provider-unavailable");
    let responseBytes = 0;
    socket.on("data", (chunk: Buffer) => {
      responseBytes += chunk.byteLength;
      if (responseBytes > 65_536)
        socket.destroy(new Error("gitlab_connection_response_limit"));
    });
    const deadline = setTimeout(
      () => socket.destroy(new Error("gitlab_connection_deadline")),
      Math.max(0, expiresAt - performance.now()),
    );
    deadline.unref();
    socket.once("close", () => clearTimeout(deadline));
    return socket;
  };
  return agent;
}
