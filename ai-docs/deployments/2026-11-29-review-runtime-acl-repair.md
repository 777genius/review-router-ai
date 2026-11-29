# Review runtime database permission repair

- Task: repair restricted-role failures in review thread resolution, installation inventory sync, and authorized repository selection without weakening tenant or identity fences.
- Scope: API, worker and PostgreSQL privileges/functions; investigation evidence in PR #1037. Implementation and exact commit are in progress.

| Environment | Status | Actual version | Evidence |
| --- | --- | --- | --- |
| staging | pending | Not deployed | None yet |
| production | pending | Not deployed | No repair attempted |

## Prerequisites and order

Complete the implementation and source-bound least-privilege PostgreSQL tests, review all migrations and canonical ACL convergence, reconcile the exact installed version and applicable unfinished deployment tasks, and follow `../operations/07-environments-and-release-management.md`. The migration must precede code that calls new functions; protect the existing repository and installation ownership/identity guards. The worker inventory writer, API resolution lock and API repository selection are distinct paths and all require verification. Confirm backup, rollback and database ownership before any target change.

## Verification and rollback

Run positive and negative tests under the actual restricted roles and a disposable fixture, including tenant isolation and concurrent lock behavior. After an authorized rollout, verify exact image and migration, role privileges, naturally occurring inventory sync and review resolution, and new error rates. Historical dead-letter records are evidence, not disposable cleanup; determine idempotent reconciliation before redrive. A green health endpoint alone is not completion. Do not revoke existing protections or grant blanket write access as a workaround. Rollback requires an explicitly assessed code/schema/ACL order that preserves old callers and guards; record actual changes and evidence after any attempt.

## Qualification in progress

The API resolution-lock candidate uses an API-only `SECURITY DEFINER` function with the existing NOLOGIN schema-owner identity, a fixed `pg_catalog` search path, workspace and repository scope, and the original exclusive `FOR UPDATE` lock. The draft also updates the canonical runtime ACL projection and its allowlist. An isolated PostgreSQL 17 fixture on the worker host passed API LOGIN, scoped row lookup, cross-workspace mismatch, denied direct API updates, non-API function denial and concurrent exclusive-lock checks. This narrow fixture does not establish the full application integration, production rollout readiness, CI, or worker inventory/selection repair.

Production readback showed `reviewrouter_release_schema_owner` has SELECT and UPDATE(id) on `RepositoryConnection`, but no SELECT or UPDATE(id) on `GitHubInstallation`. The existing [worker insert-fence rollout](2026-11-02-worker-repository-insert-scope.md) deliberately leaves the installation anchor immutable to the worker and requires the guarded post-ACL grant. Do not apply the candidate repository-lock owner or a direct worker UPDATE grant to installation without a reviewed, narrowly authorized inventory-watermark path and complete transaction, tenant and concurrency proof. The separate API installation-removal repository-selection update is also not yet repaired. No production changes or deployments have occurred.

The candidate now admits the exact new migration checksum into the closed schema-handoff tail and the private PG17 rehearsal's additive application migration set. A direct Node check accepted the complete 174-migration catalog and rejected a modified checksum. Historical migration-boundary fixtures were updated to retain their checkout173 baseline while a separate current-tail test covers migration 169; these test suites still require execution. No CI success or release readiness is asserted.
