/** A null receipt is legacy; a partial or pending receipt cannot authorize CI. */
export function resolveGitLabManagedBranch(scope: {
  readonly managedBranchName?: string | null;
  readonly managedBranchCommitSha?: string | null;
  readonly managedBranchState?: string | null;
}): { name: string; commitSha: string } | undefined {
  if (
    scope.managedBranchState == null &&
    scope.managedBranchName == null &&
    scope.managedBranchCommitSha == null
  )
    return undefined;
  if (
    scope.managedBranchState !== "ready" ||
    !scope.managedBranchName ||
    !scope.managedBranchCommitSha
  )
    throw new Error("gitlab_managed_branch_not_ready");
  return {
    name: scope.managedBranchName,
    commitSha: scope.managedBranchCommitSha,
  };
}
