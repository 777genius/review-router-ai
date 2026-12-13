# GitLab account connections and provider-neutral onboarding

Status: implementation candidate, 2026-12-13. Owner requests a GitLab-account
sign-in and repository selection experience without pasting tokens. This is
separate from the narrowly scoped live GitLab qualification in #1107/#1109.

## Verified source baseline

Stack base: 6212350d75238af1d46c57aa2dc0104b7801041e (#1109). The previous
installer/inventory stack is not merged or production-qualified. Preserve it.

- [ADR-027](../decisions/027-provider-neutral-scm-gitlab.md) owns SCM seams.
- [Existing identity and SCM plan](./2026-11-26-unified-identity-and-scm-connections.md)
  separates product consent from sign-in and explicitly deferred new GitLab
  OAuth work. This increment resumes that scope, not a replacement Identity.
- [Auth boundary](../architecture/30-auth-provider-boundary.md) and the
  existing GitHub R4 consent store own local principal, callback fencing,
  credential encryption and generation rules. Do not treat GitHub's
  provider-specific grant table as GitLab's store or alias GitLab IDs into it.
- GitLab currently has a provider adapter, group/path discovery, install plans,
  inventory, MR publication and CI ID-token exchange. The web wizard requires
  separate setup and review tokens and an explicit project/group URL. The normal
  connect CTA is disabled. Native sign-in requests read_user, not repository
  authority. The live qualification plan records separate production/runner
  prerequisites.
- GitLab.com account discovery: Projects API supports membership, search and
  pagination. OAuth API uses Bearer credentials; read_api is for reads, api is
  broad read/write authority. OAuth access normally expires after two hours.
- GitLab.com Free does not provide ordinary project/group access tokens.
  The project access token creation API documents a PAT requirement; do not
  assume OAuth can create a bot credential. Current documented CI job-token
  MR permissions cover reads, not discussion creation.
- GitLab 19.6 documents fine-grained OAuth as disabled by default and not
  production-ready; group-owned applications are restricted to their owning
  group. Track it as a future capability, not the default SaaS onboarding path.

## Product contract

Login uses Shared Identity or the existing native self-hosted adapter; the
stable local User and workspace roles are independent of the latest login
provider. From account connections, select GitLab, authorize with the trusted
GitLab instance and select repositories from the account catalogue. No manual
PAT, review token, or group path is required in the normal supported flow.
Cancel keeps the original session and connections. Reconnect, disconnect,
permission loss, pending setup and provider errors have explicit states.
Repository selection is not authorization to connect arbitrary projects.

## Ownership and scope

| Owner | Responsibility |
| --- | --- |
| Identity / existing auth | Human sign-in, local session and stable principal |
| Auth feature | Product OAuth intent, provider account binding, encrypted user grant, revision/refresh/revocation lifecycle |
| SCM adapter | Provider-native API, typed discovery and setup, capability/permission mapping |
| Source connections | Workspace selection, installation orchestration, inventory and status |
| Review runtime / publishing | Independent job authority, MR and revision validation, publication |
| Web host | Composition and UI only |

Provider-neutral catalogue identifiers include provider + trusted source origin +
immutable repository ID; full name is display/routing metadata. Do not replace
existing persisted IDs or rename every GitHub-specific module. Add shared
contracts only for proven common semantics, keep provider-specific flows in
their existing owners, and do not build another generic token vault, registry,
or plugin system. Follow feature slices and the current AGENTS quality gates.

## Delivery sequence and estimates

| Phase | Work | Changed LOC (incl. focused tests) | Complexity | Confidence |
| --- | --- | ---: | ---: | ---: |
| A | Read-only OAuth transport and account membership catalogue, bounded pages, stable IDs, safe errors | 300–650 | 4/10 | 8/10 |
| B | Actual product consent begin/callback, durable instance-qualified grant and revision fences, refresh/revoke, account connection UX | 1,300–2,500 | 8/10 | 6/10 |
| C | Selection by stable ID, cross-namespace grouping, current provider permissions, inventory reconciliation, setup consent | 700–1,400 | 6/10 | 7/10 |
| D | Credential-free normal review setup and publication on GitLab.com Free; scoped bot profile where qualified | 900–2,000 | 8/10 | 5/10 |
| E | Sync, lifecycle/status and real browser/CI/MR E2E, documentation and rollout | 900–1,800 | 7/10 | 6/10 |

Estimates are provisional, not measured code or acceptance. Target reliability
9/10 only after the actual authority and E2E tests; currently unqualified.

### A — first source increment

Implement account member-project discovery independently of an entered group
path, with read-only OAuth bearer credentials admitted by the server. List one
bounded page at a time; never follow arbitrary pagination URLs. Map immutable
IDs, origin, namespace, default branch and visibility, exclude archived
projects. Discovery is read-only and must never record inventory or install.
Add provider-transport tests and do not enable a public CTA yet.

Current A candidate: the shared catalogue contract, member-project read adapter
and read-only GitLab OAuth transport are implemented in this draft. The latter
uses the existing OpenID client and shared request deadline helper, checks
the effective grant through token-info and verifies the provider account.
Neither transport is a browser-facing consent workflow or credential store.
Full source/type/runtime checks and a real GitLab.com OAuth proof remain pending.

### B — consent and custody

Use a server-controlled GitLab.com registration (self-managed registration
later). Authorization code with PKCE, one-use intent bound to original user,
session generation, provider origin, client, purpose and grant revision.
Claim state before exchange; reject stale callbacks and account collisions;
never merge by email. Verify native identity by provider response. Keep
credentials encrypted server-side using existing encryption and lifecycle
patterns, never in browser session, localStorage, URLs or logs. Read-only
discovery consent can be separate from explicitly approved setup authority.
GitLab rotating refresh requires one durable claim and revision fencing across
replicas; an uncertain response leads to reconnect, not blind retries. Native
and central logout invalidate pending intents; revoke/disconnect cannot be
undone by late exchange or refresh. No new schema until exact authority,
migration ordering, grant/revocation and compatible rollback are reviewed.

### C — selection and setup

Resolve selected native IDs against current account permission; group by actual
namespace and preserve unrelated existing installations. Reuse the #1107 safe
CI setup and #1109 inventory authority. Do not implicitly deselect projects in
other namespaces, expand a selected set to a group-wide grant, or use a
server-global GitLab token as fallback. Show per-repository permissions and
setup MR pending status. Model GitHub App installation and GitLab OAuth consent
as different provider capabilities rather than forcing one provider's API
shape into the other.

### D — remove the second token

Separate product setup credential from review publication authority. Never
write an account OAuth access/refresh token into project or group CI variables.
Qualify project-scoped bot credentials where supported; do not make Premium
a requirement for the normal GitLab.com Free UX. Investigate server-mediated
publication through the existing provider-neutral publisher: exact selected
installation, verified GitLab CI ID token, job/MR/head binding, current grant
and provider permission, bounded publication request, idempotency and
revocation. The existing ADR defaults to CI-local findings; sending finding
bodies to the product service would require an explicit privacy/architecture
decision and visible consent, not a silent fallback. Qualify whether a provider
capability supports CI-local tokenless write before choosing a final publication
transport. Do not claim that CI_JOB_TOKEN can post discussions, and do not
silently expand login consent. Existing manually configured isolated review
credentials remain an advanced compatibility path until the replacement passes
real provider E2E.

### E — qualification

Real browser: GitLab login -> separate consent -> list private and public
member repos in personal/group/subgroup namespaces -> select -> install ->
same-project MR -> CI job -> one real review -> rerun without duplicate ->
revoke/reconnect. Test GitHub login with GitLab consent and vice versa,
pagination/search, empty/archived projects, permissions removed mid-operation,
namespace collision, cross-instance IDs, stale selection, invalid/replayed
callback, concurrent refresh, disconnect, retry after partial setup, and
no leaked credentials. Run current PostgreSQL ACL and migration rehearsal,
GitHub regression, lint/type/architecture and required CI. Record actual
provider environment and immutable revisions. Do not report skipped or queued
checks as successful. Enable the normal CTA only after full qualification.
Use the existing deployment registry for an independently authorized rollout.

## Non-goals

No framework or ORM migration, second central identity, broad GitHub rewrite,
new plugin runtime, unsupported self-managed hosts, fork-MR support, automatic
credential creation through undocumented API, or deployment with pending
required gates.

## References

- https://docs.gitlab.com/integration/oauth_provider/
- https://docs.gitlab.com/api/rest/authentication/
- https://docs.gitlab.com/api/projects/
- https://docs.gitlab.com/api/project_access_tokens/
- https://docs.gitlab.com/user/project/settings/project_access_tokens/
- https://docs.gitlab.com/ci/jobs/fine_grained_permissions/
- https://docs.gitlab.com/ci/jobs/ci_job_token/
