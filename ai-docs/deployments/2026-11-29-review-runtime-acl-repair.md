# Review runtime database permission repair

- Task: repair restricted-role failures in review thread resolution, installation inventory sync, and authorized repository selection without weakening tenant or identity fences.
- Scope: API, worker and PostgreSQL privileges/functions; [implementation PR #1040](https://github.com/777genius/review-router-ai/pull/1040), [investigation PR #1037](https://github.com/777genius/review-router-ai/pull/1037).
- Rollout sources: [resolution migration](../../packages/platform/db/prisma/migrations/000169_review_resolution_repository_lock/migration.sql), [installation migration](../../packages/platform/db/prisma/migrations/000170_installation_runtime_authority/migration.sql), and [owner-controlled post-ACL step](../../deploy/hetzner/db-grants/worker-repository-sync.sql).

| Environment | Status                                                     | Actual version                | Evidence                                                        |
| ----------- | ---------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------- |
| staging     | pending                                                    | Not verified                  | No environment evidence                                         |
| production  | source/schema/ACL installed; behavior verification pending | `d524c09d` / image `8fc0b00b` | Paired Action 246 release, 2026-12-02; see reconciliation below |

## Production reconciliation — 2026-12-02

Production source/schema adoption at `d524c09d` / image `8fc0b00b` is recorded
in the [paired Action 246 rollout](2026-12-01-paired-action-246.md). That record
owns full identities, migration/ACL receipts and the maintenance window.
Staging is unverified; feature-specific acceptance below retains its own scope.

Migrations `000169_review_resolution_repository_lock` and
`000170_installation_runtime_authority`, their runtime consumers and the canonical
ACL/post-ACL continuation were adopted in that batch. The continuation reports
`migration_and_acl_verified`, no migration replay and no broadened custody
permissions. Its canonical ACL SHA256 is
`ebee8c346b587b01d50216e9898f368f23feef089b05595199b13dcd88cecc61`.
The separate narrow `GitHubWebhookFence` owner handoff in the same release is
recorded by the parent; it does not authorize broad ownership or role changes.

Actual installed source/schema/ACL adoption is complete. This record still needs
its feature-specific production evidence for restricted-role resolution,
inventory synchronization and installation-removal behavior, including intended
negative privilege checks and observed error rates. Historical dead letters
remain retained; no redrive or general data repair is claimed. The manual
production release is not relabeled as qualification of every protected
activation topology.

## Prerequisites and order

Complete the implementation and source-bound least-privilege PostgreSQL tests, review all migrations and canonical ACL convergence, reconcile the exact installed version and applicable unfinished deployment tasks, and follow `../operations/07-environments-and-release-management.md`. The migration must precede code that calls new functions; protect the existing repository and installation ownership/identity guards. The worker inventory writer, API resolution lock and API repository selection are distinct paths and all require verification. Confirm backup, rollback and database ownership before any target change.

## Verification and rollback

Run positive and negative tests under the actual restricted roles and a disposable fixture, including tenant isolation and concurrent lock behavior. After an authorized rollout, verify exact image and migration, role privileges, naturally occurring inventory sync and review resolution, and new error rates. Historical dead-letter records are evidence, not disposable cleanup; determine idempotent reconciliation before redrive. A green health endpoint alone is not completion. Do not revoke existing protections or grant blanket write access as a workaround. Rollback requires an explicitly assessed code/schema/ACL order that preserves old callers and guards; record actual changes and evidence after any attempt.

## Qualification in progress

The resolution lock uses a `SECURITY DEFINER` function with the existing NOLOGIN schema-owner identity, a fixed `pg_catalog` search path, workspace and repository scope, and the original exclusive `FOR UPDATE` lock. Its canonical runtime ACL and activation allowlist permit API and worker: both use the resolution-history adapter, including the production publication worker. Web and PUBLIC retain no execution permission. The initial API-only fixture missed this worker caller; the corrected fixture applies the generated ACL and exercises both actual LOGIN roles.

The corrected resolution fixture passed on disposable native PostgreSQL 17.12: API/worker scoped lookup, cross-workspace mismatch, denied direct updates, web/PUBLIC denial, and exclusive contention while the worker holds the lock. The same regression now runs in the required dedicated PG17 CI job with its existing pinned image. Local execution adapted only the Docker transport to native PostgreSQL; this does not replace exact-head CI or production verification.

Production readback showed the installation, repository and inventory sequence are all owned by `reviewrouter`; the installation anchor must remain immutable to the worker. The existing [worker insert-fence rollout](2026-11-02-worker-repository-insert-scope.md) requires the guarded post-ACL grant. No production changes or deployments have occurred.

The exact migration checksums are admitted into the closed schema-handoff tail. Historical migration-boundary fixtures retain their checkout173 baseline while a separate current-tail test covers migrations 169 and 170.

## Installation authority candidate

Migration 000170 adds scoped inventory and removal operations. The inventory operation accepts only an already issued positive sequence value, advances the matching workspace/installation watermark monotonically, and participates in the existing global transaction fence. Removal unselects only repositories of an installation already marked removed, under that same fence. Runtime callers still cannot directly update the installation anchor or API repository selection. Both helpers remain in the caller's transaction so failure rolls back inventory or removal together.

On the production owner topology, the existing owner-controlled post-ACL worker grant step qualifies both exact function bodies and transfers them to the current table/sequence owner. This avoids new column ACL grants that would change the phase-stable activation catalog. It refuses an unexpected table owner or function body and preserves the existing worker denial on failure. The migration and canonical runtime ACL must run before this post-ACL step; application processes must not switch to the new code before it succeeds. A separate deployment test must prove this complete order on the target-equivalent topology.

A disposable PostgreSQL 17 fixture passed scoped invocation, wrong-workspace and unissued/stale generation rejection, direct-write denial, API/worker EXECUTE separation, installation-removal transaction rollback, and unaffected other installation. The actual owner-controlled worker script fixture passed owner handoff, unchanged column ACLs, repeat application and tamper rejection. The application-level webhook removal suite (7 tests) and inventory suite (3 tests) passed on disposable PostgreSQL; the latter used a privately generated client matching the current schema. Exact release qualification and production verification are still outstanding; no production mutation has been attempted.

The production manual ACL step is executed by `reviewrouter_pg` (superuser). A disposable PostgreSQL fixture also reproduced a schema-owner bulk-revoke failure against the pre-existing `reviewrouter`-owned worker guard (SQLSTATE 42501). The candidate replaces blanket revokes with scoped revokes and leaves the three qualified owner-controlled routines to the post-ACL step. The focused fixture passed first and repeated restricted-owner execution, ACL drift removal and fail-closed tamper/unexpected-grantee checks. This does not qualify the complete protected activation topology on the legacy production database; no protected activation was attempted in production.

Review also found that a rejected helper body could retain an earlier runtime EXECUTE grant: revoking direct table writes did not close the `SECURITY DEFINER` path. The owner-controlled script now commits helper EXECUTE denial before integrity checks, after its existing durable table/column denial and under the same session advisory fence. The full worker ACL fixture passed on disposable native PostgreSQL 17.12, including repeated handoff, unexpected-grantee refusal, and a tampered helper attempting to change an installation's tenant. After refusal the real worker receives SQLSTATE 42501 and the tenant is unchanged. Both corrections received independent technical approval; production remains pending.

## Closed ACL gate and existing sessions

Revoking database CONNECT does not stop existing sessions. The closed ACL gate now explicitly revokes EXECUTE on both installation write helpers from PUBLIC and every configured runtime role when the caller has the function owner's authority. It always checks effective EXECUTE afterward, including inherited permissions. Any retained capability rejects the closed-gate transaction instead of reporting a closed write boundary.

For a repeated release after the helpers have transferred to `reviewrouter`, the restricted schema owner cannot change their grants. Before that closure, drain the relevant writers and use the existing approved function-owner or administrator path to revoke effective runtime EXECUTE on `rr_installation_inventory_advance(text,text,bigint)` and `rr_removed_installation_unselect_repositories(text)`. Commit that owner-controlled denial and verify effective PUBLIC and configured runtime EXECUTE are absent before entering restricted closure. The gate must reject a surviving grant until its actual owner reconciles it; do not add role memberships or change ownership to make that check pass. A rejected closure can roll back its other revokes, so keep writers drained, reconcile actual privileges, and retry only after the owner denial is verified. Keep this denial through the closed phase, then complete canonical activation and the verified owner-controlled post-ACL step before resuming application callers.

The regression consumes the generated gate SQL and retains real API/worker LOGIN connections across closure. It checks denied helper calls and unchanged data, rejection under a restricted non-owner with stale grants, successful closure after owner denial, and the intended grants after reopening. Exact-head PostgreSQL CI must qualify this new regression; earlier fixture results do not cover it. Staging and production remain pending.

## Production prerequisite reconciliation — 2026-11-29

Read-only inspection found all four application containers on image source `909b747082812d8854e74ad9c9aeb5bc569cb591` and no unfinished Prisma migration. Migrations `000165`, `000167`, and `000168` are pending before this task's `000169` and `000170`. The three extra historical ledger entries `000116_hosted_v4_fenced_dispatch`, `000117_hosted_v4_one_shot_dispatch`, and `000118_exclusive_test_publication` are known retained history (see `2026-10-28-review-history.md`), not a new drift diagnosis.

The [webhook effect-fence rollout](2026-11-27-webhook-effect-fence.md) applies to the same release: qualify the exact source and required checks, drain old webhook writers, expand schema and verify index readiness, and grant fence SELECT to all relevant legacy and rollback writers before resuming them. The plain `deploy/hetzner/release.sh migrate` command does not itself establish those additional prerequisites. No production change or release attempt has been made.

The same target includes [identity and SCM authority separation](2026-11-28-identity-scm-separation.md), whose merged commit `9362999df2b89cd8863144b5fbf4a5ae7244fa6b` is absent from the installed image's ancestry. Its authorized linked-identity verification remains required before marking that task deployed. Observation recovery PR #1003 and the legacy webhook acknowledgement PR #1026 are ancestors of the installed image source; that is code-presence evidence, not a substitute for their outstanding live behavior checks.

A disposable stock PostgreSQL 17.10 cluster also replayed all 175 migrations successfully without pre-created SaaS roles. Migration 000110 creates the inert owner required by migration 000135; the earlier source-only missing-role suspicion was incorrect. This is migration replay evidence, not a complete standalone application installation.
