export type GitLabInstanceAppRegistration = {
  readonly instanceId: string;
  readonly baseUrl: string;
  readonly ownerUserId: string;
  readonly clientId: string;
  readonly clientSecret: string;
};

export interface GitLabInstanceRegistryPort {
  /**
   * Stores the owner's OAuth app for the instance, replacing their previous
   * one. The secret is encrypted by the adapter and never read back here.
   */
  saveApp(input: GitLabInstanceAppRegistration): Promise<void>;
}
