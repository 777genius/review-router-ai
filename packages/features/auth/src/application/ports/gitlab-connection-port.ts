import type {
  GitLabConnectionActor,
  GitLabConnectionConfiguration,
  GitLabConnectionGrant,
  GitLabConnectionLease,
  GitLabConnectionPurpose,
  GitLabConnectionStatus,
  GitLabConsentClaim,
  GitLabConsentConfirmation,
  GitLabConsentStart,
  GitLabRefreshClaim,
  GitLabResumeContext,
} from "../../domain/gitlab-connection";

export interface GitLabConnectionOAuthPort {
  begin(purpose: GitLabConnectionPurpose): GitLabConsentStart;
  exchange(input: {
    readonly state: string;
    readonly code: string;
    readonly issuer?: string;
    readonly claim: GitLabConsentClaim;
  }): Promise<GitLabConnectionGrant>;
  refresh(claim: GitLabRefreshClaim): Promise<GitLabConnectionGrant>;
}

export interface GitLabConnectionStorePort {
  read(
    actor: GitLabConnectionActor,
    purpose: GitLabConnectionPurpose,
  ): Promise<GitLabConnectionStatus>;
  prepare(input: {
    readonly actor: GitLabConnectionActor;
    readonly purpose: GitLabConnectionPurpose;
    readonly expectedRevision: number | null;
    readonly resume: GitLabResumeContext;
    readonly start: GitLabConsentStart;
  }): Promise<void>;
  claim(
    actor: GitLabConnectionActor,
    state: string,
  ): Promise<GitLabConsentClaim>;
  stage(claim: GitLabConsentClaim, grant: GitLabConnectionGrant): Promise<void>;
  confirmation(
    actor: GitLabConnectionActor,
    state: string,
  ): Promise<GitLabConsentConfirmation>;
  resume(
    actor: GitLabConnectionActor,
    state: string,
  ): Promise<GitLabResumeContext>;
  invalidateLease(lease: GitLabConnectionLease): Promise<void>;
  confirm(
    actor: GitLabConnectionActor,
    state: string,
  ): Promise<GitLabResumeContext>;
  cancel(actor: GitLabConnectionActor, state: string): Promise<void>;
  disconnect(
    actor: GitLabConnectionActor,
    expectedRevision: number | null,
  ): Promise<void>;
  lease(
    actor: GitLabConnectionActor,
    purpose: GitLabConnectionPurpose,
    resume?: GitLabResumeContext,
  ): Promise<GitLabConnectionLease | GitLabRefreshClaim>;
  commitRefresh(
    actor: GitLabConnectionActor,
    claim: GitLabRefreshClaim,
    grant: GitLabConnectionGrant,
  ): Promise<void>;
  failRefresh(claim: GitLabRefreshClaim): Promise<void>;
  assertLease(
    actor: GitLabConnectionActor,
    lease: GitLabConnectionLease,
  ): Promise<void>;
  finishSetup(
    actor: GitLabConnectionActor,
    lease: GitLabConnectionLease,
  ): Promise<void>;
  abandonSetup(
    actor: GitLabConnectionActor,
    expectedRevision: number | null,
  ): Promise<void>;
}

export interface GitLabConnectionDependencies {
  readonly configuration: GitLabConnectionConfiguration;
  readonly principals: { read(): Promise<GitLabConnectionActor | null> };
  readonly authorizeResume: (
    actor: GitLabConnectionActor,
    resume: GitLabResumeContext,
  ) => Promise<void>;
  readonly store: GitLabConnectionStorePort;
  readonly oauth: GitLabConnectionOAuthPort;
}
