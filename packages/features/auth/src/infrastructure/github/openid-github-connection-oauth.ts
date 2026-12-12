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
import type { GitHubConnectionOAuthPort } from "../../application/ports/github-connection-port";
import {
  GitHubConnectionFailure,
  type GitHubConnectionConfiguration,
  type GitHubConnectionGrant,
  type GitHubConsentClaim,
  type GitHubConsentStart,
} from "../../domain/github-connection";

const requestTimeoutMs = 5_000;

/** OAuth protocol belongs to the pinned public client; credentials stay server-side. */
export class OpenIdGitHubConnectionOAuth implements GitHubConnectionOAuthPort {
  private readonly client: BaseClient;
  private readonly configuration: GitHubConnectionConfiguration;

  constructor(
    configuration: GitHubConnectionConfiguration,
    clientSecret: string,
    // Tests supply an actual loopback OAuth server through the public Issuer API.
    issuer = new Issuer({
      // RFC 9207: GitHub answers authorization with `iss` set to this value.
      issuer: "https://github.com/login/oauth",
      authorization_endpoint: "https://github.com/login/oauth/authorize",
      token_endpoint: "https://github.com/login/oauth/access_token",
    }),
    private readonly userUrl = "https://api.github.com/user",
  ) {
    this.configuration = Object.freeze({ ...configuration });
    this.client = new issuer.Client({
      client_id: configuration.clientId,
      client_secret: clientSecret,
      redirect_uris: [configuration.callbackUrl],
      response_types: ["code"],
      token_endpoint_auth_method: "client_secret_post",
    });
    this.client[custom.http_options] = (url) => ({
      timeout: requestTimeoutMs,
      agent: requestDeadlineAgent(url),
    });
  }

  begin(): GitHubConsentStart {
    const state = generators.state();
    const verifier = generators.codeVerifier();
    const authorizationUrl = new URL(
      this.client.authorizationUrl({
        state,
        code_challenge: generators.codeChallenge(verifier),
        code_challenge_method: "S256",
        redirect_uri: this.configuration.callbackUrl,
      }),
    );
    // GitHub App permissions are configured on the App, not OAuth scopes.
    authorizationUrl.searchParams.delete("scope");
    return { state, verifier, authorizationUrl: authorizationUrl.href };
  }

  async exchange(input: {
    readonly state: string;
    readonly code: string;
    readonly issuer?: string;
    readonly claim: GitHubConsentClaim;
  }): Promise<GitHubConnectionGrant> {
    const config = input.claim.configuration;
    if (
      config.appSlug !== this.configuration.appSlug ||
      config.clientId !== this.configuration.clientId ||
      config.callbackUrl !== this.configuration.callbackUrl
    )
      throw new GitHubConnectionFailure("intent-unavailable");
    return this.exchangeIdentity({
      state: input.state,
      code: input.code,
      ...(input.issuer === undefined ? {} : { issuer: input.issuer }),
      verifier: input.claim.verifier,
    });
  }

  /** Fresh provider control only. Adoption never persists an SCM credential. */
  async proveIdentity(input: {
    readonly state: string;
    readonly code: string;
    readonly issuer?: string;
    readonly verifier: string;
  }): Promise<{ readonly githubUserId: string }> {
    const grant = await this.exchangeIdentity(input);
    return { githubUserId: grant.githubUserId };
  }

  private async exchangeIdentity(input: {
    readonly state: string;
    readonly code: string;
    readonly issuer?: string;
    readonly verifier: string;
  }): Promise<GitHubConnectionGrant> {
    const config = this.configuration;
    const startedAt = Date.now();
    try {
      const tokens = await this.client.oauthCallback(
        config.callbackUrl,
        {
          state: input.state,
          code: input.code,
          ...(input.issuer === undefined ? {} : { iss: input.issuer }),
        },
        {
          state: input.state,
          code_verifier: input.verifier,
          response_type: "code",
        },
      );
      if (!tokens.access_token || tokens.token_type?.toLowerCase() !== "bearer")
        throw new GitHubConnectionFailure("provider-invalid");
      const response = await this.client.requestResource(this.userUrl, tokens, {
        method: "GET",
        headers: {
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
      });
      if (
        response.statusCode !== 200 ||
        !response.body ||
        response.body.length > 16_384
      )
        throw new GitHubConnectionFailure("provider-invalid");
      const profile: unknown = JSON.parse(response.body.toString("utf8"));
      if (
        profile === null ||
        typeof profile !== "object" ||
        !("id" in profile) ||
        !("login" in profile) ||
        typeof profile.id !== "number" ||
        !Number.isSafeInteger(profile.id) ||
        profile.id <= 0 ||
        typeof profile.login !== "string"
      )
        throw new GitHubConnectionFailure("provider-invalid");
      return {
        githubUserId: String(profile.id),
        login: profile.login,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token ?? null,
        accessTokenExpiresAt: accessDeadline(tokens),
        refreshTokenExpiresAt: durationDeadline(
          tokens.refresh_token_expires_in,
          startedAt,
        ),
      };
    } catch (error) {
      if (error instanceof GitHubConnectionFailure) throw error;
      // Provider error bodies and tokens never become a public error or a log;
      // the original error stays attached so the route can log only its class.
      throw new GitHubConnectionFailure("provider-unavailable", {
        cause: error,
      });
    }
  }
}

function durationDeadline(seconds: unknown, startedAt: number): Date | null {
  if (seconds === undefined) return null;
  if (
    typeof seconds !== "number" ||
    !Number.isSafeInteger(seconds) ||
    seconds <= 0 ||
    !Number.isSafeInteger(startedAt + seconds * 1_000)
  )
    throw new GitHubConnectionFailure("provider-invalid");
  const date = new Date(startedAt + seconds * 1_000);
  if (!Number.isFinite(date.getTime()))
    throw new GitHubConnectionFailure("provider-invalid");
  return date;
}

function accessDeadline(tokens: TokenSet): Date | null {
  const seconds = tokens.expires_at;
  // TokenSet.expires_in is NaN when the provider omits an access-token expiry.
  if (seconds === undefined) return null;
  if (
    typeof seconds !== "number" ||
    !Number.isSafeInteger(seconds) ||
    seconds <= 0
  )
    throw new GitHubConnectionFailure("provider-invalid");
  const milliseconds = seconds * 1_000;
  const deadline = new Date(milliseconds);
  if (
    !Number.isSafeInteger(milliseconds) ||
    !Number.isFinite(deadline.getTime()) ||
    milliseconds <= Date.now()
  )
    throw new GitHubConnectionFailure("provider-invalid");
  return deadline;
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
      throw new GitHubConnectionFailure("provider-unavailable");
    const deadline = setTimeout(
      () => socket.destroy(new Error("github_connection_deadline")),
      Math.max(0, expiresAt - performance.now()),
    );
    deadline.unref();
    socket.once("close", () => clearTimeout(deadline));
    return socket;
  };
  return agent;
}
