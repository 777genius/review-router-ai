# Shared Identity: bounded ReviewRouter integration

Status: adoption foundation implemented in [PR #1057](https://github.com/777genius/review-router-ai/pull/1057); GetTok consumer pin [ReviewRouter #1058](https://github.com/777genius/review-router-ai/pull/1058) is merged at `ca7833e0e2ca3797d81c6ec14403f66d3691219c`; R6 production composition is tracked in [PR #1059](https://github.com/777genius/review-router-ai/pull/1059). The PR is the source of truth for its exact reviewed head, executed ordinary CI, R0 native/actual-host qualification, merge and resulting-main checks. A successful Draft aggregator with skipped heavy CI is not qualification. Production activation is not authorized.

Source review: historical ReviewRouter foundation `e44b4c6293b66024ad805fc7681c5c59553b954b`; supported Identity contracts merge `6727046d621e409317a2a488fbe29d32684840a3`; current R6 consumer work is tracked in PR #1059.
This delta plan refines the [owner's gist](https://gist.github.com/777genius/2a9b9f1208ddcbfd77913d0a42dc1c82)
and the [existing integration plan](2026-11-26-unified-identity-and-scm-connections.md).
It does not replace the accepted identity, lifecycle or product ownership rules.

## Outcome and scope

Prepare the source implementation, controlled integration evidence and one PR
per changed repository. An existing GitHub ReviewRouter owner can explicitly
connect to shared Identity without receiving a new local user or workspace.
Ordinary central sign-in, status and lifecycle handling use the existing auth
ports. Keep the checked-in production selection native until the separately
operated R6 activation. Do not register live clients, create secrets, change
production configuration, migrate real users or deploy.

Identity owns stable accounts, identity proof and account/attachment lifecycle.
ReviewRouter owns its User IDs, workspaces, memberships, roles, entitlements,
SCM grants and product authorization. Central provider linking does not adopt
a ReviewRouter owner. Email, display names and broker hints never prove ownership.

## Migration approach: small cohort, no bulk migration

The current user base is small. Do not build a bulk migration framework, background backfill, multi-stage import orchestrator, generic reconciliation engine or elaborate rollback automation for this increment. Keep existing ReviewRouter records in place and connect an existing owner to the central account with the smallest supported explicit adoption flow. If an exceptional account needs data moved, handle that account manually with an operator-reviewed checklist and verify ownership plus the resulting User/workspace/membership/SCM records. Do not match or merge by email. Migration `000174_central_owner_adoption` is only the minimal durable proof/intent/binding schema for safe adoption; it does not copy or bulk-migrate user data. Prefer the existing migration runner and existing constraints over new infrastructure.

## Three planning passes

1. **Current-source reuse:** existing central Web/NextAuth composition, Prisma
   sessions, lifecycle floors, closure fences and actual-host/joint-consumer
   harness already implement the foundation. Migration 000169 already retains
   historical uniqueness and immutable owner bindings. Preserve these; do not
   create another identity history, lifecycle worker, bulk data mover or test framework.
2. **Ownership and denial:** adoption needs fresh direct GitHub control and a
   fresh central proof in one browser-bound operation. Reuse the central account
   lock and existing durable fences. SCM consent currently has its own fence;
   qualify and repair its transaction boundary against central denial. Native
   rollback must never restore authority to an ever-bound owner.
3. **Delivery and maintenance:** implement only ordinary dual session control,
   behind explicit construction policy. Live A/B/C acceptance and age values
   remain operator inputs. Do not expand GitLab attribution, recovery, factor
   enrollment, refresh-token custody or multi-instance continuity. Reuse the
   existing public contract package and Connect library rather than creating
   a generic SDK framework. A packed candidate is implementation evidence,
   not a published dependency or production acceptance.

## Implementation deltas

### 1. Explicit existing-owner adoption

- The product offers a clear action to connect an existing ReviewRouter account.
  Fresh direct GitHub authorization identifies an already existing local owner;
  it does not create a user, workspace, SCM connection or stored provider token.
- One bounded intent binds the browser, native proof and later central login.
  The server owns its random identifiers, original deadlines and local User ID.
  Reject browser changes, stale/repeated intents and conflicting owners.
- Perform both external proof exchanges before the binding transaction. Record
  intent consumption/outcome and the binding/session atomically, retaining the
  original proof lifetime. Reuse existing immutable ownership constraints.
- Adoption preserves existing local asset IDs and roles. It cannot grant or
  repair personal-workspace membership as a side effect. Subsequent central
  login resolves the same User ID through the existing-bound path.
- GitLab-only/ambiguous historical ownership remains unbound with an actionable
  unsupported/repair result. Do not guess an instance or merge accounts.

### 2. Production adapter source and construction

- Reuse Identity's generated public contracts and `pinConsumerSession` /
  `observeConsumerStatus` interpretation. Keep SDK and HTTP details outside the
  auth domain/application and use thin product-specific mappings.
- Keep human resolver, ordinary status and terminal closure credentials separate.
  Exact consumer, authority/incarnation and policy expectations are construction
  inputs; another product's successful registration is not compatibility proof.
- HTTPS, bounded cancellation/deadlines, original monotonic proof timing and
  finite cache/resource ownership belong in the concrete adapter. Status refresh
  must happen before the short local transaction; synchronous `use()` performs
  no network IO. A status read never renews the original human proof.
- Process restart or lost proof origin requests sign-in. No new refresh-token
  subsystem, distributed proof cache or automatic fallback is introduced.
- The qualified central Web profile uses one owning process for the entire
  login/adoption and authenticated session lifetime. Verify that topology before
  activation; split-request multi-instance routing is outside this increment.
- Qualify the actual adapter constructor using the existing controlled host.
  Consume the published exact-version contracts package in ordinary auth builds;
  keep native Web/worker deployment selectors unchanged until R6 acceptance.

### 3. Native rollback and SCM consent

- Never-bound native users retain existing behavior. A local user with any
  historical central binding cannot obtain ordinary native product authority.
  This is the minimal safe rollback profile: adopted owners need the central
  path restored; native rollback does not promise availability for them.
- In the SCM grant transaction, serialize central actors using the existing
  account lock before consent/user locks; validate their exact persisted session,
  binding, lifecycle floor, closure fence and original expiry through commit.
  Do not add another fence table or reimplement lifecycle policy.

### 4. Setup and release handoff

Document one concrete configuration example and the three client purposes.
Keep operational identifiers and secrets outside source. Record exact candidate
revisions, actual checks, compatible rollback and remaining publication/client
acceptance in the deployment registry. No new release gate or approval ritual
is introduced by this plan. For the small current cohort, handle any exceptional
data transfer manually and per account rather than building a bulk migration
pipeline.

## Bounded verification

Extend existing suites, retaining independent expected outcomes:

| Changed boundary     | Necessary new evidence                                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Adoption persistence | Same local user/assets; wrong owner, stale/browser-mismatched/replayed intent rejected without partial rows          |
| Adoption concurrency | Competing owner/adoption and central closure serialize against existing history/fences                               |
| Native guard         | Never-bound native access remains; all historical central bindings refuse native authority                           |
| SCM grant            | Pending central denial or closure cannot commit a fresh grant                                                        |
| Adapter              | Real constructor, scoped credentials, cancellation/unavailability, original proof deadline and status-before-SQL     |
| Browser              | Fresh native proof → explicit central connection → same workspace/SCM owner → repeat login and denial/logout/restart |

Reuse existing Identity second-consumer/proof tests and ReviewRouter actual-host
and joint-consumer tests. Do not multiply provider matrices, duplicate pure SDK
tests, snapshot internal DTOs or add tests for documentation. Run the existing
required quality and PR gates; queued/skipped checks are not passes.

## Estimate and acceptance

Initial delta estimate: 1,200–1,900 production/integration LOC, 500–900 new test
and fixture LOC, and 200–350 documentation/configuration LOC. These are planning
ranges, not a quota or completion percentage; the measured checkpoint is below.
Adapter distribution before the first public contract release remains an explicit
delivery dependency.

Implementation acceptance requires working source, relevant actual checks and
multiple independent review/fix rounds. Publication, live policy/client acceptance
and production rollout remain separately identified operator work. Do not label
controlled OAuth peers or test data as production acceptance.

## Implementation and review record

Checkpoint `2f9285aa` against inspected ReviewRouter baseline `e44b4c62`:

| Area                | Physical lines added | Physical lines removed |
| ------------------- | -------------------- | ---------------------- |
| Product/integration | 2,594                | 89                     |
| Tests/fixtures      | 1,828                | 754                    |
| Docs/configuration  | 501                  | 11                     |

These are physical diff counts, not logical LOC, a quota or a completion score.
The initial estimate understated actual transport lifetime handling and the
asset-preservation census; later review corrections are outside this checkpoint.

Completed review fixes preserve historical ownership and removed memberships,
reject contradictory native mappings, bound transport/proof lifetimes, refresh
status before SQL, and fence central SCM consent through its transaction.
Adoption now rechecks synchronous original-proof validity after final SQL;
fixture corrections preserve initial provider revision and lifecycle case order.

Current focused PostgreSQL 17.12 evidence is **20/20** after the precommit fix
(7 adoption, 13 central-session cases). Earlier evidence remains separately
**63/63 PostgreSQL**, **4 controlled HTTP cases** and **53 shared-library builds**.
The final native SCM grant fix checks history under the existing User lock.
Its consent/race suites passed **30/30** with zero skips, including one regression
that verifies native success before adoption and denial when adoption wins the lock.

### PR review follow-up

The fifteen inline review findings were checked against current source. The
bounded corrections preserve callback destinations, share a duplicate native
exchange without refreshing proof, and discard only the owning process entry.
A late response leaves the finite encrypted cookie alone because another tab
may have replaced it; the cookie has no authority without its live entry.

Transport corrections require verified NATS TLS, use the client's existing
reconnect lifecycle, bound each read independently of reconnection, preserve
invalid-evidence diagnostics, reject cancellation after cleanup, and retain a
valid human proof while only its status needs refresh. Token URLs are built from
validated paths, including rejection of bare query/fragment delimiters.

Two suggestions remain explicit scope/contract decisions: multi-instance proof
continuity is not introduced (the one-process activation prerequisite is now
documented), and workload token scope stays exact. The pinned
[Keycloak response builder](https://github.com/keycloak/keycloak/blob/e514445f9dcdabc5bdcf67cab56c1e49655de067/services/src/main/java/org/keycloak/protocol/oidc/TokenManager.java)
sets the granted scope; generic OAuth optionality does not change this approved
issuer contract or authorize broader purpose grants.

The existing native source inventory now checks its actual 71 files, and the
closed artifact allowlist requires both adoption screenshots on success. Existing
PostgreSQL race tests now join all started transactions and prove they reached
session issuance before the intended expiry. No scenario matrix or new harness
was added; the corrected adoption suite passed **7/7**, with zero skips.
The browser/request/auth-options suite passed **13/13**, and the controlled
HTTP/TCP suite passed **5/5**. An independent review also found an immediate-abort
NATS iterator cleanup hang. The existing broker preflight now checks that read
rejection and owner close join; it passed against pinned NATS 2.15.3 with zero
messages, pending acknowledgements or deliveries. Fixture and original adapter
strict checks, installed-source custody and scoped lint passed on these changes.

A later pass binds the ready-page continuation to its exact intent digest before
registering an Identity sign-in state. A stale tab receives an explicit restart
page; the local selector is removed before forwarding to the issuer. The existing
browser qualification follows the actual callback's ready URL and verifies stale
continuation refusal before continuing the valid attempt. The duplicate-callback
test now observes parsing after cookie decoding before releasing the first
exchange. PostgreSQL test cleanup disposes its blocker session before joining
work that may still be waiting for that session's advisory lock.

Hosted CI then exposed a stale migration census in the existing gateway
PostgreSQL test. The correction also registers the exact `000174` SQL checksum
with the existing release catalog, updates current-checkout expectations to 184
and excludes the addition from frozen predecessor fixtures. The existing
managed92 and historical96 SQL manifests remain unchanged. The selected gateway
PostgreSQL case passed locally; its separately opted-in H case was not selected.

The native R0 run also found an early source-provenance mismatch: its reviewed
manifest already included 61 fixture and 10 integration files, while the runtime
verifier still admitted only the fixture root. The verifier now checks both exact
roots with the same byte hashes and complete path-set equality, before services
or browser cases start.

Source certification also required regenerating `action-dist/conflict-runtime.cjs`
through its existing owning builder and byte-parity check. Artifact review found
only consistent renaming of minified local identifiers. The normal public Action
source sync follows successful main CI; stable tag promotion remains part of its
existing release process.

Compiled actual-host qualification then reached 28 of 30 cases on `684a65c`,
including native proof and stale-tab refusal. The remaining continuation exposed
a cookie-name collision: NextAuth treats every cookie beginning with its session
name as a session chunk, so an ordinary session read deleted the adoption proof.
The proof cookie now uses a separate name while retaining its browser security
prefix. The existing browser test calls the public NextAuth session reader
before checking that the same proof still admits continuation; no test case or
harness was added.

Required CI on the final PR head and the compiled actual-host acceptance run
are recorded separately in the PR. Local source qualification does not establish
either of those results or authorize production activation.

## R6 implementation outcome

The R6 consumer continuation moves the transport adapters behind the existing
auth feature boundary at
`packages/features/auth/src/infrastructure/identity`; the former private
`integrations/identity` runtime package is not retained. Production Web and
worker construction use the existing central session, lifecycle, closure and
SCM-consent ports. Native deployment selection remains unchanged until the
operator completes package publication, exact shipping-artifact qualification
and staging acceptance.

Identity contracts PR #23 is merged at
`6727046d621e409317a2a488fbe29d32684840a3` with source package version
`0.1.0`. The supported `@agent-teams/identity-contracts@0.1.0` package was
published through npm Trusted Publishing from source
`32fdc1b768f8245f8e38a3e8544671868d205027`; release run `47446146373` and artifact
`15900376033` verify registry integrity
`sha512-JGDFRrHW/DZCPQONogmpLXD3x/sw9vSCTFxRksBRUTIa6OA4kmBx6OK4hvIOoEwjyMlqH1LSd2qYtgomVMg3YA==`,
`latest=0.1.0`, signatures and attestations. ReviewRouter PR #1059 pins this
registry integrity. Its updated R0 harness compares the source-built candidate
with the downloaded registry archive and requires the frozen Web/worker install
to resolve the published package. Exact-head R0 and actual-host results remain
pending; this does not replace real GitHub production E2E.

Production GitLab sign-in, new GitLab SCM integration, live clients/secrets,
production migration, authentication switch and user adoption remain excluded.

## R6: published contracts and production composition

This is a delivery increment after the already-merged adoption implementation.
It must not duplicate adoption, ownership history, lifecycle fences, SCM
consent, or the actual-host qualification framework.

### Dependency order

1. Identity PR [#23](https://github.com/agent-teams-ai/identity/pull/23) already prepared and merged the supported source version `0.1.0` at `6727046d621e409317a2a488fbe29d32684840a3`. No further version-bump PR is required for this first release.
2. Identity PR [#28](https://github.com/agent-teams-ai/identity/pull/28) merged the pinned Go/Protobuf generator setup at `be4bcf9ae126a3a853c2e1de293ec9f8e559f065`. On that exact protected-main commit, Identity CI, Repository Admission, PostgreSQL Recovery Drill and GetTok conformance all passed.
3. The unsupported `0.0.0` bootstrap remains historical only; its original deprecation/tag-repair issues are not a substitute for the supported package release.
4. npm Trusted Publishing is configured and the supported OIDC release completed on the exact supported Identity source. Release run `47446146373` verifies the registry archive, SHA-512 integrity, npm signatures/attestations and retained SBOM; `latest` is `0.1.0`.
5. ReviewRouter declares `@agent-teams/identity-contracts@0.1.0` as a required exact-version dependency because production adapters statically import its contracts and transports. The consumer lockfile pins the verified registry integrity. R0 downloads the public registry archive, compares it byte-for-byte with the source-built archive and requires the frozen workspace install to resolve the published package. Exact-head native and actual-host results remain pending.
6. ReviewRouter PR [#1058](https://github.com/777genius/review-router-ai/pull/1058) is merged at `ca7833e0e2ca3797d81c6ec14403f66d3691219c`, pinning GetTok commit `fc6e7776331dfb071958668456aaf3aa6aebf3ff` and tree `7f29dded283f989307e2d9420a3b62dc039c081c`. R6's workflow, evidence exporter and README advance the joint consumer to current GetTok commit `3cf5b613627c5e5ee793dd2871d2bd559d656252` and tree `33da63ee83bb8194315d8ba2f0ead73bc28f0bff`; historical #1058 evidence retains its original pair.
7. Keep adapters under `packages/features/auth/src/infrastructure/identity`, exported through focused `@reviewrouter/features-auth/identity/*` subpaths so Web does not load worker-only NATS transports. Do not maintain a second private integration package.
8. Build the explicit Web and worker production compositions from those adapters. The checked-in default selectors remain native until an operator-approved deployment revision selects the central modules.
9. Reuse the existing R0 actual-host harness for compiled Web/worker, adoption, lifecycle, closure, denial, expiry, restart, SCM fencing and shutdown. It now verifies the source-built candidate against the public registry archive and consumes the published package from the frozen PNPM workspace install; it does not fall back to a local candidate. Do not add another qualification framework or provider matrix.

### Changed implementation boundaries

- `packages/features/auth/package.json` and the root lockfile: required
  exact-version Identity contracts and transport dependencies, exact registry resolution.
- `apps/web/src/features/auth/application/central-production-composition.ts`:
  required HTTPS configuration, code/PKCE Identity client, separate status
  credential, explicit existing GitHub adoption callback, authority close.
- `apps/web/src/features/auth/application/central-auth-deployment.ts`:
  explicit production selector and process shutdown ownership; not selected
  by the default native deployment.
- `apps/worker/src/worker-identity-production.ts`:
  separate status and terminal credentials, TLS NATS delivery, closure
  reconciliation, bounded shutdown and owned-adapter cleanup.
- `apps/worker/src/worker-identity-central-deployment.ts`:
  explicit production selector; not selected by the default native worker.
- `scripts/identity-r0-e2e` and its existing workflow:
  exercise the auth-owned adapter sources and bind production source custody.
- `ai-docs/deployments/2026-12-04-shared-identity-adoption.md`:
  operator configuration, package receipt, selector instructions, rollout
  and rollback status.

### Acceptance and non-goals

Acceptance requires exact registry bytes and lock integrity, compiled Web and
worker artifacts, actual-host execution of the existing scenarios, explicit
credential separation, exact callback paths, TLS, adapter shutdown, and
post-merge main verification. The public `0.1.0` contract package release does
not itself qualify the Identity service runtime: the Identity v1 documentation
still identifies the service implementation as a TEST candidate. Before any
production selector change, the Identity operator must separately qualify the
real provider Authorization Code + S256 PKCE/state/nonce and JWT path, replay
and wrong-verifier denial, workload-purpose separation, disabled alternative
grants, provider-session liveness/expiry and closure semantics. R6 consumes only
`PROVIDER_SESSION_CONTROL_V1`; it does not enable independent continuity or
renew human proof through status refresh. Native selectors remain unchanged in
this code increment. No live clients, secrets, package publication, production
migration, authentication switch, user adoption, GitLab production broker or
SCM integration, or multi-process proof transfer is included.
