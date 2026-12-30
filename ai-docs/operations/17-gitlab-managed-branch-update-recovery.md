# Stuck GitLab managed branch update

The worker moves a project's `reviewrouter/managed-*` branch to a new runtime
image (`gitlab-managed-branch-update.ts`, SQL routine
`rr_gitlab_managed_branch_update`). While `managedBranchState` is
`update_pending`, reviews of that project queue.

## See it

- Setup shows "ReviewRouter is updating this project's review branch"
  (`gitlab_managed_branch_update_required`). The same message appears when a
  `ready` branch names an image without a release binding.
- The worker logs `GitLab managed branch update failed` (count only, no reason).
- `GitLabProjectProvisioning`, read only: `managedBranchState`,
  `managedBranchName`, `managedBranchCommitSha` (head before the update),
  `managedBranchRuntimeImage` (old), `managedBranchTargetImage` (new),
  `sourceBaseUrl`, `projectId`, `phase`, `updatedAt`.

Never edit these rows. The worker retries a pending update on its own, every
two minutes, or after six hours when GitLab refused the commit or push. It does
so even when the project is not in `REVIEW_ROUTER_GITLAB_BRANCH_UPDATE_PROJECTS`.
Restarting the worker clears the retry delay.

## Fix the cause

Check in this order.

1. The worker no longer sees the project. It needs a selected, not archived
   repository, an `active` GitLab installation, `phase = 'completed'`, and for a
   self-managed instance `REVIEW_ROUTER_GITLAB_INSTANCES_ENABLED=1`.
2. The GitLab authorization of the person who connected the project is not
   active or cannot refresh. That person authorizes setup again.
3. The target image has no release binding on web, API and worker, or a
   self-managed target lacks `"supportsSelfManaged": true`. Restore the binding.
   Changing `REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE` does not change a pending
   target.
4. The managed branch is not protected as setup left it (Maintainers push and
   merge, no force push), or the account lost push access. Restore the rule and
   the role.
5. The branch head is neither `managedBranchCommitSha` nor one ReviewRouter
   commit on top of it with exactly the generated `.gitlab-ci.yml`. Someone else
   changed the branch, and the worker never overwrites it. A Maintainer
   temporarily unprotects the branch, resets it to `managedBranchCommitSha`,
   and protects it again with the settings of step 4. Keep the foreign commits
   on another branch first.

After the fix, wait for the next attempt and check that the state is `ready`,
`managedBranchRuntimeImage` is the target and the target column is empty. Then
push to a merge request and confirm a published review.

## Other states

If first-time setup reports an existing managed-name branch and no reusable
receipt exists, stop. The name alone does not establish who created or owns the
branch. Ask the project owner to inspect its history, protection, CI variables,
webhooks and publisher credentials, and look for the original ReviewRouter
database receipt and credential custody. Do not adopt, reset or delete the
branch based only on its name. Resume setup with the original receipt only
after its identity and the external state have been verified; if the receipt
cannot be recovered, reconcile the exact old resources with their owner before
starting a new setup. ReviewRouter asks GitLab for matching branch names only.
A malformed or unverifiable response also requires review.

`create_pending` and `protect_pending` belong to first-time setup, not to the
update. Run setup of the project again as the same person; it reconciles the
branch instead of creating it twice. `gitlab_managed_branch_repair_required`
means the branch or its protection differs from the receipt: apply steps 4
and 5.

## Before rolling back past runner tags

A worker built before the runner tag option (migration
`000203_gitlab_managed_branch_runner_tag`) does not know the tag. Its next image
update rewrites `.gitlab-ci.yml` without `tags`, attests that file as correct and
so removes the tag silently. The job then runs on any untagged runner or waits.

1. Find tagged projects, read only:

   ```sql
   SELECT "sourceBaseUrl", "projectId", "managedBranchState"
   FROM "GitLabProjectProvisioning" WHERE "managedBranchRunnerTag" IS NOT NULL;
   ```

2. Remove every one of them from `REVIEW_ROUTER_GITLAB_BRANCH_UPDATE_PROJECTS`.
   `all` cannot exclude a project: replace it with an explicit list of untagged
   projects, or leave it empty.
3. No tagged project may be in `update_pending`: the worker finishes a pending
   update even for a project that is not listed. Let the current worker finish it
   (fix the cause as above if it is stuck), then check the state again. If it
   cannot finish, do not start the older worker.
4. Roll back. Older web, API and worker do not accept a tagged job, so reviews of
   tagged projects do not run until you roll forward again. Leave the column in
   place.
