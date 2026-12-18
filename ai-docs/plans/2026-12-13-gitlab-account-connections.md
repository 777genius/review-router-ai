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

| In #1110                                                                                              | Out of #1110                                                                             |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| One trusted GitLab.com registration, explicit consent, private member-project catalogue               | Multiple GitLab instances, dynamic issuers, automatic identity linking                   |
| One active connection per local user and registration; bounded expiry/rotation, re-consent and revoke | New Identity service, generic vault, provider framework or plugin registry               |
| Explicit selected projects, workspace admin checks, actual provider permissions                       | Org-wide implicit install, automatic onboarding of new projects                          |
| Reuse existing safe installer/inventory and per-project outcome                                       | Rewrite GitHub installation, Prisma or the review runtime                                |
| First same-project MR review and repeat without duplicates                                            | Forks, GitLab-specific new review features, enterprise SSO/SCIM                          |
| Repository discovery, synchronization and accurate permission/installation status                     | A separate synchronization service or unnecessary infrastructure                         |
| Automatic MR review initiation using existing infrastructure                                          | A separate review-publishing service                                                     |
| Existing browser and DB harnesses, one disposable real GitLab.com project/group                       | Unrelated E2E projects, paid-model calls not needed for proof, flags to bypass readiness |

Advanced manual setup remains supported until the token-free path is actually
qualified. The current catalogue can be refreshed on demand, but that alone
does not prove that selected repository inventory stays synchronized or that
MRs initiate reviews automatically. Implement and qualify those behaviors
using existing infrastructure. A catalogue row grants no workspace or
repository authority by itself.

## 2. Concrete owners and constraints

| Existing owner            | Responsibility                                                               | What it must not do                                                      |
| ------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Identity / auth session   | Human authentication and local User/session                                  | Supply product OAuth or runtime permissions based on last sign-in method |
| Auth feature              | OAuth intent, verified native account, encrypted grant and lifecycle         | Record inventory or install repositories                                 |
| GitLab integration        | GitLab API calls, typed catalogue, CI plan and provider outcomes             | Resolve workspace membership or store human credentials                  |
| Source connections        | Workspace admission, selected project IDs, setup orchestration and inventory | Exchange OAuth codes or issue review-job authority                       |
| Review runtime/publishing | Verified job and MR identity, per-project publication and deduplication      | Receive the human OAuth token in CI                                      |
| Web host                  | Existing feature composition and UI                                          | Introduce a second repository/auth domain                                |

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

**Publication gate — prefer the existing CI-local publisher.** GitLab 18.11
made project service accounts generally available on Free. Unlike ordinary
project access tokens, these are separate non-human identities limited to
their owning project. GitLab.com documents Maintainer/Owner admission and
a 100-account limit per top-level Free group. This materially changes the
candidate order: first qualify whether the existing product OAuth `api`
consent can create a project service account, enroll its minimum required
project membership and issue a finite credential through the documented
service-account API. The API examples use a personal token, so successful
OAuth authorization for these operations, personal-namespace eligibility and
the actual MR write role must be observed, not assumed.

| Candidate                                                   | Decision                                                                                                             |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Project-owned service account + existing CI-local publisher | First qualification candidate; avoids a new finding relay or long-lived human write grant                            |
| Ordinary project/group access token                         | Existing advanced/manual path; not a Free baseline                                                                   |
| CI_JOB_TOKEN alone                                          | Not proven to support discussion writes; no speculative fallback                                                     |
| Server-mediated findings publication                        | Deferred unless the project account path is insufficient and the owner explicitly accepts the ADR-027 privacy change |

If qualified, implement only one automatic provisioning adapter in
gitlab-integration. Use one project-owned identity, the minimum role and
finite lifetime, existing project-scoped CI variable handling and a receipt
containing non-secret native account/token identifiers. Never place the human
OAuth grant in CI. Reuse the existing review publisher unchanged. Do not
introduce a central review credential vault, group-wide bot or publication
service. Do not automatically delete an account or rotate a token when an
earlier create/write response is uncertain: reconcile the exact managed
resource first; report repair-required when ownership cannot be established.
Rotation, uninstall and expiration behavior must be explicit; no deletion of
user-owned credentials or historical comments. Scope selection is not a grant
for any other project.

For personal projects and unavailable capabilities, preserve read-only
discovery, show the actual prerequisite or unavailable status, and keep the
advanced/manual path available. This does not waive the full goal: real
token-free installation/publication on every supported class is still a
release gate. Do not silently replace this with a paid plan, broad account
token or server relay. The existing ADR-027 contract keeps finding bodies
CI-local; no privacy relaxation is assumed. Record provider proof before
expanding setup authority or adding any credential provisioning logic.

### Read-only browser slice boundary

The read-only personal catalogue may be exercised using the existing account
repositories page when the separate product OAuth registration is explicitly
configured in a qualification environment. Keep the default configuration
empty. The UI must clearly distinguish account discovery from an installed
repository or an enabled review. A browse action is read-only, not a selection
or installation claim. No token fields in this slice; no workspace writes,
automatic group enrollment, new wizard framework or public setup CTA. Preserve
the existing manual path and GitHub controls. Use one bounded page, search and
explicit next/previous navigation, safe errors and no cached stale private
project list after a rejected request.

## 4. Delivery slices (one draft, no speculative infrastructure)

| Slice | Acceptance outcome                                                   | Changed LOC incl. tests | Complexity | Confidence |
| ----- | -------------------------------------------------------------------- | ----------------------: | ---------: | ---------: |
| A     | Actual OAuth transport and member-project catalogue                  |                 350–750 |       4/10 |       8/10 |
| B     | Browser consent + durable encrypted read grant, reconnect/disconnect |             1,000–1,900 |       8/10 |       6/10 |
| C     | Explicit setup consent, selected projects and existing inventory     |               650–1,200 |       7/10 |       7/10 |
| D     | Qualify and implement one token-free publication transport           |               750–1,650 |       8/10 |       5/10 |
| E     | Product browser/real GitLab CI E2E and release evidence              |               550–1,100 |       7/10 |       6/10 |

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

Qualify the project-owned service account candidate in section 3 first.
Keep existing CI-local analysis, publisher and isolated manual credential
flow unchanged. Do not introduce a second review runtime. Reuse existing idempotency and bounded metadata receipts. Only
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

| Case                 | Minimum required evidence                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------ |
| Login independence   | GitHub login + GitLab connection; GitLab login + existing GitHub connection                                  |
| OAuth intent         | Wrong state/actor/session/scope/client, expiry, replay, cancel; no grant change                              |
| Credential lifecycle | Two replicas, one refresh winner; revoke/logout during in-flight work, stale result denied                   |
| Catalogue            | Private and public projects, personal/group/subgroup, search/pagination, archived/empty project              |
| Ownership            | Stable IDs, renamed repo, wrong workspace, duplicate/cross-namespace selection, changed membership           |
| Setup                | Existing CI preserved, lint/permissions refusal, partial failure/retry, no unselected or group-wide mutation |
| Publication          | Current job/MR/head binding, duplicate suppression, stale head/revoke, no broad credential in CI             |
| UX                   | No pasted PAT/review token in supported path, explicit consent, accurate pending/error/ready states          |
| Release              | Required CI, lint/type/architecture, PostgreSQL restricted-role/migration/rollback checks, real GitLab E2E   |

Review passes: (1) scope and ownership; (2) OAuth and permission lifecycle;
(3) repository selection, installer and partial failures; (4) UI and
GitHub regression; (5) executable evidence and rollout. Fix material findings,
do not introduce unrelated refactors or resolve open findings without
verifying the fix. Record exact HEAD and distinguish static review, fixture
PASS, real service PASS and skipped/queued checks.

## 6. Implementation and qualification checkpoint

