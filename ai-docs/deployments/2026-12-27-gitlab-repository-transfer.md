# GitLab repository transfer

Task `2026-12-27-gitlab-repository-transfer` covers R05 in the [SCM plan](../plans/2026-12-26-scm-onboarding-and-managed-reviews.md). It keeps the original workspace's review history when an operator transfers a paused GitLab project. A project on another origin with the same numeric ID keeps its own identity. Web, API, worker and PostgreSQL must ship together. The expansion candidate is `53dedd7ae`. Last updated 2026-12-27.

## Environment status

| Target     | Status   | Installed version and verification    | Next step                                       |
| ---------- | -------- | ------------------------------------- | ----------------------------------------------- |
| Staging    | expanded | Migration 000207, candidate 53dedd7ae | Keep cutover off until the operator path passes |
| Production | pending  | Unverified                            | Require staging evidence and approved rollout   |

## Ordered rollout

1. Follow the [release process](../operations/07-environments-and-release-management.md). Verify backup, locks and the exact migration catalog through 000206. Apply 000207 before starting new readers. The two partial indexes are managed in SQL. Keep both original unfiltered indexes during expansion. Allow for table locks and two index builds. Never use Prisma db push to reconcile these indexes.
2. Verify all Web, API, worker, operator and replay processes run the new readers. Drain old processes. Check effective privileges including SECURITY DEFINER functions, pooled identities and inherited roles. Runtime roles must have no owner, superuser or BYPASSRLS access. Rehearse inventory sync and job/history access under actual grants. Stop if any runtime can see retired connections.
3. Only for an approved transfer rollout, run the following once from the checkout root in psql as the table owner. This changes access for every provider. Check GitHub inventory and GitLab sync immediately. Require a single current lookup per origin and project. Record the exact versions, operator, UTC time and verification receipts.

   ```sql
   \set ON_ERROR_STOP on
   BEGIN;
   SET LOCAL reviewrouter.transfer_cutover = 'retired-readers-drained';
   \i scripts/gitlab-repository-transfer/enable.sql
   COMMIT;
   ```

4. Obtain approval from both workspaces. Verify the destination's active project installation against the canonical origin, numeric project ID and path with the provider. Pause the hosted lane, drain in-flight jobs, reconcile uncertain publication outcomes and decommission old provisioning using supported lifecycle operations. If provisioning remains, leave the project paused. Never delete history to bypass a guard.
5. From the trusted operator context as the table owner call `transferPausedGitLabRepository(db, input)` in the review-run-control operator module. Supply both workspace IDs, source connection and identity, target installation, exact origin, project ID and full name, and freshly inspected binding and authority versions. No web endpoint or automatic activation is provided. Verify new connection ID, advanced versions, unselected destination and paused authority. Verify historical review rows still belong to the source workspace. Recheck credentials, evidence and policies independently before selecting and resuming via normal setup.

## Recovery and qualification

Before cutover keep the expanded schema on rollback. A failed cutover transaction rolls back as a unit. Inspect RLS, policy, indexes and actual binding before any retry. After cutover keep compatible readers and SQL guards. Resolve ambiguous outcomes by reading current identity and versions. A reverse transfer requires fresh approval, pause and drain and another new connection. Never rewrite historical scope or restore old unique indexes over history.

Local PG17 qualification uses `apps/worker/src/gitlab-repository-identity-synchronization.postgres.test.ts` and `scripts/gitlab-repository-transfer/roles.postgres.sql`. The latter creates synthetic roles inside a rolled-back transaction on a disposable migrated database named `rr_transfer_test`. It does not verify deployed grants.

## Qualification with deployed role grants

The exact candidate built on Hetzner and passed the 21-case Review V2
PostgreSQL harness after both additive migrations. The temporary stage
has migration 000207 and the new readers. Its unfiltered indexes remain
in place and row-level security for retirement is disabled.

A separate PostgreSQL 17.10 rehearsal applied all 216 migrations, the
canonical ACL policy and the GitLab grants. Cutover committed on that
disposable database, while a rollback rehearsal left it disabled.
The operator command then failed with SQLSTATE 42501 on the provisioning
table lock. The role `reviewrouter` has the relevant column-level
permissions but cannot acquire the table lock. The transaction preserved
the original binding and retired zero connections. Do not activate this
cutover on a deployed database before the provisioning fence is fixed
and validated with the same grants.

Migration 000208 replaces the table lock with a transaction lock for the
exact GitLab origin and project. Provisioning takes the same lock before
inserting its first journal entry. No new grants are required. On an isolated
PostgreSQL 17.10 database with the canonical migration chain and configured
API, web and worker grants, both lock orders failed closed. The same numeric
ID on another origin was unaffected. The operator transfer then succeeded.
The old binding could not write, existing history remained readable and
GitHub lookup returned the same project. The stage cutover remains disabled.
