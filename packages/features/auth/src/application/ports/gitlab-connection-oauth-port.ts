import type {
  GitLabConsentStart,
  GitLabDiscoveryConsentClaim,
  GitLabDiscoveryGrant,
  GitLabRefreshClaim,
} from "../../domain/gitlab-connection";

export interface GitLabConnectionOAuthPort {
  begin(): GitLabConsentStart;
  exchange(input: {
    readonly code: string;
    readonly state: string;
    readonly claim: GitLabDiscoveryConsentClaim;
  }): Promise<GitLabDiscoveryGrant>;
  refresh(claim: GitLabRefreshClaim): Promise<GitLabDiscoveryGrant>;
}
