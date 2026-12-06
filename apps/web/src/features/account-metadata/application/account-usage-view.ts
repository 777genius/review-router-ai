// Usage facts are read-only projections for the Accounts UI. Review selection is
// exact per binding; repository secrets are workspace+profile level because the
// secret payload identity is computed on the GitHub side and never returned to
// ReviewRouter. This reader must never claim a secret points at one account.
export type AccountUsageReview = {
  readonly targetKey: string;
  readonly repositoryName: string | null;
};
export type AccountUsageSecretRepository = {
  readonly repositoryName: string | null;
  readonly secretName: string | null;
};
export type AccountUsageView = {
  readonly reviews: readonly AccountUsageReview[];
  readonly secretRepositories: readonly AccountUsageSecretRepository[];
  // "profile" marks the honest scope: secrets follow the profile, not one row.
  readonly secretLevel: "profile";
};