Draft source now contains the account catalogue and the selected-project setup
path, including separate `api` consent, project-owned publisher creation,
create-only project CI variables, a durable provisioning receipt and a
fail-closed inventory lookup. These changes are candidates for qualification,
not a claim that installation, review or lifecycle is production-ready.

Real GitLab.com tests in a disposable project have established the following:

- The candidate OAuth adapter completed real `api`-scope PKCE consent,
  project discovery, selected-project permission lookup and rotating refresh
  against GitLab.com. The test grant was revoked afterwards.
- A disposable local PostgreSQL 17.11 cluster passed 22 existing OAuth,
  publisher-journal and inventory integration tests. A separate SQL check
  verified migration-created web/API receipt and credential table privileges
  using the actual restricted roles. This is not the full private PG16-to-17
  rollout rehearsal, nor an installation executed under the web role.
- The project service-account API accepted OAuth authority, created the
  ReviewRouter account, added it as Developer and issued a finite API token.
  The account read a test MR. The test token and account were removed.
- In a separate disposable **personal-namespace** private project
  (`90269412`), OAuth `api` authority also created a project service account,
  enrolled it as Developer, issued a 30-day token, and used that token to read
  the project. The token was revoked, the account removed, and project
  deletion requested. This establishes those provider operations only; it
  does not establish a personal-project installer or review E2E.
- Rotation capability was separately checked in the disposable subgroup
  project: a project service-account token with `api` scope successfully
  self-rotated, and its replacement authenticated as the same account with
  the requested finite expiry. The replacement was revoked and the test
  account removed. A separate GitLab CI job
  [18930331713](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18930331713)
  created, listed, downloaded and deleted a **synthetic** project secure file
  using only its job token. The job was triggered by the test project's
  Maintainer; Developer-triggered permissions remain unverified.

These two observations do not yet implement safe rotation. GitLab revokes
the old token immediately and can revoke the token family if an old token is
reused for rotation. A lost response must therefore never be retried blindly.
Secure files are accessible to project Developers and have a project-wide
limit, so replacing the existing masked CI variable with a secure file would
change credential visibility and must not be done without addressing that
tradeoff. Any candidate also needs project-wide serialization across MRs,
durable unknown-outcome recovery, and a way to renew during idle periods
before expiry. The isolated tests above do not establish those properties.

An additional disposable GitLab CI prototype stored the test bot token as
AES-GCM ciphertext in a project secure file, with its random encryption key
in a masked project variable. Job
[18930588864](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18930588864)
decrypted and self-rotated the bot token and saved the replacement as a new
encrypted file. A separate job
[18930600773](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18930600773)
read it back and authenticated as the same account. Both jobs were triggered
by the test project's Maintainer. The new token was revoked, both files and
the key variable removed, the bot removed, and the test branch deleted.

The draft implementation now uses this encrypted-file format for initial
provisioning and publishing. It changes ADR-027's write-token storage and is
not yet a qualified production lifecycle: renewal and recovery remain open.
A follow-up used a disposable
project service account with the Developer role to trigger two jobs. Its job
token could list and download a synthetic secure file
([job 18930663802](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18930663802)),
but creation was refused with HTTP 403
([job 18930651028](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18930651028)).
The two test tokens, synthetic file, test account and branch were removed.
Consequently a Developer-triggered review cannot itself persist a rotated
credential with this configuration; do not silently raise the bot's role.

GitLab's secure-file name is not a mutex: five concurrent uploads of a
synthetic file with the same name in the disposable test project all returned
201 and distinct file IDs. All five files were then deleted. A rotation design
must therefore use a separately qualified project-wide serialization mechanism;
creating a marker with a fixed filename alone cannot grant exclusive ownership.
The installer checks the file list after upload and stops for repair on a
conflict, but that observation is not a lock against later writes.

In a separate disposable experiment, four jobs across two pipelines using the
same project `resource_group` ran without overlapping. The jobs in
[pipeline 3193212422](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/pipelines/3193212422)
completed before those in
[pipeline 3193212457](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/pipelines/3193212457)
started. This demonstrates serialization for those test jobs, not durable
recovery after a rotation job fails or authorization after disconnect. The
test branches were removed.

The prototype does not qualify scheduled renewal, multiple concurrent MRs,
disconnect, expired or lost keys, lost provider responses, encrypted-file
replacement, exact ownership/cleanup, secure-file limits or existing user
pipelines. A finished design must address those cases, justify any GitLab
schedule against the no-extra-infrastructure requirement, and must never
automatically retry an uncertain self-rotation.

An additional live test created two independent personal access tokens for
the same disposable project service account. Both `/personal_access_tokens/self`
requests succeeded after the second token was created; both tokens were then
revoked and the service account deleted. This suggests another candidate:
the existing server-side OAuth integration could create a replacement before
revoking the old credential, without giving the user's OAuth token to CI.
The draft has a durable per-project journal and can renew a near-expiry
credential during a validated reconnect. Background authority, recovery for
lost responses, and a trigger after an idle period remain unqualified. The
mere existence of two active tokens does not establish those properties.

On candidate `61bc43d`, disposable GitLab job
[18931585304](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18931585304)
ran the actual server rotation, account and encrypted-file adapters against
GitLab.com. It created and verified the replacement token for the same bot,
replaced the encrypted file, and confirmed the old token was revoked and the
new token active. The job used a test Maintainer service-account token as the
server credential and an in-memory journal; it did not qualify the real OAuth
lease, PostgreSQL journal, browser reconnect, model or deployed runtime. Both
test accounts and their active tokens, all five test variables, the encrypted
file and the test branch were removed and their absence verified. A live
model review, production admission and unattended renewal remain open.

Candidate `8bf5c877` was also exercised on a real disposable GitLab MR using
an image built from its actual Dockerfile. Job
[18932083129](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18932083129)
verified a GitLab-signed CI ID token and matching job token through the actual
exchange use case, read the encrypted publisher credential and published a
summary and inline discussion as the project bot. The GitLab MR page displayed
both. Retrying as job
[18932102960](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18932102960)
preserved the same two note IDs without duplicates. This used an in-memory
repository registry and local exchange handler, fixture model output, and a
test credential prepared outside the installer; it does not qualify deployed
services, real OAuth onboarding or a live model. The test notes, bot token,
encrypted file, key variable, MR branch, image tag and artifacts were removed;
the test MR was closed and account deletion was requested.

On candidate `8966e20`, disposable GitLab job
[18931682622](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18931682622)
also exercised recovery with a genuinely expired token. The actual gateway
confirmed its inactive, unrevoked identity through GitLab, then the actual
rotation adapters issued a new active token for the same bot and revoked the
old one. The fixture substituted a Maintainer test token, CI settings/lint
and an in-memory journal; it did not exercise the browser OAuth flow, the
deployed service or a model. The test variables and encrypted file were
removed, both active tokens revoked, and both test accounts removed from the
project. GitLab accepted account-deletion requests; account records were still
visible immediately afterward, with no project membership or active token.

On candidate `80c37df`, disposable job
[18931843474](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18931843474)
combined the actual rotation adapters with the Prisma journal and a real
PostgreSQL database while using a genuinely expired GitLab service-account
token. GitLab confirmed the same publisher's new token was active and the old
one invalid; PostgreSQL held the new token ID in the completed receipt with
no token bytes. The job used a test Maintainer token, fixture authorization,
and stubbed CI settings/lint, so it does not qualify the real OAuth session,
browser install, publication, deployed runtime or model. The disposable
database was removed. Test variables, ciphertext and branch were removed,
active tokens revoked, and test accounts blocked and removed from the project;
GitLab accepted their deletion requests.

