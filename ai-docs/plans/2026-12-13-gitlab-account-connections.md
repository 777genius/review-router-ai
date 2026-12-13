# GitLab account connections and provider-neutral onboarding

Status: revised implementation plan, 2026-12-13. Owner requires login with a
GitLab account, repository selection and normal review without manually
copying credentials. Deliver in the existing draft #1110, stacked on #1109
(which depends on #1107). Do not amend the earlier installer qualification
into this larger feature. The previous candidate 4979f54 passed its main CI;
that is not proof of a browser consent or review workflow.

## 1. Exit contract and scope

The supported first release is GitLab.com, ordinary same-project merge
requests, and explicitly selected personal/group/subgroup projects. A user
already signed in through either Shared Identity broker (GitHub or GitLab)
or native auth can connect their GitLab account. They authorize on GitLab,
browse their own accessible projects, select projects and a workspace, install,
see setup status, and obtain a real review on an MR without pasting either a
setup or review token. Reconnect and disconnect work. GitHub behavior remains
unchanged. Do not call a successful discovery flow an installed or reviewed
repository. Treat this as one product goal with independently qualified slices.

### In / out

| In #1110 | Out of #1110 |
| --- | --- |
| One trusted GitLab.com registration, explicit consent, private member-project catalogue | Multiple GitLab instances, dynamic issuers, automatic identity linking |
| One active connection per local user and registration; bounded expiry/rotation, re-consent and revoke | New Identity service, generic vault, provider framework or plugin registry |
| Explicit selected projects, workspace admin checks, actual provider permissions | Org-wide implicit install, automatic onboarding of new projects |
| Reuse existing safe installer/inventory and per-project outcome | Rewrite GitHub installation, Prisma or the review runtime |
| First same-project MR review and repeat without duplicates | Forks, GitLab-specific new review features, enterprise SSO/SCIM |
| On-demand refresh and accurate permission/installation status | New always-on sync worker, webhooks, event bus, polling fleet |
| Existing browser and DB harnesses, one disposable real GitLab.com project/group | Unrelated E2E projects, paid-model calls not needed for proof, flags to bypass readiness |

Advanced manual setup remains supported until the token-free path is actually
qualified. No automatic background sync or webhook work is needed to satisfy
this first release. Listing again is the refresh mechanism for the catalogue.
A selected catalogue row grants no workspace or repository authority by itself.

## 2. Concrete owners and constraints

| Existing owner | Responsibility | What it must not do |
| --- | --- | --- |
| Identity / auth session | Human authentication and local User/session | Supply product OAuth or runtime permissions based on last sign-in method |
| Auth feature | OAuth intent, verified native account, encrypted grant and lifecycle | Record inventory or install repositories |
| GitLab integration | GitLab API calls, typed catalogue, CI plan and provider outcomes | Resolve workspace membership or store human credentials |
| Source connections | Workspace admission, selected project IDs, setup orchestration and inventory | Exchange OAuth codes or issue review-job authority |
| Review runtime/publishing | Verified job and MR identity, per-project publication and deduplication | Receive the human OAuth token in CI |
| Web host | Existing feature composition and UI | Introduce a second repository/auth domain |

Read [ADR-027](../decisions/027-provider-neutral-scm-gitlab.md),
[Identity/SCM plan](./2026-11-26-unified-identity-and-scm-connections.md),
[auth boundary](../architecture/30-auth-provider-boundary.md),
and [release management](../operations/07-environments-and-release-management.md).
Use the root AGENTS rules, feature-map ownership, current Foundation gates and
existing node-or-bun policy. No new feature package or general-purpose port
hierarchy. Extract only a shared primitive when both concrete consumers use it.
Provider-specific OAuth, installation and publishing adapters stay separate;
common catalogue IDs are provider + trusted origin + native repository ID,
not names, emails, GitHub IDs, or mutable paths. Do not change existing
persisted legacy keys wholesale. Native login and SCM consent are different
operations; never create/adopt a User from SCM consent.

## 3. Resolve provider capability before widening scope

GitLab OAuth read_api supports discovery; api is broad read/write authority
and cannot be treated as an installation-limited GitHub App token.
OAuth access/refresh credentials rotate together; an uncertain refresh must
not be retried blindly. Use one connection record per user/registration, with
a typed current scope; first implement read_api, upgrade only through explicit
new consent when setup is requested. Never keep a second read-only and write
grant for the same registration or request api at human sign-in.

GitLab.com Free lacks normal project/group access tokens, and GitLab's project
access token creation API documents a personal token prerequisite. Do not
automate unsupported token creation, ask for a paid subscription, or store a
human OAuth credential in CI variables. CI_JOB_TOKEN access to MR information
does not establish authority to create MR discussions. Fine-grained OAuth is
not the production baseline.

**Publication gate:** the leading candidate for Free is a narrowly scoped
server-mediated publication using the existing publisher and explicitly
authorized account grant; CI receives only its own short-lived job authority.
The product must not relay a broad human token, raw diff, repository contents
or model output. ADR-027 currently keeps finding bodies CI-local by default.
Sending even bounded finding text for publication is a change in that
contract: require a reviewed opt-in privacy decision and explicit per-project
user consent before enabling it. Persist only safe publication receipts.
First prove the supported GitLab authorization path, verify exact job/project/
MR/head and current installation/permission, and show deterministic retries
without duplicate comments. If this candidate is not accepted or technically
qualified, keep the existing isolated manual-credential path; do not enable
the normal token-free CTA or claim the overall goal complete. Discovery and
setup work can proceed independently. A scoped bot is an optional later
profile, not a second required implementation.

## 4. Delivery slices (one draft, no speculative infrastructure)

| Slice | Acceptance outcome | Changed LOC incl. tests | Complexity | Confidence |
| --- | --- | ---: | ---: | ---: |
| A | Actual OAuth transport and member-project catalogue | 350–750 | 4/10 | 8/10 |
| B | Browser consent + durable encrypted read grant, reconnect/disconnect | 1,000–1,900 | 8/10 | 6/10 |
| C | Explicit setup consent, selected projects and existing inventory | 650–1,200 | 7/10 | 7/10 |
| D | Qualify and implement one token-free publication transport | 750–1,650 | 8/10 | 5/10 |
| E | Product browser/real GitLab CI E2E and release evidence | 550–1,100 | 7/10 | 6/10 |

Ranges are planning estimates, not commitments. Reliability target 9/10 after
qualification; current source alone is unqualified. Do not add abstraction or
another worker simply to meet a line count. Preserve the current GitHub
consent's verified invariants and lock ordering.

### A — transport and catalogue

Reuse the existing OpenID client, deadline helper and GitLab adapter.
Validate response shape and bounded page/search, use stable repository
identity, do not follow arbitrary pagination links or send the grant to a
different origin. Archived projects are excluded; an empty repository is
visible but is not installable. Real provider fixture verifies consent,
effective scope/account and catalogue. A successful read-only result is not
proof of setup access. Existing source is present in #1110.

### B — consent and custody (one connection lifecycle)

Reuse the signed-in generation, live central authority, consent session
denial and token encryption already owned by auth. First extract only
actually shared session primitives; do not replace GitHub consent. Persist
a bounded one-use intent with owner/session/registration/purpose and
expected revision. Claim before external exchange. Complete under the same
owner/session fence, including live proof, expiry and current revision.
Store the verified GitLab account ID with the trusted origin; reject native
owner conflicts, never merge by email. A persistent connection owns encrypted
access/refresh credentials and retained revocation revision. Rotate once
under a durable claim; after response loss or provider refusal require
reconnect rather than resubmit an invalidated token. Disconnect denies new
uses and late writes. A callback failure or cancellation cannot modify the
existing grant or login; logout fences pending intents. No browser tokens,
logs or URLs containing bearer credentials. Add only the storage necessary
for these invariants; exact additive migration and existing ACL/rehearsal
catalogues must qualify before the browser route is exposed.

User outcome: one Connect GitLab action, consent return, account status,
list/search/page, reconnect or disconnect. Extend the existing account
connections screen and request-owned route adapters; no new wizard framework.

### C — select and install

Use explicit setup consent with api only when necessary; explain its
provider-wide scope and the product's selected-project limit. The server
resolves selected native IDs afresh under the current actor and provider
grant. Reuse #1107 CI lint/safe setup and #1109 inventory routine, treating
selected projects as explicit changes, not an implicit full namespace
replacement. Do not mutate group-wide credentials or deselect unrelated
projects. Verify provider permissions before each external mutation; never
fall back to a server-global access token. Return accurate configured, setup
MR pending, permission error and reconnect outcomes. Retry only a verified
missing/failed step; preserve user CI and already-completed work.
Do not add a second installation state machine or blanket database grant.

### D — publish

Qualify the concrete publication gate in section 3 first. Keep existing
CI-local analysis and isolated manual credential flow unchanged. Use the
existing publisher and action admission contracts, not a second review
runtime. Reuse existing idempotency and bounded metadata receipts. Only
allow a validated configured repository and same-project MR at the current
revision; revoke/permission loss must stop new dispatch. A missing publication
capability is a typed unavailable status, not success. No secret in the
browser, generated CI configuration, or logs.

### E — verify and roll out

Extend existing provider/Identity browser fixtures and PostgreSQL harness.
The release gate is real GitLab.com in a disposable subgroup: OAuth with a
real user -> private/public membership catalogue -> select projects ->
install -> same-project MR -> CI -> real review -> repeat -> disconnect and
reconnect. Browser/DB fixtures and CI tests are additional evidence, not a
substitute for that journey. Reuse the existing disposable group where safe.
For production use the deployment registry, existing release authority and
compatible rollback. No deployment requested by this plan alone.

## 5. Critical acceptance matrix

| Case | Minimum required evidence |
| --- | --- |
| Login independence | GitHub login + GitLab connection; GitLab login + existing GitHub connection |
| OAuth intent | Wrong state/actor/session/scope/client, expiry, replay, cancel; no grant change |
| Credential lifecycle | Two replicas, one refresh winner; revoke/logout during in-flight work, stale result denied |
| Catalogue | Private and public projects, personal/group/subgroup, search/pagination, archived/empty project |
| Ownership | Stable IDs, renamed repo, wrong workspace, duplicate/cross-namespace selection, changed membership |
| Setup | Existing CI preserved, lint/permissions refusal, partial failure/retry, no unselected or group-wide mutation |
| Publication | Current job/MR/head binding, duplicate suppression, stale head/revoke, no broad credential in CI |
| UX | No pasted PAT/review token in supported path, explicit consent, accurate pending/error/ready states |
| Release | Required CI, lint/type/architecture, PostgreSQL restricted-role/migration/rollback checks, real GitLab E2E |

Review passes: (1) scope and ownership; (2) OAuth and permission lifecycle;
(3) repository selection, installer and partial failures; (4) UI and
GitHub regression; (5) executable evidence and rollout. Fix material findings,
do not introduce unrelated refactors or resolve open findings without
verifying the fix. Record exact HEAD and distinguish static review, fixture
PASS, real service PASS and skipped/queued checks.

## 6. Implementation and qualification checkpoint

A and the server-side part of B are present in the draft: GitLab.com read_api
OAuth, personal catalogue, migration 000176, one-use consent, existing session
fence, encrypted credential lifecycle, and account HTTP routes. The separate
product OAuth registration is not a sign-in client. No public token-free setup
button has been enabled. Disconnect currently denies local use and clears
stored credentials; upstream grant revocation and its interaction with a later
reconnect require qualification before declaring full disconnect complete.

Added real PostgreSQL/loopback OAuth integration scenarios (including replay,
decline, logout, refresh ownership/failure and later native-owner conflict),
catalogue transport checks, and HTTP boundary tests. They are source evidence
until executed on the exact candidate. Previous green CI on 4979f54 does not
qualify these changes. Required migration/release checks and actual browser
qualification remain mandatory. C, D and E are not complete: do not use the
read-only grant for setup or send finding bodies through a new publication
transport without the section 3 privacy gate. Existing manual setup remains
unchanged; #1107/#1109 are dependencies, not already accepted releases.

## 7. References

- https://docs.gitlab.com/integration/oauth_provider/
- https://docs.gitlab.com/api/oauth2/
- https://docs.gitlab.com/api/rest/authentication/
- https://docs.gitlab.com/api/projects/
- https://docs.gitlab.com/api/project_access_tokens/
- https://docs.gitlab.com/user/project/settings/project_access_tokens/
- https://docs.gitlab.com/ci/jobs/fine_grained_permissions/
- https://docs.gitlab.com/ci/jobs/ci_job_token/
