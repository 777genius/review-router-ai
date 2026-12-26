import type { GitLabRuntimeImages } from "@reviewrouter/features-gitlab-integration";

/** A null receipt is legacy; a partial or pending receipt cannot authorize CI. */
export function resolveGitLabManagedBranch(scope: {
  readonly managedBranchName?: string | null;
  readonly managedBranchCommitSha?: string | null;
  readonly managedBranchState?: string | null;
  readonly managedBranchRunnerTag?: string | null;
}): { name: string; commitSha: string; runnerTag?: string } | undefined {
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
    ...(scope.managedBranchRunnerTag
      ? { runnerTag: scope.managedBranchRunnerTag }
      : {}),
  };
}

/** Use the image recorded with the managed branch while its release binding is
 * retained. The branch content is still attested against this exact image. */
export function resolveGitLabManagedRuntimeImage(
  managedBranchRuntimeImage: string | null | undefined,
  images: GitLabRuntimeImages,
): string {
  if (managedBranchRuntimeImage == null) return images.current;
  if (!images.supported.has(managedBranchRuntimeImage))
    throw new Error("gitlab_managed_branch_update_required");
  return managedBranchRuntimeImage;
}