In the same disposable project with its default root CI configuration, a
schedule pointed to a separate temporary branch containing only a schedule
fixture. Manually playing it produced a `schedule` pipeline with only the
fixture job ([18930699315](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18930699315));
the schedule and branch were removed afterwards. This demonstrates one
way to avoid running the default branch's jobs in that configuration, not a
full automatic renewal: a timed run, schedule-owner loss, other CI config
paths, protected branches, job-token authorization and recovery remain
unqualified. A schedule and maintenance branch would also be additional
per-project resources that need explicit product justification.

A combined disposable-project qualification exercised the split roles: a
manually played, Maintainer-owned schedule rotated a project service-account
token and wrote its replacement as AES-GCM ciphertext
([job 18930738737](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18930738737));
a different Developer-triggered job then decrypted it using the masked
project-variable key and authenticated as the same publisher
([job 18930747371](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18930747371)).
The schedule was disabled after the manual play; both accounts, their active
tokens, the two ciphertext files, key variable, schedule and test branches
were removed. The test did not use a real model or publish a review.

The GitLab Free test project reported the next automatic run at 23:00 UTC
when configured shortly after 22:39 UTC, including after changing the test
cron to every five minutes. To avoid retaining the test credentials until
then, the schedule was manually played, so a real time-triggered run and its
schedule-owner authorization remain unverified. These observations still do
not resolve crash recovery, concurrent MRs, disconnect, ownership and cleanup
or the architecture and deployment work described above.

- CI job [18929292832](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18929292832)
  confirmed that `/job` identifies the calling CI job and the same job token
  can read an MR in that project.
- MR pipeline [3192930672](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/pipelines/3192930672),
  job [18929325561](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18929325561),
  exchanged a real GitLab-signed ID token and matching job token through the
  ReviewRouter exchange handler. The handler ran locally behind a temporary
  tunnel with an in-memory test repository registry; it was not the deployed
  API and did not run the installer, model or publisher. The temporary MR was
  closed, the branch deleted, OAuth grant revoked, and tunnel stopped.

- On candidate `41437d1`, the actual selected-project installer provisioned a
  new private GitLab project using a test OAuth grant and a disposable local
  PostgreSQL database. It created the service account and three project
  variables, and the real inventory adapter recorded the selected project.
- With that installation and the Prisma repository registry, the bundled
  candidate CLI ran in GitLab MR CI and published both summary and inline
  discussions as the project service account. Jobs
  [18929436344](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/test-rr-project-bb5de16b83/-/jobs/18929436344)
  and [18929440473](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/test-rr-project-bb5de16b83/-/jobs/18929440473)
  succeeded; retry updated the same two notes. This test used a fixed model
  output, a test-specific control CI file, a local exchange API behind a
  temporary tunnel, and a synthetic local consent lease. It did not exercise
  the browser consent flow, the production image/API or a live model. The
  MR was closed, test bot token revoked, bot removed, both disposable projects
  scheduled for deletion, and local database and tunnel stopped.

- A separate disposable project qualified disconnect and reconnect with the
  actual GitLab OAuth callback and the Prisma-backed connection store. Local
  disconnect denied the project in the registry; renewed consent and provider
  reconciliation restored the same bot and token. GitLab jobs
  [18929621923](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/test-rr-project-3bbe561b2a/-/jobs/18929621923)
  and [18929628358](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/test-rr-project-3bbe561b2a/-/jobs/18929628358)
  published and then updated the same fixture-based notes. The test used a
  local PostgreSQL fixture and temporary exchange handler, not the production
  web route or deployed runtime. Both test grants were revoked; the bot was
  removed and both test projects scheduled for deletion.

Continuation source review tightened the final database boundary: the
inventory and managed receipt are committed in one transaction, after
rechecking the grant revision. A successful revalidation after merging a setup
MR also reconciles the inventory status without another provider mutation.
All product OAuth requests use bounded deadlines and reject redirects;
publisher revalidation refuses a role other than the expected Developer.
The action-session exchange rechecks repository admission after GitLab IO.
Regression sources cover the rollback and changed admission. These are not
new executable PASS receipts until exact-head checks finish.

The full user journey and rollout gate in section 4.E remain open. In
particular: test browser account selection and installation with restricted
database roles; run the deployed runtime with a real model and verify its
comment; qualify
permission loss, upstream OAuth revocation and the full browser disconnect/reconnect
journey; provide a
safe lifecycle for the current 30-day publisher credential; run required
exact-head CI and deployment checks. Existing production previously returned
404 for the GitLab exchange because the route was not configured there. Do
not treat the temporary test handler or successful isolated provider calls as
production E2E. Keep the PR draft until the open gates are satisfied.

The previous default control project `777genius/review-router` returned 404 to an
anonymous GitLab API lookup on 2026-12-13. A private project may also return
404, so this does not establish that it is absent; it does establish that a
public installation cannot rely on anonymous access without further provider
qualification. The runtime image's `v1` manifest is anonymously pullable,
but that does not establish that it contains this PR. Both the control-file
configuration and the image revision must be validated during rollout.

The published default runtime tag was checked in disposable GitLab job
[18931221946](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18931221946):
its bundled CLI contains neither the encrypted-credential variable nor the
secure-file reader. The current draft installer therefore cannot be rolled
out with that image; an image containing the qualified PR revision and its
release gates is required before enabling the integration.

As a build qualification, the actual `deploy/gitlab/Dockerfile` from candidate
`9213c285` was built for amd64 in disposable GitLab job
[18931941468](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18931941468).
The resulting image ran in GitLab CI, exposed the encrypted-file reader and
produced a findings artifact from fixed fixture output in
[18931980154](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18931980154).
This did not call a model or publish a review and is not the released `v1`
image. The temporary image tag, source artifacts and test branch were deleted.

On 2026-12-14 the real account catalogue gateway was exercised against a
disposable GitLab project with a project service-account token. It returned
the project while the account was a member in
[18932203404](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18932203404)
and an empty catalogue after membership removal in
[18932228409](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18932228409).
This qualifies fresh provider reads, not a human OAuth browser flow or
automatic reconciliation of selected inventory. The account catalogue now
loads on opening and offers an explicit refresh.

The runtime built from `7a9fe9ef` ran a real model review on disposable
GitLab MR !20 in
[18932588977](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18932588977).
The model identified an intentionally unsafe `eval`; the project service
account published both a summary and an inline discussion on the changed
line. The real GitLab ID token and matching job token were validated by the
actual exchange code, with an in-memory repository registry in a temporary
local handler. A preceding attempt returned an exchange error and the retry
succeeded; the first error was not diagnosed. The fixture is not the
deployed API or a production OAuth installation. The temporary API key was
limited to $1 and one day, used $0.06, and revoked; GitLab variables,
ciphertext, bot token, comments, test branches and image tags were removed.
The focused CLI tests and publishing typecheck passed in
[18932515297](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18932515297).

The account installer now defaults to the repository-hosted CI template, so
it does not depend on the inaccessible `777genius/review-router` GitLab
control project. The template is checked against the generated default in
tests. In a disposable GitLab.com project, a pinned candidate URL used as a
custom CI path created a real MR pipeline and review job; the job deliberately
failed at an unreachable localhost exchange endpoint, without running a
model. The actual installer and GitLab gateway then set that remote CI path
in a separate disposable project in
[18933086531](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18933086531).
In another project with existing CI and a local include, the installer
created a setup MR preserving the original pipeline and project settings in
[18933107648](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18933107648).
Both installer experiments used disposable Maintainer service-account tokens,
not the user's OAuth grant, and did not run a model. Tokens, accounts and
test branches were removed; disposable projects were scheduled for deletion.
The candidate passed 174 focused tests, web and GitLab integration typechecks,
and web architecture in
[18933071364](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18933071364).
The `main` template and updated runtime image must be released before this
default is usable in production; this is not a production E2E qualification.

