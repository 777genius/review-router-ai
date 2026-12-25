# GitLab publication settles issued writes after the run was revoked: deployment

- Task ID: `2026-12-25-gitlab-revoked-publication-reconcile`.
- Goal: when a review run is revoked before its publication finished (for example, the CI job died), comments that GitLab already accepted are confirmed and recorded instead of staying `reconciling` with `scm_credential_unavailable`. Nothing is written to GitLab for a revoked run.
- Affected services/targets: database (migration `000198_gitlab_revoked_publication_reconcile`), the worker custody grant `deploy/hetzner/db-grants/worker-gitlab-automation-custody.sql`, worker. API and Web only take the ordinary matching image.
- Implementation PR: branch `fix/gitlab-revoked-publication-reconcile`.
- Dependencies: `000195_gitlab_namespace_workspaces`. No runtime/Action release.
- Last updated: `2026-12-25`.

## Environment status

| Environment / target | Status    | Actual deployed version / image | Last verified (UTC) | Evidence / next step / blocker                      |
| -------------------- | --------- | ------------------------------- | ------------------- | --------------------------------------------------- |
| staging              | `pending` | Not verified                    | Not verified        | Reconcile actual state and fill the rollout record. |
| production           | `pending` | Not verified                    | Not verified        | Reconcile actual state and fill the rollout record. |

`pending` means no verified completion is recorded. Use the [status contract](README.md#status-contract).

## Behaviour

- `rr_gitlab_publication_credential` keeps every predicate of 000195 except one: a `revoked` run authorization is accepted for `reconcile_only`. `mutate` still needs an active one, and an `expired` one is denied for both purposes.
- The limit is the operation's existing `effectReportUntil` (equal to `reconcileUntil`, 24 hours after the publication deadline with the current limits). The authorization's own deadlines do not apply to a revoked run because nobody renews it.
- A deselected, archived, disconnected or suspended project, a lost claim, a superseded request or an invalid bot credential is denied as before.
- The worker records success only if GitLab shows exactly the planned object, there are no duplicates and every other live fact still matches. Otherwise the operation ends as before when its window closes.
- Operations that were never sent stay unsent.

## Ordered rollout

Follow the [release process](../operations/07-environments-and-release-management.md) (`deploy/hetzner/release.sh`): backup, migrate, then images. The migration and the custody grant must come from the same source revision, because the grant pins the new routine body digest. The old worker image works with the new routine, so the order between migration and swap does not matter.

Migrations 000196 and 000197 are reserved by other open PRs. If they are released later than 000198, Prisma still applies them; check `prisma migrate status` instead of the last number.

## Verification and completion

- The ledger has `000198_gitlab_revoked_publication_reconcile` finished, and the grant log has no `gitlab automation custody routine integrity failed`.
- Operations of revoked runs that are still inside their window move from `reconciling` to `completed`, with no new note in the merge request.
- Operations whose window has already closed are not recovered.

## Retry, partial completion, and rollback

- The migration only replaces one routine and changes no data. Restoring the old rule needs a new migration together with the matching digest in the grant file.
- Do not run the custody grant from an older revision after 000198: its digest check fails and leaves the worker without its GitLab routines until the current grant is applied.

## Execution log

| Time (UTC)   | Environment          | Operator   | Actual version / image | Step and observed result | Evidence | Next action                  |
| ------------ | -------------------- | ---------- | ---------------------- | ------------------------ | -------- | ---------------------------- |
| Not executed | staging / production | Unassigned | Not verified           | Not executed.            | None     | Release after the PR merges. |
