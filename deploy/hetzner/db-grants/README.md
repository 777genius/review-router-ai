# Hetzner database grants outside the canonical ACL

The GitLab webhook ingress uses `api-gitlab-webhook-scope.sql` after the
canonical ACL. It verifies migration 000184's exact routine body and trusted
owner, revokes prior EXECUTE before qualification, and grants only the API role
access to the non-secret locked scope. `worker-gitlab-automation-custody.sql`
qualifies the worker-only routines for scoped encrypted OAuth leases and refresh;
the full managed review path still requires target and E2E qualification.

## Worker repository sync

`worker-repository-sync.sql` gives `reviewrouter_worker` column-level INSERT and UPDATE
on `RepositoryConnection`, limited to the columns the sync writes, and USAGE on the
inventory sequence. There is no table-level write privilege, and the worker cannot
update `id`, `githubRepositoryId` or `gitlabInstallationId`.

The identity column has one guarded UPDATE permission: the worker may complete
a first-time `scmRepositoryIdentityId` binding only when the identity already
declares the same connection and workspace. The existing migration 000133 guard
rejects retargeting, clearing and parent moves. The grant first verifies its exact
qualified body, trusted owner, search path and enabled complete trigger; it fails
before granting if these prerequisites drift. It does not replace a function,
alter activation trust roots or permit INSERT into the identity column.

Why it is a separate step: the release migration runner re-applies a canonical
runtime ACL after the schema migrations, and that ACL (and the verification that
follows it) makes `RepositoryConnection` read-only for api, web and worker. The
worker code still upserts repositories (`installation.sync_requested`). Without
the grant, every sync fails with `permission denied for table RepositoryConnection`
and ends in the dead letter queue. This happened in production from 2026-10-22 to
2026-10-31: no repository created after 2026-10-19 showed up in the dashboard.

The canonical ACL itself is unchanged on purpose. Its verification SQL is part of the
installed activation routines, whose body hash is a pinned trust root, so a change
there is a security decision of its own (see the tracking issue linked from the
rollout record).

Run it as the database owner after the ACL step of each release:

```bash
sudo -u reviewrouter_pg psql -h /var/lib/review-router-postgres/socket -p 5434 \
  -d review_router_dimy -X -f deploy/hetzner/db-grants/worker-repository-sync.sql
```

The initial missing-function installation requires that approved session's
existing superuser authority: `reviewrouter` deliberately has no CREATE on
`public`. Only the missing-function branch uses transaction-local `ROLE NONE`,
checks the actual session is a superuser, creates the fixed routine, transfers
ownership to `reviewrouter`, and restores `SET LOCAL ROLE reviewrouter` before
all existing integrity checks, trigger installation and grants. It never grants
schema CREATE or changes schema ownership/ACL. An existing function is only
verified: an altered body, owner or trigger is refused, never replaced/repaired.
Do not substitute an application-role LOGIN or add schema permissions to make
initial installation succeed. A refused installation retains the committed denial.

Then confirm with `node scripts/check-runtime-db-privileges.mjs` under the worker
role. Its seven checks include the specific identity UPDATE column, which an
any-column UPDATE probe cannot establish. It fails if a privilege is missing or
if recent events died with a permission error.

The post-ACL grant now installs a separate owner-controlled, SECURITY DEFINER,
BEFORE INSERT row guard. For the actual worker LOGIN, every inserted GitHub row
must bind to an existing GitHub installation **in the same workspace**, use
the matching GitHub repository ID and canonical source, and have no GitLab
installation or pre-bound SCM identity. The installation is row-locked during
validation to prevent a tenant-transfer race. The same post-ACL step revokes
all worker writes to `GitHubInstallation` (including independent column
privileges), so this LOGIN cannot forge, move, or delete the parent tenant
anchor. API-owned webhook writers are unaffected.
Missing, disabled, altered, or untrusted trigger/function metadata fails closed
before regranting INSERT.
The grant first commits a full table- **and column-level** worker INSERT/UPDATE
revoke, holding the activation advisory lock across the revoke and verification
transactions, so a previously granted worker cannot keep writes after a refused
re-verification. A failed post-ACL guard requires explicit operator repair.
Other roles retain their existing canonical ACL and sanctioned writer paths.
A disposable PG17 contract checks legitimate and adversarial INSERTs
using the real worker LOGIN, plus existing first-bind UPDATE and advisory locks.
Its application owner is explicitly deprived of schema CREATE under a separate
schema owner; installation and every refusal must preserve the exact schema ACL.
The contract also checks a confined owner cannot initialize the missing guard,
and a conflicting existing function owner cannot be silently repaired.

