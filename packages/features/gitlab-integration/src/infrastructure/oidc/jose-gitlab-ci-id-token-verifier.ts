import {
  createRemoteJWKSet,
  customFetch,
  decodeJwt,
  errors,
  jwtVerify,
  type JWTVerifyGetKey,
} from "jose";
import type { GitLabCiIdTokenVerifierPort } from "../../application/ports/gitlab-ci-id-token-verifier-port";
import {
  defaultGitLabIssuer,
  gitLabCiIdTokenClaimsSchema,
  type GitLabCiIdTokenClaims,
} from "../../domain/gitlab-ci-identity";

export type JoseGitLabCiIdTokenVerifierOptions = {
  readonly jwks?: JWTVerifyGetKey;
  readonly issuer?: string;
  readonly jwksUrl?: string;
  /** Fetch for the JWKS request; required for a user's instance. */
  readonly fetch?: typeof fetch;
  readonly clockToleranceSeconds?: number;
};

export class JoseGitLabCiIdTokenVerifier implements GitLabCiIdTokenVerifierPort {
  private readonly jwks: JWTVerifyGetKey;
  readonly issuer: string;
  private readonly clockToleranceSeconds: number;

  constructor(options: JoseGitLabCiIdTokenVerifierOptions = {}) {
    this.issuer = normalizeIssuer(options.issuer ?? defaultGitLabIssuer);
    this.jwks =
      options.jwks ??
      createRemoteJWKSet(
        new URL(options.jwksUrl ?? `${this.issuer}/oauth/discovery/keys`),
        options.fetch ? { [customFetch]: options.fetch } : {},
      );
    this.clockToleranceSeconds = options.clockToleranceSeconds ?? 60;
  }

  async verify(input: {
    readonly token: string;
    readonly audience: string;
  }): Promise<GitLabCiIdTokenClaims> {
    let verified;
    try {
      verified = await jwtVerify(input.token, this.jwks, {
        issuer: this.issuer,
        audience: input.audience,
        clockTolerance: this.clockToleranceSeconds,
      });
    } catch (error) {
      if (error instanceof errors.JWKSTimeout) {
        throw new Error("gitlab_ci_jwks_unavailable", { cause: error });
      }
      throw error;
    }

    return gitLabCiIdTokenClaimsSchema.parse(verified.payload);
  }
}

/**
 * Picks the trust root by the token's unverified `iss`, which is used only as a
 * lookup key: an issuer that is neither home nor registered is refused before
 * any request leaves the process.
 */
export class InstanceGitLabCiIdTokenVerifier implements GitLabCiIdTokenVerifierPort {
  private readonly instances = new Map<string, JoseGitLabCiIdTokenVerifier>();

  constructor(
    private readonly home: JoseGitLabCiIdTokenVerifier,
    private readonly input: {
      /** Enabled user instances, read on every call so disabling is immediate. */
      readonly baseUrls: () => Promise<readonly string[]>;
      readonly fetch: typeof fetch;
    },
  ) {}

  async verify(input: {
    readonly token: string;
    readonly audience: string;
  }): Promise<GitLabCiIdTokenClaims> {
    const issuer = unverifiedIssuer(input.token);
    // A malformed token fails the home check without a key request.
    if (issuer === undefined || issuer === this.home.issuer)
      return this.home.verify(input);
    if (!(await this.input.baseUrls()).includes(issuer))
      throw new Error("gitlab_ci_issuer_unknown");
    let verifier = this.instances.get(issuer);
    if (!verifier) {
      verifier = new JoseGitLabCiIdTokenVerifier({
        issuer,
        fetch: this.input.fetch,
      });
      this.instances.set(issuer, verifier);
    }
    return verifier.verify(input);
  }
}

function unverifiedIssuer(token: string): string | undefined {
  try {
    return decodeJwt(token).iss;
  } catch {
    return undefined;
  }
}

function normalizeIssuer(issuer: string): string {
  return issuer.replace(/\/+$/, "");
}
