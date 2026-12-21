# GitLab publication credential accepts the managed review branch: deployment

- Task ID: `2026-12-20-gitlab-publication-managed-branch`.
- Goal: GitLab reviews whose protected configuration lives on the ready managed review branch (`reviewrouter/managed-<hash>`) publish their result instead of failing with `scm_credential_unavailable`.
- Affected services/targets: database (migration `000194_gitlab_publication_managed_branch`), the worker custody grant `deploy/hetzner/db-grants/worker-gitlab-automation-custody.sql`. No application image behaviour changes beyond shipping the migration and grant.
- Implementation PRs: [PR #1137](https://github.com/777genius/review-router-ai/pull/1137) (migration `9cf99cd3`) and [PR #1139](https://github.com/777genius/review-router-ai/pull/1139) (owner ACL `91fcb213`).
- Implementation reference: the PR head commit; not proof of merge or installation.
- Dependencies: `000193_gitlab_managed_review_branch` (managed branch columns) already applied. No runtime/Action release.
- Last updated: `2026-12-21`.

## Environment status

| Environment / target | Status      | Actual deployed version / image                                                                             | Last verified (UTC) | Evidence / next step / blocker                                                                                                                                                     |
| -------------------- | ----------- | ----------------------------------------------------------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending`   | Not verified                                                                                                | Not verified        | Use a release containing PR #1139, and verify the definer owner can read the nine required config and pause columns.                                                               |
| production           | `installed` | RR image `9cf99cd34d41f7c59b81c979a81ffcba98f6c1fe`; custody ACL `91fcb2137a21eff16111629525dd3ff4b45cfa83` | 2026-12-21          | Migration 000194 and the owner column grants are installed; worker dummy calls no longer fail with 42501, readiness 200. Real publication and inline acceptance remain unverified. |

`pending` means no verified completion is recorded. Use the [status contract](README.md#status-contract).

## Applicability and prerequisites

Cause: `public.rr_gitlab_publication_credential` (migration 000189) still required `RepositoryConnection.defaultBranch = GitLabProtectedReviewConfig.protectedBranch`. After #1110 the API credential reader, the API dispatch check and the worker config store accept either the default branch (no managed branch) or the ready managed branch at the dispatched commit; the SQL routine was not updated, so every publication (both `mutate` and `reconcile_only`) on a managed-branch project returned no row.

Change: migration 000194 is `CREATE OR REPLACE` of the same routine, byte-identical to 000189 except the branch predicate, which now matches `apps/api/src/gitlab/prisma-gitlab-protected-publisher-credential.ts`:

```sql
AND ((p."managedBranchState" IS NULL AND r."defaultBranch" = cfg."protectedBranch")
  OR (p."managedBranchState" = 'ready' AND p."managedBranchName" = cfg."protectedBranch"
    AND p."managedBranchCommitSha" = cfg."configSha"))
```

Signature, return type, `SECURITY DEFINER`, `search_path`, owner handoff and `REVOKE ... FROM PUBLIC` are unchanged; `CREATE OR REPLACE` preserves existing ownership and privileges; the migration's explicit `$owner_handoff$` block moves ownership to `reviewrouter_release_schema_owner` (when that role exists), and the custody grant in the same release step moves it back to `reviewrouter`. No worker privilege is added. The custody grant pins the routine body by SHA-256 of `prosrc`; its expected digest is updated to the new body (`cf0a696a...`), so the release ACL step refuses any other body.

The original owner handoff was insufficient on production: the eventual function owner `reviewrouter` did not own `GitLabProtectedReviewConfig` or `ReviewSchedulingPause` and lacked the SELECT privileges used by the routine. A worker Prisma call raised SQLSTATE `42501` before evaluating the publication fence. PR #1139 grants only the five config columns and four pause columns needed by that function to the trusted definer owner; no direct credential table read is granted to the worker. A separate regression test runs with a non-superuser function owner and the production-like grant contract calls the function as the worker LOGIN.

Behaviour notes:

- A run dispatched on the default branch loses its credential in both modes, including `reconcile_only`, as soon as the project gets any non-NULL `managedBranchState` (`create_pending`, `protect_pending`, `ready`, `repair_required`). A managed-branch run loses it when `managedBranchCommitSha` moves away from its `configSha` (or the state leaves `ready`) during publication. Such in-flight publications fail with `scm_credential_unavailable` and their possible effect cannot be reconciled. This matches the API reader; it is fail-closed by design.
- A managed branch in `create_pending`, `protect_pending` or `repair_required`, another managed branch name, or another commit than the dispatched `configSha` is denied.
- Publications that already failed with `scm_credential_unavailable` are not retried by this change; only new or still-active attempts benefit.

## Ordered rollout

Follow the [release process](../operations/07-environments-and-release-management.md) (`deploy/hetzner/release.sh`); the migration and grant run in its existing order.

1. Backup (`release.sh backup`).
2. Migrate (`release.sh migrate`): applies 000194. Then the same step reapplies `worker-gitlab-automation-custody.sql`, which verifies the new body digest and grants `EXECUTE` to `reviewrouter_worker`. Both must come from the same source revision.
3. Swap the images as usual. The old worker image calls the same signature, so order between migration and swap does not matter.

## Verification and completion

- Ledger: `000194_gitlab_publication_managed_branch` finished, no unfinished rows.
- The staging release includes PR #1139; verify its function owner can SELECT the five configuration and four pause columns.
- Grant log ends without `gitlab automation custody routine integrity failed`; `has_function_privilege('reviewrouter_worker', 'public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text)', 'EXECUTE')` is true and false for `public` and `reviewrouter_api`.
- One GitLab review on the disposable managed-branch project publishes its summary/discussion; its publication attempt has no `scm_credential_unavailable`.
- Failure signal: new `scm_credential_unavailable` for a project with `managedBranchState = 'ready'` (check that `managedBranchCommitSha` equals the run's `configSha`).
- Monitoring: count publication attempts with `lastErrorCode = 'scm_credential_unavailable'` before and for a day after the release. Compare failures with the branch, authorization, credential and definer-owner dependencies; this generic code does not identify which dependency failed.

## Retry, partial completion, and rollback

- The migration is idempotent in effect (`CREATE OR REPLACE` of one routine, no data change). The grant file commits denial before qualifying its pinned function bodies; an integrity refusal can leave worker EXECUTE closed. Diagnose a failed or unknown result and verify the exact source and live ACL before any recovery; do not blindly repeat an uncertain effect.
- If the migration applied but the grant step failed, establish the actual result, fix the cause and use the same verified source for recovery; do not edit the routine by hand.
- An image rollback does not remove the owner column grants. Reverting those grants requires an explicit, reviewed REVOKE of the nine added SELECT columns while preserving pre-existing grants; that also returns publication to the observed failure. Rolling back the image does not revert migration 000194.
- Do not run `release.sh migrate` (or the custody grant) from a revision older than this change once 000194 is applied: its grant file expects the old digest `fcdb8b7e...`, so its deny step revokes `EXECUTE` from all ten GitLab custody routines, its verify step then fails, and the worker loses all GitLab automation until the grant is rerun from this or a later revision.
- Restoring the old routine is forward-only: a new migration with the 000189 body plus the matching digest in the grant file, shipped together.

## Related links

- `packages/platform/db/prisma/migrations/000194_gitlab_publication_managed_branch/migration.sql`
- `deploy/hetzner/db-grants/worker-gitlab-automation-custody.sql`
- `apps/worker/src/gitlab-publication-custody.postgres.test.ts`
- `apps/api/src/gitlab/prisma-gitlab-protected-publisher-credential.ts`
- [Release process](../operations/07-environments-and-release-management.md)

## Execution log

| Time (UTC)             | Environment | Operator         | Actual version / image                        | Step and observed result                                                                                                                                                                                                                                                                                                                                                                                                          | Evidence                                                                                                                                                                                                                                  | Next action                                                                                                 |
| ---------------------- | ----------- | ---------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 2026-12-20 19:32-19:45 | production  | release operator | `9cf99cd3`, image `sha256:07809f37d572`       | `release.sh all 9cf99cd34d41f7c59b81c979a81ffcba98f6c1fe --apply` from the previous `6f2a83a9`: build, pgBackRest full backup `20261220-203229F` error=false, migrate (ledger 208 rows, 0 unfinished, `000194` finished), canonical ACL and worker/web/API GitLab grants passed, swap applied, verify passed (api, worker, web, scan on `9cf99cd3`, no restarts; runtime ACL checks api 24, worker 61, web 10 pass; `ready=200`). | Read-only DB check: `rr_gitlab_publication_credential` exists, `SECURITY DEFINER`, owner `reviewrouter`, body digest `cf0a696a`; `EXECUTE` true for `reviewrouter_worker`, false for `reviewrouter_api`, `reviewrouter_web` and `public`. | Observe one managed-branch GitLab publication and the `scm_credential_unavailable` count for a day.         |
| 2026-12-21 06:22       | production  | release operator | custody ACL `91fcb213` on RR image `9cf99cd3` | Full pgBackRest backup `20261221-072118F` completed with `error=false`; the tested grant-only wrapper acquired the canonical activation advisory lock, verified ten exact function bodies, applied the grant once and returned `publication_grant_verified`.                                                                                                                                                                      | Worker Prisma dummy calls for both purposes return zero rows without the former 42501; the owner has the nine SELECT columns, worker has EXECUTE but no direct ciphertext SELECT, public/API cannot EXECUTE; `/ready` 200.                | Wait for real managed-branch publication and inspect inline comments before changing status from installed. |

An isolated GitLab acceptance run started on 2026-12-21 at 06:23 UTC (`pipeline 3226769044`, execution `rr:execution:e8d7e0d6d634e29a85e4171bfba75822d4b520cc`). A model request completed, but a subsequent NVIDIA call returned HTTP 429 and the execution became partial. The protected job failed at 06:53 UTC. Publication reached the credential/inventory reconciliation path, then remained `reconciling` with `gitlab_discussion_write_outcome_unknown`; a GitLab readback during reconciliation showed no bot note. The effect is uncertain, so it must not be retried blindly. This is evidence of the owner ACL repair, not evidence of summary or inline publication.
