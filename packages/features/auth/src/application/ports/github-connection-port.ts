import type {
  GitHubConnectionActor,
  GitHubConnectionConfiguration,
  GitHubConnectionGrant,
  GitHubConnectionStatus,
  GitHubConsentClaim,
  GitHubConsentStart,
} from "../../domain/github-connection";

export interface GitHubConnectionPrincipalPort {
  read(): Promise<GitHubConnectionActor | null>;
}

export interface GitHubConnectionOAuthPort {
  begin(): GitHubConsentStart;
  exchange(input: {
    readonly state: string;
    readonly code: string;
    readonly issuer?: string;
    readonly claim: GitHubConsentClaim;
  }): Promise<GitHubConnectionGrant>;
}

export interface GitHubConnectionStorePort {
  read(userId: string, appSlug: string): Promise<GitHubConnectionStatus>;
  prepare(input: {
    readonly actor: GitHubConnectionActor;
    readonly configuration: GitHubConnectionConfiguration;
    readonly expectedRevision: number | null;
    readonly start: GitHubConsentStart;
  }): Promise<void>;
  claim(input: {
    readonly actor: GitHubConnectionActor;
    readonly configuration: GitHubConnectionConfiguration;
    readonly state: string;
  }): Promise<GitHubConsentClaim>;
  complete(
    claim: GitHubConsentClaim,
    grant: GitHubConnectionGrant,
  ): Promise<void>;
  cancel(state: string, actor: GitHubConnectionActor): Promise<void>;
  disconnect(input: {
    readonly actor: GitHubConnectionActor;
    readonly appSlug: string;
    readonly expectedRevision: number | null;
  }): Promise<void>;
}

export interface GitHubConnectionDependencies {
  readonly principals: GitHubConnectionPrincipalPort;
  readonly store: GitHubConnectionStorePort;
  readonly oauth: GitHubConnectionOAuthPort;
  readonly configuration: GitHubConnectionConfiguration;
}