Selected account projects now reconcile a GitLab rename on explicit setup
recheck. The receipt must belong to the same user, workspace, native project
ID and project-scoped installation; the provider and publisher are checked
before the inventory update. The existing installation ID and publisher are
preserved. Old and new inventory names are locked in deterministic order,
and the rename and current-grant receipt transition share one transaction.
The PostgreSQL tests exercise stale grant rollback and conflicting snapshots.
In [18933400788](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18933400788),
the real GitLab project was renamed and the real installer, encrypted
publisher reconciliation, inventory routine and PostgreSQL journal updated
the existing selected row and receipt. The job used a disposable Maintainer
service-account token and synthetic consent lease, not a human OAuth session,
and did not publish a model review. Temporary tokens, variables, ciphertext,
accounts and branches were removed; the test project was scheduled for
deletion. This is an on-demand reconciliation, not a background sync.

On explicit access recheck, a confirmed GitLab 403/404 or insufficient project
membership now suspends only the matching owner's managed publisher receipt;
the existing CI registry then denies new review sessions. A current-grant
lock and PostgreSQL row-version comparison prevent a delayed denial from
overwriting a newer setup or rotation. Transient provider errors do not
suspend reviews. Restored access can be revalidated and setup resumed. This
is an explicit check, not automatic detection of permission changes.
[18933550704](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18933550704)
passed 83 focused tests including PostgreSQL, HTTP and UI tests, plus web
typecheck and architecture checks. This does not establish a deployed E2E.

In disposable GitLab job
[18933613176](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18933613176),
removing a project's Maintainer service-account membership caused the real
provider check to suspend its matching PostgreSQL receipt; the real repository
registry then denied selection. Restoring membership and running the real
installer resumed the same publisher and made the registry select the project
again. This used disposable service-account tokens and a synthetic consent
lease, not a human OAuth session or the deployed API. Test credentials,
secure file, variables, accounts and branch were removed; deletion of the
disposable project was accepted.

The existing authenticated browser qualification failed on the predecessor
because its mocked manual GitLab installation omitted the required per-project
`results` array. The fixture now returns a realistic successful outcome; the
actual Next.js page, Chromium interactions and migrated PostgreSQL fixture
passed at candidate `e0d056890` in
[18933842476](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18933842476).
The GitLab HTTP calls in that browser scenario remain mocked; this is not the
account OAuth or real-provider review journey. The predecessor's formatting
findings were also corrected. Its previous PG17 prerequisite failure was an
external Microsoft apt repository 403; the actual-host failure was recorded
as a native baseline failure and still needs its own successful CI run.

The native baseline's browser fixture was still visiting the removed
`/connections` page. Its account-connection journey and the related actual
Identity browser scenarios now use `/account/repositories` and the current
page copy. The real Next.js source-connection browser matrix, with synthetic
login and provider-decline responses and real PostgreSQL, passed at predecessor
`7e68601e` in
[18934306802](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18934306802).
This establishes the native UI baseline only; the complete actual-host Identity
job and GitLab OAuth remain separate gates.

In disposable GitLab job
[18934582767](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-full-fixture-mxmpp4rr/-/jobs/18934582767),
the actual installer created the project configuration and setup merge request,
the setup was merged and reconciled into PostgreSQL, and the real GitLab CI
identity token was exchanged against the PostgreSQL repository registry. The
review CLI then published a summary and a line-specific comment on a real merge
request as the project publisher account. The job used a synthetic authorization
lease for a disposable Maintainer account, a pre-created publisher account and
token in place of the account-creation operations, and deterministic model
output. It did not exercise a human OAuth session, a live model, or the deployed
API. The disposable credentials and secure file were removed, their tokens
revoked, and project deletion was requested after verification.

The current GitLab review CLI invokes Codex using CI-provided `OPENAI_API_KEY`
or `CODEX_AUTH_JSON`; the GitLab session exchange checks project admission but
does not deliver the workspace's configured AI provider to the job. Therefore
the current token-free GitLab installation alone does not establish a working
model review for a user who has configured their provider only in ReviewRouter.
Integrating the existing provider authority safely, or explicitly qualifying
another accepted model credential path, remains part of the end-to-end gate.

### GitLab CI custody and model authority qualification

