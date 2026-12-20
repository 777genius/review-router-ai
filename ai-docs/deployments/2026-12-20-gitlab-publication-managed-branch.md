# GitLab publication credential accepts the managed review branch: deployment

- Task ID: `2026-12-20-gitlab-publication-managed-branch`.
- Goal: GitLab reviews whose protected configuration lives on the ready managed review branch (`reviewrouter/managed-<hash>`) publish their result instead of failing with `scm_credential_unavailable`.
- Affected services/targets: database (migration `000194_gitlab_publication_managed_branch`), the worker custody grant `deploy/hetzner/db-grants/worker-gitlab-automation-custody.sql`. No application image behaviour changes beyond shipping the migration and grant.
- Implementation PR/issue: [PR #1137](https://github.com/777genius/review-router-ai/pull/1137) (Draft).
- Implementation reference: the PR head commit; not proof of merge or installation.
- Dependencies: `000193_gitlab_managed_review_branch` (managed branch columns) already applied. No runtime/Action release.
- Last updated: `2026-12-20`.

## Environment status

| Environment / target | Status    | Actual deployed version / image | Last verified (UTC) | Evidence / next step / blocker                                |
| -------------------- | --------- | ------------------------------- | ------------------- | ------------------------------------------------------------- |
| staging              | `pending` | Not verified                    | Not verified        | Ship with the next release batch (migration + custody grant). |
| production           | `pending` | Not verified                    | Not verified        | Ship with the next release batch (migration + custody grant). |

`pending` means no verified completion is recorded. Use the [status contract](README.md#status-contract).

## Applicability and prerequisites

Cause: `public.rr_gitlab_publication_credential` (migration 000189) still required `RepositoryConnection.defaultBranch = GitLabProtectedReviewConfig.protectedBranch`. After #1110 the API credential reader, the API dispatch check and the worker config store accept either the default branch (no managed branch) or the ready managed branch at the dispatched commit; the SQL routine was not updated, so every publication (both `mutate` and `reconcile_only`) on a managed-branch project returned no row.

Change: migration 000194 is `CREATE OR REPLACE` of the same routine, byte-identical to 000189 except the branch predicate, which now matches `apps/api/src/gitlab/prisma-gitlab-protected-publisher-credential.ts`:

```sql
AND ((p."managedBranchState" IS NULL AND r."defaultBranch" = cfg."protectedBranch")
  OR (p."managedBranchState" = 'ready' AND p."managedBranchName" = cfg."protectedBranch"
    AND p."managedBranchCommitSha" = cfg."configSha"))
```

Signature, return type, `SECURITY DEFINER`, `search_path`, owner handoff and `REVOKE ... FROM PUBLIC` are unchanged; `CREATE OR REPLACE` keeps the existing owner and the worker `EXECUTE`. No worker privilege is added. The custody grant pins the routine body by SHA-256 of `prosrc`; its expected digest is updated to the new body (`cf0a696a...`), so the release ACL step refuses any other body.

Behaviour notes:

- A run dispatched on the default branch while the project already has a `ready` managed branch is now denied, as it already is in the API reader.
- A managed branch in `create_pending`, `protect_pending` or `repair_required`, another managed branch name, or another commit than the dispatched `configSha` is denied.
- Publications that already failed with `scm_credential_unavailable` are not retried by this change; only new or still-active attempts benefit.

## Ordered rollout

Follow the [release process](../operations/07-environments-and-release-management.md) (`deploy/hetzner/release.sh`); the migration and grant run in its existing order.

1. Backup (`release.sh backup`).
2. Migrate (`release.sh migrate`): applies 000194. Then the same step reapplies `worker-gitlab-automation-custody.sql`, which verifies the new body digest and grants `EXECUTE` to `reviewrouter_worker`. Both must come from the same source revision.
3. Swap the images as usual. The old worker image calls the same signature, so order between migration and swap does not matter.

## Verification and completion

- Ledger: `000194_gitlab_publication_managed_branch` finished, no unfinished rows.
- Grant log ends without `gitlab automation custody routine integrity failed`; `has_function_privilege('reviewrouter_worker', 'public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text)', 'EXECUTE')` is true and false for `public` and `reviewrouter_api`.
- One GitLab review on the disposable managed-branch project publishes its summary/discussion; its publication attempt has no `scm_credential_unavailable`.
- Failure signal: new `scm_credential_unavailable` for a project with `managedBranchState = 'ready'` (check that `managedBranchCommitSha` equals the run's `configSha`).

## Retry, partial completion, and rollback

- The migration is idempotent in effect (`CREATE OR REPLACE` of one routine, no data change). The grant file is idempotent and safe to rerun.
- If the migration applied but the grant step failed, fix and rerun the grant step from the same source; do not edit the routine by hand.
- Rollback: forward-only. To restore the old behaviour apply the 000189 routine body via a new migration and restore the old digest (`fcdb8b7e...`) in the grant file. Rolling back the image alone does not change the routine and is harmless.

## Related links

- `packages/platform/db/prisma/migrations/000194_gitlab_publication_managed_branch/migration.sql`
- `deploy/hetzner/db-grants/worker-gitlab-automation-custody.sql`
- `apps/worker/src/gitlab-publication-custody.postgres.test.ts`
- `apps/api/src/gitlab/prisma-gitlab-protected-publisher-credential.ts`
- [Release process](../operations/07-environments-and-release-management.md)

## Execution log

| Time (UTC)   | Environment          | Operator   | Actual version / image | Step and observed result | Evidence | Next action                 |
| ------------ | -------------------- | ---------- | ---------------------- | ------------------------ | -------- | --------------------------- |
| Not executed | staging / production | Unassigned | Not verified           | Not deployed.            | None     | Ship with the next release. |