This fixes the immediate cross-workspace INSERT hole but **does not** reconcile
the canonical ACL: that ACL still revokes worker write privileges on each
release. The existing release script must still apply this guarded grant
_after_ the canonical ACL, then qualify with the worker privilege checker.
The broader trust-root/canonical-ACL decision is still tracked in issue #761.
Do not treat merge or a passing disposable PG17 test as a production rollout.

## Web GitLab inventory routine

Migration `000175_gitlab_inventory_apply` creates
`public.rr_gitlab_inventory_apply(...)`; `web-gitlab-inventory.sql` only
verifies it and gives `reviewrouter_web` EXECUTE on it and nothing else. The
GitLab install wizard runs in the web process and records the selected projects
in `RepositoryConnection`; the canonical runtime ACL makes that table read-only
for web, so on production the wizard failed with `permission denied for table
RepositoryConnection`. Web gets no table or column write privilege for this.

The routine is `SECURITY DEFINER` with `search_path = pg_catalog, pg_temp` (every
application object is schema-qualified) and applies one GitLab inventory
snapshot for one GitLab installation of one workspace, in the caller's
transaction:

- validates the whole input first and fails with SQLSTATE `22023` on anything
  outside the contract (unknown keys, ids that are not GitLab project ids,
  duplicates, the GitHub source URL, projects outside the selection);
- requires the GitLab installation to belong to the same workspace and source,
  else `42501`;
- deselects this installation's GitLab rows that are not in the selection;
- upserts each provisioned project by `(provider, externalRepositoryId,
sourceBaseUrl)`: a row of another workspace fails with `RRGL1`
  (`gitlab_repository_already_owned`), a row of another installation with
  `RRGL2`, and a different project with the same `fullName` in the workspace
  with `RRGL3`;
- writes only owner, name, fullName, defaultBranch, visibility, archived,
  selected, setupStatus, lastSyncedAt and updatedAt on update, never deletes and
  never touches GitHub rows, `githubRepositoryId`, `installationId`,
  `gitlabInstallationId` of an existing row, `scmRepositoryIdentityId`,
  `workspaceId`, inventory generation or lifecycle columns.

The migration grants no runtime role anything. It follows the owner handoff of
`000171_repository_webhook_mutation_authority`: on the release topology (the
table is owned by `reviewrouter_release_schema_owner` or `reviewrouter`) the
routine goes to the NOLOGIN schema owner, otherwise the migrating owner must hold
the table privileges the routine uses. PUBLIC loses EXECUTE. In single-role
Compose deployments, the superuser that owns the tables calls the routine with
its existing rights (SECURITY INVOKER).

The grant file has the same shape as the worker grant: it holds the activation
advisory lock, first commits the EXECUTE revoke, then checks prerequisites (no
other runtime role is a member of `reviewrouter_web`), verifies the exact routine
(security definer, language, return type, search path, the sha256 of its body
and an owner of `reviewrouter_release_schema_owner` or `reviewrouter`), checks
that `reviewrouter` owns `RepositoryConnection` and `GitLabInstallation` with the
privileges the routine uses and that no runtime LOGIN can reach the owner roles,
and only then grants EXECUTE to web. A routine still owned by the schema owner
is handed to `reviewrouter`, which needs the approved superuser session, as the
worker guard does; later runs only verify. A missing routine fails with `run
migrations first`; a changed body or a foreign owner is refused, never replaced,
and leaves web without EXECUTE until an operator repairs it. A new routine body
is a new migration plus a reviewed update of the pinned hash in this file.

On the first Hetzner release the canonical ACL leaves the routine closed pending
the owner transfer. On subsequent releases it verifies the function signature,
body, owner and web-only EXECUTE. The post-ACL step independently verifies and
reconciles the grant from the release archive. On the managed topology where
the schema owner already owns both tables, canonical activation grants EXECUTE
directly. The closed gate requires effective runtime access to be revoked by
an authorized owner.

`web-gitlab-inventory.test.sh` replays the migrations and production ACL on a
disposable PG17 server. It checks real web, API and worker logins, cross-workspace
and cross-installation conflicts, unchanged GitHub rows, repeated releases, and
denial after integrity or membership drift. A separate database exercises the
restricted activation path before and after the legacy handoff, and with
schema-owner tables.