In disposable GitLab MR job
[18935147215](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18935147215),
an ordinary project-defined MR job received both an unprotected masked test
variable and an ID token for an audience it selected. No real credential was
used. The previous job
[18935120858](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18935120858)
showed that `ci_config_ref_uri` and `ci_config_sha` identify the project's
top-level MR pipeline file, not an immutable ReviewRouter job. GitLab also
documents that [local configuration can override included jobs](https://docs.gitlab.com/ci/yaml/includes/).
The synthetic variable and test branch were removed and the test MR closed.

A second disposable MR job
[18935174204](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18935174204)
directly received the synthetic masked key and downloaded a synthetic secure
file in the same unrelated job using its job token. This confirms that the
two pieces are simultaneously available outside the review job, without
using or exposing a real publisher credential. Both synthetic resources and
the test branch were removed and the MR closed.

The current managed installer makes the publisher decryption key an
unprotected project variable while the encrypted publisher file can be read
with a job token. Consequently a project-defined MR job with access to both
can recover the project bot token; masking does not confine it to the review
job. The model gateway must likewise not treat a project/audience-bound ID
token as proof that an immutable ReviewRouter runtime is executing. These are
release holds for the requested no-manual-token journey. Before activation,
establish and test a custody and model-run authority boundary that remains
valid against an altered MR pipeline, or explicitly resolve the architecture
trade-off with the owner. Do not bypass the existing review-run admission or
send the account OAuth credential to CI.

#### Candidate: protected-branch review job

On GitLab.com Free, a disposable project qualified a possible way to retain
CI-local publication without making the decryption key available to an
unprotected MR pipeline. Its default branch was protected, and its test key
was a protected, masked variable. Both the ordinary MR job and an additional
job introduced by the MR reported that the key was absent
([18935235192](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-trusted-pipeline-mxmrorf1/-/jobs/18935235192),
[18935235193](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-trusted-pipeline-mxmrorf1/-/jobs/18935235193)).
An API-triggered pipeline on protected `main` received the test key and a
typed MR input ([18935238586](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-trusted-pipeline-mxmrorf1/-/jobs/18935238586)).
A disposable project Developer service-account token was refused permission to
start that pipeline; the project Owner could start it. The test token was
revoked, the synthetic variable and account were removed, and deletion of the
disposable project was accepted.

The first Owner trigger using pipeline variables was refused by the project's
variable-override policy; GitLab pipeline inputs succeeded. A viable design
must therefore use typed, validated inputs, not rely on arbitrary variables.
GitLab evaluates pipeline inputs from the main configuration header, not
from an included template. The installer must preserve an existing header and
negotiate compatible ReviewRouter input names before adding them; simply
declaring inputs in the remote include does not provide pipeline-level inputs.
The existing API would authenticate an MR event, resolve its current project,
IID and head on GitLab, and start a narrowly identified review job on a
protected trusted configuration. The job must fetch the exact MR revision as
data, not execute MR-controlled configuration or code with the publisher key.
The existing publisher can remain in CI. This requires a protected default
branch, a suitable managed trigger with explicit revocation and unattended
OAuth lifecycle, replay and stale-head fences, and a protected-variable
installation/repair path. Projects lacking these prerequisites must not be
silently modified or reported ready. Review the model subprocess isolation,
all jobs that can access protected variables, pipeline-input authority and
the existing pipeline before adopting this design.

This is provider capability evidence, not an implementation or production
qualification. In particular, the existing MR-event token exchange rejects an
API-triggered default-branch pipeline, and the workspace AI gateway path is
still missing. Both must be redesigned and tested together before rollout.

The protected pipeline dispatch adapter now submits typed MR, head and request
inputs to GitLab and treats an uncertain provider outcome as non-replayable.
It is not yet wired to a durable dispatch claim or webhook and does not itself
authorize a branch or review. At `d4f10589c`, remote job
[18935313817](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18935313817)
passed 12 tests and typecheck, including an actual protected-branch pipeline
started with a disposable project service account. Its temporary credentials
were revoked and removed and project deletion was accepted.

In the disposable test project, an API-triggered protected-branch job
([18935612090](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18935612090))
confirmed that the signed identity carries `pipeline_source=api`,
`ref_protected=true`, the protected branch and the same commit SHA in both
`sha` and `ci_config_sha` for a local root configuration. The scoped synthetic
protected variable was available; the variable, branch protection and test
branch were removed after the job. This does not establish trust in an
arbitrary protected configuration or any included job.

A separate protected-branch job
([18935719925](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18935719925))
used its job token to verify the live job and MR through GitLab's API, fetched
the default branch and MR head without checking out MR files, and compared the
fetched head to the expected revision. The temporary MR was closed and both
branches and the temporary protection were removed. The runtime image now
contains a fetch helper for this purpose. At `c88f07e7d`, a second protected
job ([18935749250](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18935749250))
executed that helper against a real MR, confirmed the protected checkout stayed
in place, and rejected a stale SHA, unprotected ref and malformed IID. That MR
and its temporary branches and branch protection were cleaned up. Its use in a
managed pipeline remains to be wired and qualified.

The protected job renderer requires a digest-pinned ReviewRouter runtime image,
defines constrained pipeline inputs in the root header, and explicitly removes
inherited default scripts. GitLab's CI lint accepted the rendered configuration.
A disposable protected pipeline
([18936088912](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18936088912))
verified that a real review-request identity and MR revision reach the job as
typed inputs; GitLab rejected a quote-injection input before starting a run.
That experiment substituted a public Node image and a fixture script, so it is
not evidence that the ReviewRouter runtime image or complete review works. The
temporary branch and protection were removed. Installer merging, effective-job
attestation, and an actual immutable release image remain required.

The protected configuration merger preserves a project's existing root
pipeline inputs and jobs, rejects conflicting inputs, a legacy ReviewRouter
job/include, ambiguous YAML and GitLab's 20-input limit, and is idempotent.
GitLab CI lint accepted a merged fixture with an existing pipeline input and
job. This prepares the installer change but is not wired into provisioning;
effective-job attestation and safe credential migration remain required.

The candidate protected job now opts out of inherited YAML defaults and global
YAML variables, downloads no prior job artifacts, and uses a dedicated GitLab
environment for the future scoped credential. A real protected job
([18936221849](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18936221849))
confirmed that a synthetic global YAML variable was excluded while a protected
project variable scoped to the job's environment remained available. That
fixture used a Node image and script; it is not a live review. The variable,
temporary branch and protection were removed.

The protected-variable specification sets the encrypted publisher key as
masked, protected, and scoped to `reviewrouter-protected`; it rejects a
malformed key or a weaker scoped specification before provider I/O. On the
disposable GitLab project, two synthetic variables with the same key and
different scopes caused an unfiltered lookup to return 409, which existing
create-only preflight rejects. Both variables were removed. This new
specification is not yet wired to installation or migration of existing keys.

An attestation helper checks the exact root job and GitLab CI lint's merged
job against the digest-pinned template. It rejects another effective job or
template using the same environment, or an environment whose value is dynamic
or ambiguous. GitLab CI lint was also observed expanding an `extends` parent
environment into its child job. The helper does not establish branch
protection, image provenance, pipeline-variable restrictions, or the actual
credential scope. Those checks and the trust binding to the dispatch remain
required before it can authorize any production run.

GitLab CI lint on a disposable project confirmed that the same root YAML can
resolve to different effective jobs when a referenced project-include branch
changes. The attestation therefore rejects root `include` directives, including
local includes whose nested dependencies are not yet verified. This is a
conservative unsupported-project case, not a completed include solution. At
`ad9a095eb`, [GitLab job 18936632084](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18936632084)
passed 26 attestation and merge tests and the GitLab integration typecheck.
The disposable branches used for the experiment and tests were removed. This
does not resolve the separate branch-change race or credential custody.

Model-process isolation needs a filesystem boundary as well as a separate
UID. In disposable GitLab job
[18936853609](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18936853609),
a process with UID/GID 65534, cleared supplementary groups and no new
privileges could not read the root-owned process environments, but could read
the real job token from the runner-created Git remote configuration. The
checkout directory was mode 0777 and `.git/config` was mode 0666 in that job.
In [18936886498](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18936886498),
making the checkout private blocked that access, but the same unprivileged
process could still read a synthetic GitLab file variable from the sibling
runner temporary directory (mode 0777; file mode 0666). The synthetic variable
and both branches were removed. These observations are from GitLab's hosted
runner and do not establish the behavior of other runners. Dropping privileges
alone must not be treated as a model sandbox or sufficient to release a bot key.

As a candidate filesystem boundary, disposable GitLab job
[18936989117](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18936989117)
ran the actual pinned Codex 0.135.0 Linux executable as an unprivileged user in
a minimal chroot and observed one request to a synthetic local provider. The
provider intentionally returned an error; there was no live model review. The
statically linked executable required a synthetic `/proc/self/exe` link inside
the jail. Earlier qualification attempts failed first because the slim base
image lacked CA certificates and then because that executable link was absent;
the successful fixture installed the same CA package used by the runtime image.
The temporary branches were removed. This is capability evidence only: process
isolation, network and file-descriptor boundaries, child cleanup, image
provenance, and integration with the model gateway still need implementation
and adversarial qualification before any secret may be released to the job.

The protected review CLI now runs its pinned Codex executable as UID/GID
65534 in a per-run minimal chroot, feeds it the diff rather than the checkout,
and rejects a symlink or non-regular model output. The runtime image installs
the pinned native executable at the required fixed path. At `7639a10ff`,
[GitLab job 18937224271](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18937224271)
passed 15 CLI tests with the actual Codex executable and a synthetic provider,
a separate adversarial executable test for host-file and process-environment
access, UID escalation and output symlinks, and the publishing typecheck. The
temporary branch was removed. This test used a fixture provider and a Node
image assembled in CI; it did not build or attest the release image, exercise
the product model gateway, or prove confinement for all runners. Child-process
cleanup and network boundaries still need qualification. The protected job and
credential custody are not yet composed for release.

The managed engine now fences the runner builds directory while it runs, uses
an engine workspace outside that directory, and starts through `setpriv` with
supplementary groups cleared and `no_new_privs` set. GitLab CI
[pipeline 3198524055](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3198524055)
passed eight tests and the publishing typecheck. On GitLab's hosted runner,
the test verified that the unprivileged engine could not read synthetic files
in a project directory or its sibling file-variable directory under the real
runner builds directory, while it could read its isolated checkout and renew
the run through the parent. It also checked the process groups, privilege
flag and restoration of the builds-directory mode. This does not establish
network isolation, containment of escaped descendants, security of secrets
outside that directory, or a released-image and live-model review.

Managed review routing no longer falls back to the legacy local model path
when a GitLab project already defines `OPENAI_API_KEY`, `CODEX_AUTH_JSON`,
`CODEX_CONFIG_TOML`, or `REVIEWROUTER_CODEX_COMMAND`. The protected job still
uses its admitted account-gateway runtime and does not pass those incidental
project variables into the engine. A managed request without control-plane
configuration now fails before starting a model. GitLab CI
[pipeline 3198161540](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3198161540)
passed the managed and legacy CLI tests and publishing typecheck; five
environment-gated integration tests were skipped.

The candidate protected publisher path can now encrypt the project bot token
under the existing server key and bind it to the exact provisioning, project,
account, token and expiry. Its candidate release endpoint rechecks signed job,
current MR and dispatch before and after custody lookup; the protected CLI
requests the credential only after model analysis. It remains disabled unless
the dispatch and credential stores are explicitly composed. An expired or
revoked GitLab grant prevents release; unattended grant and bot-token renewal
are still required. At `bc6307b57`,
[GitLab job 18937479340](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18937479340)
passed 33 tests (four unrelated integration cases skipped), including a
disposable PostgreSQL 17 custody and role-privilege fixture, and five affected
package/application typechecks. The fixture uses minimal database tables; it
does not qualify production grants, actual protected job issuance or a real
review. Migration `000180`, installer integration, deployment role policies,
release-image provenance and the workspace model gateway remain prerequisites.

The protected setup preflight now reads the root CI file at the protected
default-branch commit, prepares the merged job, checks GitLab's lint output
against the pinned template, and rechecks the branch policy and commit. When a
change is needed, it creates a reviewable setup MR before provisioning a bot;
after the MR is merged it recognizes the prepared configuration as ready.
At `7e26ddf77`, [GitLab job 18937628214](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18937628214)
passed 41 tests and typecheck, created a setup MR in a disposable project and
reused it on a repeated request. After the MR was merged,
[job 18937660186](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18937660186)
confirmed the preflight returned ready on the merged protected branch. These
live calls used a disposable Maintainer service-account token, not a human OAuth
session, and a synthetic image digest. The test token was revoked, the CI
variable and branch removed, and project deletion requested.

At `9cc6ad4e4`, the account installation route uses this protected setup
instead of the former unprotected-key installer. The first action opens a setup
MR without provisioning a bot; after a merged configuration is attested it
creates a project service account, stores its credential server-side and writes
only the API URL and audience to project variables. Repeated setup revalidates
the existing bot and encrypted credential instead of creating another. The UI
explicitly says automatic reviews are not yet available. [GitLab job
18937927689](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18937927689)
passed 60 installation, route, UI, provider and PostgreSQL fixture tests and
three typechecks; those installation tests use simulated GitLab provider calls.
The protected installer is not deployed or qualified through a real OAuth user
journey, and the protected review dispatch and workspace model gateway remain
unconnected. Projects with includes or unsupported branch policies still fail
closed; unattended refresh, bot-token rotation and repair need completion.

The protected review candidate now binds the MR target branch, target head and
merge base to its durable dispatch. It fetches those exact GitLab refs as data,
checks them again after analysis and fails closed when the target moves. A
non-default target is no longer rejected solely for differing from the protected
default branch. In disposable GitLab job
[18938418152](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-target-qualification-1797233528598/-/jobs/18938418152),
the fetch helper used a real job token to fetch a divergent `release` target
and MR head and rejected incorrect target and merge-base hashes. GitLab's MR
version API reported the same base, start and head commits. The job also passed
111 tests (five skipped), including isolated PostgreSQL receipt tests, and
integration, API and worker typechecks. This does not exercise the complete
runtime dispatch or publish a model review. Project deletion was requested.

Previously, [job 18938118176](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-target-check-mxmy019r/-/jobs/18938118176)
qualified a signed session only for the default target at `98fdc735f` using
fixture dispatch and repository stores; that older restriction has since been
replaced by target-bound admission.
The protected dispatch candidate now resolves the live MR revision and exact
pipeline job, captures the revision under the existing fenced claim and
rechecks the configuration and grant before its one permitted submission.
Session admission requires the recorded GitLab job ID as well as pipeline ID.
The candidate now records an acknowledged pipeline before job lookup and
reconciles its unique job without repeating the POST. A bounded startup retry
helps when the job starts before its durable dispatch is recorded. Unknown POST
outcomes, event ingress, production model access and end-to-end qualification
remain open.

The worker candidate now implements the existing review-dispatch port for
GitLab, including exact-job observation and job-only cancellation, and resolves
project ownership against the selected repository, OAuth authorization and
workspace admin membership. It rechecks that scope across dispatch state
transitions. The GitLab adapter allows a bounded 30-second preparation window;
other providers retain their existing default. A background OAuth lease fences
refresh and rechecks the existing grant and workspace authority. The production
worker composes the provider router when the existing protected-review setting
is enabled, and checks GitLab draft state using the same scoped grant. This does
not establish a complete production path. PostgreSQL fixtures and simulated
OAuth refresh passed in [job 18940536159](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18940536159);
this does not qualify a real human OAuth grant or production database roles. GitLab job
[18939920221](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-job-qualification-1797236561226/-/jobs/18939920221)
passed 76 tests (one skipped), including PostgreSQL scope fixtures and real
GitLab job inspection, plus integration and worker typechecks. Follow-up job
[18940049456](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-job-qualification-1797236561226/-/jobs/18940049456)
passed 93 tests (two skipped), including closed-MR and revoked-authority cases,
and both typechecks. The live jobs used a disposable Maintainer service-account
token, not a human OAuth grant. The test token was revoked, its variable
removed and project deletion requested.

GitLab can retain an MR diff version's original target SHA after the target
branch advances. The candidate now separately uses the actual target head for
fetch verification and GitLab's latest diff version for inline positions, while
requiring the merge base to match. In disposable GitLab job
[18939029779](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-revision-qualification-1797234146457/-/jobs/18939029779),
99 tests passed (five skipped), with four typechecks. The job resolved a real
advanced-target MR, found its own real pipeline job and published a synthetic
summary and inline comment as a disposable project service account. A repeated
run left one summary and one inline comment. The session exchange, credential
release and model output in this publication test were fixtures; it does not
prove a complete production review. The temporary token was revoked, its CI
variable removed and the test project deletion requested.

An archived selected project is now distinguished from an ambiguous provider
response. When its workspace administrator explicitly rechecks it, the existing
fenced receipt is suspended and the setup UI explains the archived state; an
unrelated or malformed project response does not suspend it. This is an explicit
recheck, not automatic background synchronization. A disposable GitLab project
confirmed that its project endpoint returns its ID and `archived: true` after
archiving; it was unarchived and deletion was requested. At `dce38b4b8`,
[GitLab job 18936731469](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18936731469)
passed 57 gateway, setup, HTTP and UI tests and both integration and web
typechecks. The test branch was removed.

A real GitLab protected job
([18936450587](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18936450587))
confirmed that `GET /job` authenticated with its job token returns its name,
running status and pipeline ID, and that job and pipeline IDs match the signed
OIDC claims. Protected session admission now requires the exact ReviewRouter
job name and matching live pipeline before reading the MR. This does not by
itself attest the job configuration or protect a key already injected into CI.
At `2ed0d8ed8`, protected GitLab job
[18936486058](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18936486058)
also ran the actual gateway against a real signed ID token, job token and test
MR; 42 tests and typecheck passed, with one unrelated integration test skipped.
The temporary branch and branch protection were removed.

The read-only branch-policy adapter binds the default branch and its commit to
the expected GitLab.com project, requires pipeline-variable overrides to be
disabled, rejects unprotected or force-pushable branches and Developer-level
push or merge, and fails closed on wildcard or explicitly granted protection
rules. It was exercised against the disposable project's live API through the
existing browser session (not an OAuth credential qualification). The adapter
does not attest the job, image, or key custody, and a caller must recheck policy
and handle changes between inspection and dispatch. Wildcard protection is
currently a deliberate unsupported case, not evidence that such projects work.

The protected-session admission use case checks these signed facts against a
durable dispatch identity, revalidates the live job and current MR head, and
rechecks the repository and dispatch before issuing a session. The API can compose the durable dispatch and encrypted publisher stores behind
`REVIEW_ROUTER_GITLAB_PROTECTED_REVIEW_ENABLED=true`, with GitLab.com issuer,
keys and API enforced and encryption configured. It remains disabled by
default. This flag must not be enabled until runtime database grants, producer
attestation, dispatch and the model path are qualified together.

GitLab CI [job 18939513273](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18939513273)
passed 68 tests (five skipped), including a PostgreSQL fixture connecting
preparation, persisted pipeline identity, job lookup and admission; the
provider, grant and CI configuration in that lifecycle test are fixtures.
Worker and API typechecks also passed. Migration `000182` and its runtime
privileges have not been deployed or qualified.

At `9229f6018`, GitLab CI job
[18936008177](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18936008177)
passed four PostgreSQL 17 receipt tests and API/worker typechecks. The tests
cover fenced capture, immutable receipt conflicts, revoked or expired intent,
and an authorization bound to the exact run attempt. The test database contained
an isolated minimal schema; it does not qualify runtime database grants or a
production deployment.

Protected dispatch and session admission accept the existing review-intent
identities: `review-request-<delivery SHA-256>` for ingress and
`review-request-<UUID>` for retries. Restricting the input to a bare UUID
would make it incompatible with the existing review-request lifecycle.

An oversized GitLab diff must fail before model invocation rather than be
silently truncated. Full review of larger changes still needs a bounded,
complete chunking strategy; a refused review is not a completed review.

The current activation path now checks the protected project configuration,
server-held bot credential, immutable image binding, producer attestation,
worker availability and the existing safety policy before initializing a
fresh V2 authority. GitLab CI
[pipeline 3197775910](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3197775910)
passed the worker and web tests and exercised activation and status reads with
their restricted PostgreSQL roles. Provider setup and release attestation in
that activation test remain fixtures.

GitLab CI [pipeline 3197815332](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3197815332)
used a disposable GitLab.com OAuth application and the real OAuth adapter to
exchange `api` consent, discover the selected private project, refresh the
grant and discover it again. The temporary application and masked CI variable
were removed after the test. This was not the deployed browser onboarding or
an end-to-end model review.

GitLab CI [pipeline 3198281692](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3198281692)
also exercised the actual durable consent intent, one-use callback claim,
encrypted PostgreSQL grant, real GitLab OAuth exchange, private project search,
selected-project access, refresh and disconnect. The browser delivered the
one-use response encrypted to the isolated job, and the temporary OAuth app and
branch were removed. The signed-in session was a disposable database fixture;
this was not the deployed browser onboarding or a complete model review.

GitLab CI [pipeline 3198359395](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3198359395)
extended that real consent test to the existing background repository metadata
synchronizer, using the migrated PostgreSQL schema and restricted worker role.
It changed the disposable project's display name through GitLab, verified that
the worker synchronized it into the selected repository record, and restored
the original name. The temporary OAuth application and test branch were
removed. This validates synchronization against GitLab, but does not establish
the deployed user interface or an end-to-end model review.

GitLab CI [pipeline 3198651198](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3198651198)
connected a real user OAuth grant to the actual protected installer on a new
private personal-namespace project, with the full migrated database and
restricted web role. It created and merged the setup MR, provisioned the
project service account and encrypted publisher credential, saved selected
inventory, configured the webhook, and verified repeated setup reuses the
same installation. GitLab's CI lint first exposed an unsupported repetition
count in the branch-input regex; the corrected expression passed GitLab's
lint and the rerun. The OAuth application, hook, variables and temporary CI
branch were removed, the bot token was revoked, account deletion was
accepted, and project deletion was requested. The local principal and
workspace were database fixtures, and the image digest and webhook endpoint
were synthetic; this was not a deployed product or live-model review.

GitLab CI [pipeline 3198682476](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3198682476)
extended that real OAuth installation to create a separate synthetic MR and
publish a summary and line-specific discussion using the actual V2 GitLab
publication client and the newly provisioned bot credential read from
encrypted custody. GitLab's own API confirmed both comments were authored by
the project bot, with the inline discussion on the expected file and line.
The publication permit and finding content were test fixtures; no model or
deployed ReviewRouter service ran. The temporary bot token was revoked, its
account deletion requested, hook and variables removed, OAuth application and
CI branch removed, and project deletion requested.

The review-engine candidate at `17540e60` passed lint, typecheck and 19
targeted gateway and lifecycle tests in GitLab CI
[pipeline 3198418462](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3198418462).
Separately, [pipeline 3198436463](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3198436463)
typechecked the worker with the actual-host test construction materialized,
including the previously missing worker port type. This addresses the observed
typecheck failure in the stacked PRs; it does not replace a full actual-host
qualification or a release build.

After regenerating the committed engine bundles, GitLab CI
[pipeline 3198467390](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3198467390)
verified engine commit `c20a4860`: the build reproduced the committed files,
lint and both TypeScript versions passed, and the 19 targeted tests passed.
This is a source-build check, not producer attestation or a released image.

GitLab CI [pipeline 3198562036](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3198562036)
built the full unpushed runtime image from SaaS commit `e7bd96d0` and engine
commit `c20a4860`, then ran the image's review CLI help command and checked
its engine, context-gateway metadata and unprivileged `setpriv` execution.
This proves the candidate Dockerfile and included runtime start in the build
environment; the image was not published, attested, deployed or used for a
live model review.

The disposable GitLab project also accepted creation and idempotent update of
an MR-only webhook with the fields expected by the installer; the hook was
deleted and its absence verified. This API check used the browser session and
did not verify webhook delivery to a running ReviewRouter deployment.

On a disposable GitLab.com MR, real source-push, draft and ready events were
recorded by GitLab's webhook log. The test hook used a reserved `.invalid`
hostname, so no third-party endpoint received those events. GitLab CI
[pipeline 3198600734](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3198600734)
replayed the relevant recorded fields and delivery identifiers through the
actual authenticated API route with a synthetic secret: all three were
accepted and mapped to the expected request or cancellation. The API
typecheck and 12 route/domain tests passed. The temporary hook, MR and
branches were removed. This validates GitLab's emitted shapes and the route,
not real network delivery to a deployed API or a complete review.

An additional disposable project-service-account check on GitLab.com created
a token expiring on the current UTC date. GitLab returned it as inactive and
not revoked, included its exact account, scope and expiry in the scoped
inactive-token list, and returned 204 when the expired token was revoked. The
test service account was deleted and its absence verified. This qualifies the
provider observations used for expired-publisher reconciliation; it does not
establish unattended rotation or a complete product recovery flow.

The existing worker now sweeps selected GitLab projects for project-bot tokens
within seven days of expiry. It obtains the owner's current scoped OAuth lease,
revalidates the project and bot, claims the existing rotation journal, stores
the replacement encrypted credential, then revokes the old token. Interrupted
or ambiguous mutations stay fenced for repair. No human OAuth grant is sent to
the review job or model. A near-expiry OAuth grant is refreshed before starting
a rotation rather than being relied on during several provider calls.

GitLab CI [pipeline 3198054746](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3198054746)
exercised the actual worker, OAuth adapter, full migrated PostgreSQL schema and
restricted worker role against a disposable GitLab.com project. It created an
already-expired real project-service-account token, rotated it with the real
OAuth grant and GitLab API, verified the replacement was active and the old
token revoked, and deleted the temporary account, variables and OAuth app. The
full GitLab model-review and deployed browser onboarding remain unqualified.

GitLab CI [pipeline 3198733686](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3198733686)
ran the pinned Codex binary against a real OpenAI model through the engine's
account-gateway transport and local bridge. The model identified the unsafe
`eval` in a synthetic input, and the test verified requests reached the
gateway. A test HTTPS relay forwarded those requests using a short-lived,
spend-limited provider key held outside the unprivileged agent environment;
the key was revoked and the temporary CI branch deleted afterwards. Engine
typechecking and the live test's lint also passed. The relay and run capability
were fixtures: this does not qualify the deployed production gateway, a real
repository review, or end-to-end publication in the product.

GitLab.com displayed multiline discussions on both changed lines of a renamed
file in a disposable merge request using the new filename's SHA-1 line code.
The project was scheduled for deletion after the check. The V2 position mapper
now permits that case instead of refusing the finding. This check used the
signed-in user's API session; it did not exercise bot custody, the model, or a
deployed review run.

GitLab CI [pipeline 3198892371](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3198892371)
then exercised the actual V2 publication client with a real disposable project
service-account token against a real renamed-file MR. It created the range,
reconciled its marker and body hash, verified the bot author and both line
endpoints through GitLab, and removed the discussion. The token was revoked,
service-account deletion returned 204, the project was marked for deletion,
and the temporary CI branch was removed. The publication permit and authority
checks were fixtures; this was not a model review or deployed product E2E.

GitLab CI [pipeline 3198949798](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3198949798)
received real GitLab.com HTTPS webhook deliveries for opening, draft, ready and
source-push events through a temporary tunnel into the actual authenticated
Fastify route. All four reached the test inbox with distinct delivery hashes;
the API typecheck passed. The temporary hook and CI branch were removed and
project deletion was requested. The route used a synthetic secret and in-memory
inbox, not the deployed API, production database or complete review pipeline.

GitLab CI [pipeline 3198990086](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3198990086)
extended that live network check through the actual Prisma webhook inbox into
PostgreSQL. Four real lifecycle deliveries produced four scoped, distinct
outbox events using a restricted API login without OAuth-column read or direct
repository-update permission. The test used a minimal migrated database
fixture and a synthetic secret; the production grants, worker dispatch and
deployed review were not exercised. The temporary hook and CI branch were
removed and project deletion was requested.

GitLab CI [pipeline 3199085491](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3199085491)
connected a real private-project MR webhook to the actual authenticated route,
Prisma inbox and PostgreSQL outbox, then invoked the worker's actual ingress
handler and registered the current GitLab revision as a durable pending review
intent. GitLab reads used a real temporary project service-account token via
the worker's encrypted lease; API and worker used the restricted release
roles on a fully migrated disposable database. The workspace, authorization and
active review authority were seeded fixtures, the handler was invoked by the
test rather than the scheduler, and no model or pipeline dispatch ran. The
token was revoked, account deletion accepted, hook and CI branch removed, and
project deletion requested.

GitLab CI [pipeline 3199120324](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/pipelines/3199120324)
extended the real webhook-to-intent path through the actual fenced dispatcher,
protected CI attestation, GitLab pipeline creation and durable pipeline/job
identity recording, using restricted API and worker database roles. GitLab
created a protected job in the disposable project. The test intentionally used
the currently published `v1` image and an invalid API endpoint: the job failed
because that old image lacks `reviewrouter-gitlab-fetch-merge-request`. This
confirms that image cannot run the new flow; it does not qualify a release
image, model review, automatic worker scheduling or end-to-end publication.
The temporary token was revoked, account deletion accepted, hook and variables
removed, test CI branch removed, and project deletion requested.

An isolated, network-disabled Linux container on the Hetzner worker reproduced
a process-isolation failure relevant to the managed review launcher. A fake
unprivileged engine started a detached descendant, the parent killed the
engine's process group and restored access to a synthetic `/builds` canary,
and the detached descendant subsequently read the canary. The container had no
host mounts or credentials and was removed after the test. This reproduces the
mechanism, not an exploit against a deployed job; it means process-group
cleanup alone cannot establish that agent descendants have exited before CI
file access is restored. Production activation remains blocked until the
launcher enforces descendant containment and an adversarial test, including a
real supported engine run, verifies that boundary.

A separate disposable, network-disabled Linux container tested one possible
building block: an inherited libseccomp filter denied `setsid` and `setpgid`
for an unprivileged process and its detached-child launch, while an ordinary
subprocess still ran. This is only a feasibility check, not a containment fix:
the real engine and its tool execution have not been qualified with that
filter, and cleanup must also prove all descendants have stopped before
restoring access to `/builds`.

The pinned Codex `rust-v0.147.0` source shows that its shell tool calls
`detach_from_tty`, which attempts `setsid` and falls back to `setpgid` on
`EPERM`. Denying both calls would make that tool fail, so the simple filter is
not an acceptable production solution. Containment must support the engine's
own process groups while reliably terminating all of its descendants.

A disposable personal GitLab.com project was used to exercise the actual
managed-branch installer with the signed-in owner's GitLab CLI session and a
disposable PostgreSQL database. The installer created its project service
account and protected branch, recorded the exact commit, and a repeat recovered
an already protected branch without repeating a provider mutation. The webhook
was stubbed and the lease used a synthetic local record, so this does not prove
the OAuth browser flow, webhook delivery, scheduler, or model review. The test
revoked its bot token, deleted its bot, requested project deletion, and removed
its database.

The managed-branch dispatcher was then exercised against another disposable
personal project and a real merge request. The actual worker preparation
rechecked the GitLab revision and protected CI, captured its configuration
under a synthetic fenced PostgreSQL intent, and created GitLab
[pipeline 3200291872](https://gitlab.com/777genius/rr-managed-install-test-33cfa77a35c8/-/pipelines/3200291872)
at the recorded protected-branch commit with exactly one ReviewRouter job.
The pipeline was cancelled before model execution. The test grant and webhook
were fixtures; this is not a deployed scheduler or full model review. The bot
token was revoked, bot deletion returned 204, and project deletion was
scheduled; GitLab still listed the bot immediately after the delete response.

A separate network-disabled Node 26 Linux container demonstrated that a
same-UID process could enable the managed engine's Node inspector by sending
SIGUSR1. The managed entry now installs a signal handler, and a test of the
transformed entry in that container observed the inspector in the original
entry but not the changed entry. This narrows one exposure only: the model and
engine still share an operating-system identity, so the planned isolation and
an actual model review remain release gates.

An isolated GitLab CI job ran the managed-entry Jest suite from engine commit
`49e51d7` successfully in Node 24 after correcting the test's TypeScript
transform setting. An independent network-disabled Node 26 check exercised the
signal behavior. Neither check establishes separation between the engine and
model processes. The temporary CI project was scheduled for deletion.

A disposable GitLab-hosted runner allowed an unprivileged PID/user namespace
and a Bubblewrap sandbox with a private process view and filesystem. The probe
could read its bound synthetic workspace but could not see a same-UID process
or an unbound private file. A follow-up also ran the pinned Codex CLI's
`--version`, created a new process session, and reached a synthetic loopback
relay from inside the sandbox. The draft engine now wraps its model processes
with this isolation, and the draft launcher requires a successful sandbox
probe before transferring its scoped run capability. The current released
engine pin does not contain this protocol, so it fails closed; the engine must
be qualified and merged before a new runtime image can be released. A real
model/tool invocation and complete review still require qualification.

Another hosted-runner probe killed the sandbox launcher while a detached
synthetic descendant was waiting to write into the mounted workspace; the
write did not occur. A subsequent hosted test also exercised cancellation
through the actual agent process runner. These are synthetic cases, not proof
of every agent subprocess or a complete review.

A further disposable hosted job ran the pinned Codex CLI through the actual
isolated agent process runner, executed a shell tool, and obtained its final
output from a synthetic loopback Responses endpoint. This validates the CLI,
sandbox and relay wiring; it did not use a real model or exercise the full
review orchestration. The exact candidate engine also passed TypeScript
typechecking in a separate disposable hosted job.

## 7. References

- https://docs.gitlab.com/integration/oauth_provider/
- https://docs.gitlab.com/api/oauth2/
- https://docs.gitlab.com/api/rest/authentication/
- https://docs.gitlab.com/api/projects/
- https://docs.gitlab.com/api/project_access_tokens/
- https://docs.gitlab.com/user/project/settings/project_access_tokens/
- https://docs.gitlab.com/ci/jobs/fine_grained_permissions/
- https://docs.gitlab.com/ci/jobs/ci_job_token/
- https://docs.gitlab.com/api/service_accounts/
- https://docs.gitlab.com/user/profile/service_accounts/
