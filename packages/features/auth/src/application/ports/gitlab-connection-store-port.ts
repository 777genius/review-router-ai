import type {
  GitLabConnectionClaim,
  GitLabConnectionConfiguration,
  GitLabConnectionLease,
  GitLabConnectionStatus,
  GitLabConsentStart,
  GitLabDiscoveryGrant,
  GitLabRefreshClaim,
} from "../../domain/gitlab-connection";
import type { ScmConsentActor } from "../../domain/scm-consent-actor";
import type { GitLabConnectionOAuthPort } from "./gitlab-connection-oauth-port";

export interface GitLabConnectionPrincipalPort {
  read(): Promise<ScmConsentActor | null>;
}

/**
 * The durable owner must enforce the session, registration, expiry, expected
 * revision and one-use claim inside its transaction, not trust the caller's
 * earlier checks. Cancellation must affect only the exact original intent.
 */
export interface GitLabConnectionStorePort {
  read(
    userId: string,
    configuration: GitLabConnectionConfiguration,
  ): Promise<GitLabConnectionStatus>;
  prepare(input: {
    readonly actor: ScmConsentActor;
    readonly configuration: GitLabConnectionConfiguration;
    readonly expectedRevision: number | null;
    readonly start: GitLabConsentStart;
  }): Promise<void>;
  claim(input: {
    readonly actor: ScmConsentActor;
    readonly configuration: GitLabConnectionConfiguration;
    readonly state: string;
  }): Promise<GitLabConnectionClaim>;
  complete(
    claim: GitLabConnectionClaim,
    grant: GitLabDiscoveryGrant,
  ): Promise<void>;
  cancel(state: string, actor: ScmConsentActor): Promise<void>;
  disconnect(input: {
    readonly actor: ScmConsentActor;
    readonly configuration: GitLabConnectionConfiguration;
    readonly expectedRevision: number | null;
  }): Promise<void>;
  lease(
    actor: ScmConsentActor,
    configuration: GitLabConnectionConfiguration,
  ): Promise<GitLabConnectionLease | GitLabRefreshClaim>;
  commitRefresh(
    actor: ScmConsentActor,
    configuration: GitLabConnectionConfiguration,
    claim: GitLabRefreshClaim,
    grant: GitLabDiscoveryGrant,
  ): Promise<void>;
  failRefresh(claim: GitLabRefreshClaim): Promise<void>;
  /** Hand the grant back: the refresh token was never sent. */
  releaseRefresh(claim: GitLabRefreshClaim): Promise<void>;
  assertLease(
    actor: ScmConsentActor,
    configuration: GitLabConnectionConfiguration,
    lease: GitLabConnectionLease,
  ): Promise<void>;
  invalidateLease(lease: GitLabConnectionLease): Promise<void>;
}

export interface GitLabConnectionDependencies {
  readonly principals: GitLabConnectionPrincipalPort;
  readonly store: GitLabConnectionStorePort;
  readonly oauth: GitLabConnectionOAuthPort;
  readonly configuration: GitLabConnectionConfiguration;
}
