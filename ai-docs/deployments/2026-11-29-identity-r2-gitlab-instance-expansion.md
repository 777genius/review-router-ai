# R2 GitLab identity instance: additive expansion candidate

- Task ID: `2026-11-29-identity-r2-gitlab-instance-expansion`.
- Goal: a fresh native GitLab login retains its trusted provider instance through identity persistence and the Web session; an unproved legacy or conflicting instance cannot inherit an existing local owner.
- Affected services/targets: the auth feature package, Web native OAuth/session and dashboard resolution, the application database, and their isolated TEST fixtures.
- Implementation PR/issue: coordinated through [Identity PR #1039](https://github.com/777genius/review-router-ai/pull/1039); this namespace implementation is published in the PR; no environment release is selected.
- Implementation reference: authored against `2365b0d69b8e58afc6213ba306fe0eb76121397d`, tree `bd88ed2d4c0accdf8ca6ded2da427ce2b8954cb3`. That baseline is source provenance, not evidence that the new candidate is merged or installed.
- Dependencies: the [Identity and SCM plan](../plans/2026-11-26-unified-identity-and-scm-connections.md), [R2 persistence](2026-11-28-identity-r2-persistence.md), compatible native identity writers/readers, the exact 182-entry joined migration catalog, and the ordinary release and quality gates linked below.
- Last updated: `2026-11-30`.

Status: authored source and focused test candidate. Native formatting, Prisma generation and validation, strict checks, unit tests, PostgreSQL tests, full migration rehearsal, and browser qualification are pending. This record does not authorize a production migration or authentication cutover.

## Environment status

| Environment / target | Status    | Actual deployed version / image  | Last verified (UTC) | Evidence / next step / blocker                                                                                                            |
| -------------------- | --------- | -------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Repository candidate | `pending` | Source only; no selected release | Not verified        | Review the combined namespace, catalog and caller changes, then run their exact native qualification.                                     |
| staging              | `pending` | Not verified                     | Not verified        | Inspect the actual schema and writer fleet; prepare the compatible rollout and legacy attribution disposition before selecting a release. |
| production           | `pending` | Not verified                     | Not verified        | No database execution, provider change or authentication cutover is authorized or recorded.                                               |

`pending` records an unverified completion, not an observation that a deployment is absent. Use the [status contract](README.md#status-contract); each environment needs its own actual versions, operator, timestamps and evidence.

## Applicability and prerequisites

The earlier joined source `817fde7670198668a29ba0bec5065dbeed6ad8cc`, tree `3be468991f3ba9f82bfca12327472b2cce7897e2`, contained 5,248 files and 181 migrations. Its merge parents preserve the prior Identity/OCR branch and incoming main. The current combined candidate additionally retains `000172_central_identity_lifecycle_inbox` and has 182 migrations; select its exact reviewed commit from PR #1039 before qualification or release. The original `2365b0d` baseline and every subsequent R0/R2/R3/R4/R5 receipt retain their recorded source scope. A receipt for an earlier tree does not qualify this combined candidate. The accepted namespace migration sequence remains the one in [the Identity and SCM plan](../plans/2026-11-26-unified-identity-and-scm-connections.md), including history-backed attribution before a later contract migration.

An environment release must select a reviewed implementation that includes both this expansion and its compatible callers. Record the installed migration ledger, database version, every applicable writer/reader version, and the server-owned OAuth configuration without secret values. A prior source-only review or a passing test on the baseline does not satisfy these prerequisites. Resolve the expected effect on existing unscoped GitLab users explicitly before changing authentication behavior.

## Purpose and exact database boundary

GitLab numeric user IDs are meaningful within a GitLab instance. The existing `UserExternalIdentity` key records the provider and native ID, without recording the instance. Assigning every historical GitLab row to today's configured server would turn an unproved historical association into an authenticated owner.

`000171_gitlab_identity_instance_expand` adds only nullable `UserExternalIdentity.providerInstance TEXT`. It has no default, data update, backfill, index replacement, or constraint removal. Its complete SQL is 302 UTF-8 bytes: Git blob `e844d1a5151f3014f54bd872acf593cfc5f230f5`, SHA-256 `b18623904838eb49e6ddc3772f62d5c2acf966179b0419eae0a126e2a9220e32`. These are source hashes; the migration has not been executed as part of this preparation.

Both current uniqueness constraints remain: `(provider, externalUserId)` and `(userId, provider)`. Consequently, this expansion cannot represent the same GitLab native ID from two different instances at once. It refuses the second association instead of adopting an existing owner. It is not completion of the plan's multi-instance contract or legacy identity migration.

The joined 182-entry catalog preserves this exact expansion alongside both main runtime-authority migrations and the central Identity session, consent, and lifecycle migrations. The namespace expansion remains the 181st sorted entry; `000172_central_identity_lifecycle_inbox` follows it. The catalog owners validate the complete joined inventory before extracting frozen historical profiles. The frozen historical catalogs, SQL digests, and historical profile boundaries remain intact.

## Trusted input and actual caller propagation

The OAuth adapter captures `GITLAB_OAUTH_BASE_URL` from server configuration when it builds the provider. The provider endpoints and all GitLab profile callbacks use that same captured value. The existing `https://gitlab.com` default applies only to an explicitly configured fresh OAuth provider; it is never used to attribute a stored identity or an older JWT.

The auth-domain normalizer preserves a configured relative-URL prefix, canonicalizes the URL, and removes trailing slashes. It permits HTTPS and the existing localhost HTTP test boundary. It rejects credentials, query parameters, fragments, and unsupported protocols. Profile fields such as `providerInstance`, `sourceInstance`, or `web_url` cannot supply the namespace. The existing SCM connection normalizer remains separate and unchanged.

The required instance travels through the GitLab profile parser, `ExternalIdentity`, persistence, and the authenticated principal. A successful native GitLab callback records `sourceInstance` in the signed JWT; the public session copies that value. Rolling JWTs and caller-supplied session updates cannot invent or replace it. An older GitLab session without it fails the native dashboard identity check; the reader does not borrow the current environment value or fall back to GitHub metadata.

Dashboard and repository callers retain the existing source identity resolution path. Its request cache includes the exact instance along with provider and native ID. The database lookup applies that same instance as an additional predicate to the existing unique key, with no unscoped retry. The small lookup wrapper is moved out of the existing dashboard mutations module, and its exact ESLint line ceiling is reduced rather than raised.

## Ownership and legacy quarantine

The Prisma adapter snapshots the complete identity before awaiting the existing external-owner advisory lock. The current global lock and unique key continue to serialize same-ID claims, including claims from different GitLab instances. Under the lock it rereads the stored owner and instance before writing profile metadata. It also checks the final persisted instance and owner before returning a principal.

- A stored matching instance may refresh metadata under the same owner.
- A stored different instance produces `gitlab_identity_instance_conflict` before a user or identity update.
- A stored `NULL` instance produces `gitlab_identity_instance_quarantined` before any adoption or metadata update.
- Missing or invalid fresh server configuration produces the corresponding required/invalid input error.

Quarantine here is a typed refusal, not a new database state, automatic repair operation, or retention policy. A new login proves the current provider identity; it does not prove where an older unscoped row originated. Attributing that row still requires the plan's reviewed deployment/configuration history or separately accepted owner proof. A repository URL, email address, login name, or the current default instance alone is insufficient.

The candidate does not transfer a `User`, workspace, membership, repository, central binding, or SCM grant. GitHub immutable native-ID canonicalization and its existing owner checks remain unchanged. The new instance is a native provider namespace; it does not become central authentication authority.

## TEST boundary and required evidence

Focused test source covers trusted server configuration against forged profile/browser input, unchanged captured configuration during a callback, old JWT refusal, instance-aware dashboard lookup with no fallback, and identity snapshotting across the existing owner lock. PostgreSQL cases cover both committed first-owner orders and concurrent claims from different instances, with one owner and no losing-side adoption.

The PostgreSQL fixture first creates real pre-expansion GitHub and GitLab rows, applies the actual 302-byte migration, and compares complete row facts before and after. Only the new nullable field may appear. A separate case verifies that a legacy GitLab row is refused without changing users, identities, workspaces, or memberships. These are authored assertions, not completed results.

The shared minimal current-client SQL fixture includes the nullable field because Prisma creation calls can return all current scalar columns even for GitHub. That fixture still does not qualify historical migration execution. The separate migration test retains a genuinely pre-expansion table for the preservation assertion.

The existing browser and accounts-reference fixtures receive explicit synthetic instance values in both their seed identities and signed sessions. Their existing assertions, external-network limits, cleanup ownership, and product flows are preserved. These fixture adjustments do not constitute a real GitLab provider or production credential proof.

Before publication or activation, the combined source requires the owning native formatter, current Prisma validation/generation, full strict/lint/architecture gates, changed auth/Web unit suites, the real PostgreSQL cases without skips, and the exact 182-migration owner checks. R3/R4 and affected tooling fixtures must qualify the combined new source; earlier passing results on `2365` do not qualify this schema and authentication change. Dependency versions and the root lock are unchanged by this namespace candidate.

## Production and later cutover boundaries

The additive column is structurally compatible with older binaries, but older writers still lack the namespace checks. Schema expansion alone does not qualify a mixed-writer deployment or make a new instance safe to activate. All relevant writers and readers must be inventoried and qualified before any production authentication change. Existing unscoped GitLab users may be refused by the new path until reviewed attribution is available; this is an explicit cutover constraint rather than a silent migration.

No production database, OAuth application, client secret, session policy, central authority, or provider setting is changed by this source preparation. There is no new feature flag or alternate authority mode. Production migration execution, provenance-backed attribution, and any eventual removal of the old global uniqueness constraints remain separate reviewed steps with their own evidence. Unknown legacy associations remain unclaimed.

## Ordered rollout

1. Select the exact reviewed and qualified combined release under the [existing release process](../operations/07-environments-and-release-management.md). Record the environment, installed versions, migration status, backup/restore evidence required by that process, and the disposition of old GitLab rows and sessions. Stop if compatible writer coverage or legacy attribution is unresolved; this record does not invent a mixed-writer authority policy.
2. Before starting a client that selects `providerInstance`, apply the selected release's migrations through the existing `pnpm db:migrate:deploy` path, with the environment's ordinary operator authorization. Verify that `000171` is recorded, the nullable column exists, both old uniqueness constraints remain, and pre-existing rows have not been attributed by a default or update. Do not execute the standalone SQL as a second migration path.
3. Roll out the reviewed auth/Web readers and writers through the same release procedure. Verify the actual fleet versions and that provider endpoints and callback identity use the same trusted configured instance. A schema-only deployment does not qualify older writers for an instance change.
4. Verify the scoped identity behavior with the environment's authorized test identities: stable owner on a matching attributed instance; refusal for a legacy `NULL` or different instance; no fallback from an old unscoped JWT; unchanged native GitHub ownership and SCM association. Record the observed result without tokens, secrets or private provider responses.
5. Mark an environment complete only after its applicable source, schema, fleet and behavior checks pass. Any later history-backed attribution, new provider instance activation, or final uniqueness-contract cutover is a separately selected change. No such activation occurs automatically after this expansion.

## Verification and completion

Source qualification must preserve the exact 302-byte SQL, the old constraints, complete tracked-source custody, and all meaningful existing assertions. The new auth PostgreSQL file adds five cases to its existing twelve. The owning R3 route therefore needs its separately reviewed 33-case auth report: 13 central-session PostgreSQL cases, 17 native-owner PostgreSQL cases and three workspace unit cases. Its eight closure unit and 15 browser cases retain their own gates. The namespace candidate does not edit the owning workflow's expectation; its owner integrates that change before qualification.

Completion in an actual environment additionally requires the selected commit/image and migrations to match the checked release, compatible writer coverage, and recorded acceptance of the typed legacy-refusal behavior. A nullable column, passing unit tests, or a green PR alone is insufficient. Keep staging and production evidence separate. No completed checks for the new namespace source are recorded here yet.

## Retry, partial completion, and rollback

Before resuming an interrupted release, inspect the actual migration ledger, column and constraints, deployed reader/writer versions, and any newly attributed identities. Use the owning release procedure to resolve a failed migration or partial fleet update; do not blindly repeat the standalone `ALTER TABLE`, infer an instance for legacy rows, or overwrite a stored namespace.

The additive column can remain after an application rollback. Preserve it, the old uniqueness constraints, and any valid instance values; dropping the column or clearing values is not this record's rollback. A compatible application rollback must still enforce the namespace/legacy-refusal boundary for GitLab. If the proposed older build lacks that boundary, stop and follow the ordinary incident/release procedure instead of silently restoring unscoped identity adoption. Record every residual schema or fleet difference and its next action.

## Related links

- [Tracking PR #1039](https://github.com/777genius/review-router-ai/pull/1039).
- [Accepted Identity and SCM plan](../plans/2026-11-26-unified-identity-and-scm-connections.md).
- [R2 persistence](2026-11-28-identity-r2-persistence.md), [R3 isolated host proof](2026-11-29-identity-r3-live-proof.md), and [R4 connection qualification](2026-11-29-identity-r4-github-consent.md). Their earlier receipts retain their original source scope.
- [Release process](../operations/07-environments-and-release-management.md).
- [Quality gates](../operations/03-quality-gates.md).
- Migration source: `packages/platform/db/prisma/migrations/000171_gitlab_identity_instance_expand/migration.sql`, exact source hashes above. The implementation is included in PR #1039 at joined source commit `817fde7670198668a29ba0bec5065dbeed6ad8cc`; this is not a deployment receipt.

## Execution log

| Time (UTC)                          | Environment          | Operator                | Actual version / image                                  | Step and observed result                                                                                                                                                                        | Evidence                                                                                                                                                                           | Next action                                                                           |
| ----------------------------------- | -------------------- | ----------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 2026-11-30; source integration      | Repository candidate | Source integration      | Review Router `817fde7670`; 5,248 files; 181 migrations | Joined current main with the Identity expansion, preserved all 178 main and three Identity migrations, and reconciled 13 overlapping files. No migration or environment operation was executed. | [PR #1039](https://github.com/777genius/review-router-ai/pull/1039), [merge commit](https://github.com/777genius/review-router-ai/commit/817fde7670198668a29ba0bec5065dbeed6ad8cc) | Historical source record; subsequent candidates retain their own qualification gates. |
| 2026-11-29; source preparation only | Repository candidate | Source author/reviewers | Base `2365b0d6`; new source unpublished                 | Authored the nullable expansion, trusted-instance propagation and focused test source. No native validation or migration execution was performed.                                               | Exact SQL hashes and local source review packet; no runtime result                                                                                                                 | Complete source review and qualify the combined candidate.                            |
| Not executed                        | staging              | Unassigned              | Not verified                                            | No environment operation or completion recorded.                                                                                                                                                | None                                                                                                                                                                               | Inspect actual state and select an authorized compatible release.                     |
| Not executed                        | production           | Unassigned              | Not verified                                            | No database or authentication operation authorized or recorded.                                                                                                                                 | None                                                                                                                                                                               | Follow the ordinary release decision and record environment-specific evidence.        |
