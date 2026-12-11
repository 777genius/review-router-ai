# Identity R0: NextAuth adapter compatibility

This disposable compatibility fixture is part of R0 in the
[accepted Identity and SCM plan](../../ai-docs/plans/2026-11-26-unified-identity-and-scm-connections.md).
Its current R2 extension consumes auth-owned Prisma persistence through public
package exports. Production providers, cookies, principal and login defaults
remain unchanged. It uses the public NextAuth 4.24.15 API,
the existing Next 16.4.6 runtime, real Keycloak, real PostgreSQL and reviewed
Identity candidate `6727046d621e409317a2a488fbe29d32684840a3`.
The owning native build/pack, full auth and fixture strict checks, targeted lint
for thirteen TypeScript files and matching fixture-lock generation passed on
consumer `25d62051` in
[SDK preparation run 46242751556](https://github.com/agent-teams-ai/identity/actions/runs/46242751556/job/141283032097).
The generated lock has Git blob `9f449e98b4aececd15a05f620f7cf2a33687b7a3`.
The [R3 rollout record](../../ai-docs/deployments/2026-11-29-identity-r3-live-proof.md)
retains the exact package, lock and source-custody receipt.
The current R3 TEST extension retains the public P5 live proof in the owned
Next process. Consumer `59ee5bfa3b2c9701ccc2e873aa24722577752266` passed the
[R3 job in run 46245053148](https://github.com/agent-teams-ai/identity/actions/runs/46245053148/job/141290213755)
with all 28 mandatory auth cases: 25 use real PostgreSQL and three use mocked
workspace delegates. The separate eight closure application cases and all
15 browser cases also passed, alongside strict checks before/after Next,
mandatory cleanup and complete source custody. The successful-overlap
regression is among the 13 central persistence cases.
[Artifact 15303543517](https://github.com/agent-teams-ai/identity/actions/runs/46245053148/artifacts/15303543517)
retains the exact results. It reproduces the prepared SDK archive and committed
lock without changes. The R3 record below distinguishes the executed cleanup
gates from the sanitized status summary; ordinary repository gates and the
separate R4 product UI qualification remain outside this result.
The separate [R4 record](../../ai-docs/deployments/2026-11-29-identity-r4-github-consent.md)
records historical 52 PostgreSQL and 40 unit passes on RR59, followed by a
browser runtime-error assertion before its first capture. UI run `46253891178`
retained those exact source results, passed 37 fresh phases and produced one
missing/390/light PNG before the controlled consent redirect timed out. With
the corrected fixture, run `46256873158` passed 37 fresh phases with zero
external browser requests and runtime errors, then failed the viewport-overflow
assertion before the connected screenshot. Source order places this after the
real decline flow; numeric geometry and a completed context were not retained.

Product commit `43463c0c1fad3f4435fb5df777f8e27146f65081` adds only wrapping
on the owning connection-status paragraph. The six UI sources are unchanged
from `5d93d2c8`; envelope `cef0ec44` only rebinds their metadata.
Fresh run `46258379066` passed all 52 PG / 40 unit cases, owning static/strict
gates, full migrations, cleanup and source custody on this exact product source.
Its browser attempt failed inside the text-geometry `evaluate()` callback before
clipping assertions, with zero external requests/runtime errors and one inspected
missing/390/light image. Later run `46264316645` retained the exact current-source
92 cases, passed 37 of 38 executed fresh phases, and located the missing
second-tab Disconnect target after the first real disconnect and its
database/session assertions. Its two actual missing/connected 390/light PNGs
match the already inspected files; runtime errors and external requests were zero.
The DOM/navigation cause remains unknown. Separate run `46263975478` failed
compact-manifest preflight before native/browser execution and added no UI result.
The original-request hold in run `46266229420` reached release, then timed out
waiting for the expired URL or its default load completion; its actual response
and cause were not retained. Run `46268316047` observed that exact Request's
response directly and retained `no-response`/null before the later page-load
check. Each attempt passed 37 of 38 executed fresh phases and retained the same
two PNGs with zero external/runtime errors, the exact current-source 92 cases,
successful migrations and cleanup. The transport/HMR reason remains unknown.
Input `2ff77faa` adds pre-browser OPTIONS readiness with unchanged real
POST/response/browser oracles. In run `46270141856`, source order shows the
original-POST 303/expired and stale-tab recovery checks passed before the
immediate End-key Sign out focus assertion failed at journey line 603.
The attempt executed 38 phases: 37 passed and `actual-ui` failed after
26,028 ms. Independent review verified the closed 14 files/all 13 outputs,
both source snapshots, retained 92 cases, migrations and cleanup. The same
two inspected PNGs, zero completed contexts and zero external/runtime errors
do not complete the six-context/18-image qualification or 200% text witness.
This does not identify the historical transport cause. RR59 results stay
historical; none of these UI-only attempts reruns or replaces the R3 fixture.
The subsequent run `46271696443` passed the focus and synthetic signout-failure
checks, including unchanged cookie and SQL state, then timed out waiting for
the page heading with the reopened menu active before its error-state capture.
It again passed 37 of 38 fresh phases; `actual-ui` failed after 58,541 ms.
The closed 14/all 13 artifact, source census, retained 92 cases, migrations
and cleanup were verified. Two PNGs and zero completed contexts do not
complete the matrix. Earlier R0/R2/R5 and R3 predecessor results retain their
original source scope.

## Automatic sign-in increment — 2026-12-11

The product sign-in page offers only "Continue with GitHub" and "Continue with
GitLab"; each sends its configured broker hint. With
`IDENTITY_ACCOUNT_CREATION=automatic` the first sign-in of an unbound Identity
account creates its owner; the default `closed` refuses it with
`error=AccountNotLinked`. The actual-host fixture sets `automatic`; the closed
default is covered by Web unit tests only. The harness follows that flow:

- The social cases press the real GitHub/GitLab buttons and expect the broker
  hint; the actual-host social profile is `github-gitlab` (Google is no longer
  a ReviewRouter choice). The four cases are
  `{github,gitlab}-automatic-new-owner-through-built-in-broker` and
  `{github,gitlab}-existing-bound-owner-retained-no-scm-grant`.
- The local fixture user has no product button, so the ordinary cases start the
  public NextAuth sign-in without a hint (`loginThroughPublicSignIn`). The joint
  Google profile reaches ReviewRouter the same way through Identity's chooser.
- `ordinary-unbound-refused` and the three in-app adoption cases are removed;
  `explicit-new-local-owner` is now `automatic-new-local-owner`. The actual host
  requires 26 observations.
- Failed callbacks (replayed state, duplicate parameters, commit failure) expect
  HTTP 303 to `/auth/signin?error=...` instead of JSON.

These changes were typechecked locally; the native, actual-host and joint runs
have not been executed for this increment.

The Web and worker composition roots (`auth-deployment.ts`,
`worker-identity-deployment.ts`) now select the mode from the deployment's
Identity inputs through `authModeFor`; `worker.ts` imports the worker root
again. The native baseline runs the unchanged Web without Identity inputs, so
it stays native, and the actual-host stage still replaces exactly these two
roots with the TEST constructions. Their `originalSha256` pins in
`src/actual-web-source.ts` were recomputed for the new content.

## Shared adapter and legacy adoption increment — 2026-12-04

The actual Web, lifecycle and closure hosts now use the adapters owned by
`packages/features/auth/src/infrastructure/identity`. The aggregate
`@reviewrouter/features-auth/identity` barrel remains available for compatibility
and transport tests; production Web/worker construction uses focused
`@reviewrouter/features-auth/identity/*` subpaths. The R0 fixture verifies that
these focused exports resolve to the exact reviewed source owner and compiles
the same adapter code used by the production Web/worker factories. The duplicate
private `@reviewrouter/identity-integration` package has been removed. The
native deployment selections remain unchanged. The R0 actual-host job verifies
the source-built candidate archive SHA-512, downloads the exact public npm
`@agent-teams/identity-contracts@0.1.0` archive, and requires byte-for-byte
identity with the reviewed source build. It also requires the frozen PNPM
workspace install to resolve the published registry package and verifies its
version and Protobuf dependency before compiling Web/worker consumers. No local
candidate fallback is accepted. This controlled qualification does not
activate production authentication or establish Identity service runtime
production readiness.

The same actual-host job builds the worker dependency graph after the auth
feature's compiled adapters are ready, locates the compiled
`worker-identity-production.js`, and imports it under Node's `production`
export condition. The worker test-construction module dynamically loads that
compiled factory and supplies only controlled Identity/NATS peers. The worker
host process runs with Node's `production` export condition, exercising the
compiled authority, closure and delivery adapters through the existing
lifecycle, closure-reconciliation, acknowledgement and owned-shutdown cases.
Only the construction module is replaced for the fixture; the worker loop,
Prisma stores and lifecycle scheduling remain their existing owners. The Web
host is built by the existing Next production build; neither compiled artifact
selects central authentication in the checked-in native deployment.

Three additional observations require the existing native owner proof, adoption
without moving local assets, and a returning central login to that same owner.
All 30 actual-host observations, six social broker cases and the existing joint
SSO runs remain required. This increment uses producer
`6727046d621e409317a2a488fbe29d32684840a3` and joint consumer GetTok
`3cf5b613627c5e5ee793dd2871d2bd559d656252` (Git tree
`33da63ee83bb8194315d8ba2f0ead73bc28f0bff`); historical receipts below retain their
original revisions. Complete native/browser execution is recorded only by the
corresponding inspected run artifact.

## Social broker increment — 2026-12-01

The current source adds GitHub, GitLab.com and Google through the existing central
Identity/Keycloak flow. All 27 actual-host observations and six ordinary joint
SSO cases remain required. Six additional `socialBrokers` cases exercise the
real application choices, built-in Keycloak broker exchanges, explicit-new
ownership and subsequent admission to the same local owner without an SCM grant.
The existing joint owner also runs its six cases in fresh GitHub and Google
fixture profiles, using the same built applications after the ordinary run.
Each broker run requires one authorization, token exchange and profile read
for both real applications, local logout isolation and lifecycle denial.
Both applications must send the selected broker hint on their shortcut.

This section records historical controlled TEST-provider coverage only. It is
not a production GitLab enablement. The current ReviewRouter increment preserves
native GitLab behavior and provider ports but excludes production GitLab broker
registration, GitLab SCM integration, and GitLab-only account adoption.

The GitHub and Google joint profiles import one already email-verified Keycloak
account with an explicit federated binding to the controlled provider's stable
subject before startup. The imported email and subject come from the same
fixture identity used by the provider peer. Both product databases must contain
zero users, central bindings and sessions before the first browser login; the
real callbacks then create their separate local owners. GetTok still requires
verified email, and every broker keeps `trustEmail=false`. The separate native
and actual-host first-broker cases remain fresh. Joint SSO qualifies login with
an existing verified authority account, not mailbox verification or first-ever
upstream account enrollment.

The exact producer is `4ddfb9e96fb8bfd0ff88a71eb217372f7ad99bc3`; the paired
GetTok source is `126caec24d9fbb6eb9b90d1c9e8f70ac5697c70f`. Earlier receipts
retain their original revisions. New native execution and visual review remain
pending until this increment's run artifacts are inspected.

The reviewed Identity checkout owns all three provider peers. GitHub uses its
native adapter's local base/API URLs. GitLab and Google use temporary,
hostname-verified TLS peers with fixed upstream host mappings. The producer
combines their certificate and proxy settings so neither peer overwrites the
other. The browser routes only each provider's exact authorization GET to its
local peer. No external request is forwarded. Provider witnesses, source custody,
zero unexpected browser requests
and joined cleanup are mandatory. This qualifies controlled fixtures; live
provider acceptance and production activation need separate environment evidence.
Google additionally requires native signature validation and retrieval of the
fixture's public signing keys. The producer owns provider cancellation,
email-conflict and bad-signature qualification. Existing GitHub/GitLab witnesses
retain their four public counters; Google also records signing-key retrieval.

`RR_R0_SOCIAL_PROFILE` is a closed input of the disposable TEST construction:
`none`, `github`, `google`, or `github-gitlab-google`. Native production auth
does not read it. Ordinary joint SSO uses `none`; the GitHub and Google runs use
the same GetTok test with `GETTOK_NATIVE_JOINT_PROVIDER` equal to the selected
alias. The existing two-record, nine-field protocol reports
`brokerAuthentications: 1`; ordinary login retains
`credentialEntries: 1`. The auto-consenting fixture does not claim password entry.

The closed exporter retains the existing 34 image paths, including four
desktop/mobile sign-in images showing all three configured providers, and adds
four Google joint images for 38 screenshots total. Existing observations and
screenshots retain their names. OAuth values, cookies, client secrets and
temporary certificates stay out of public evidence.

## Qualification after current-main integration

The latest executed source before the namespace expansion is consumer
`2365b0d69b8e58afc6213ba306fe0eb76121397d`. Its ordinary run `46297744909`
passed all 20 phases, 25 real PostgreSQL plus three workspace unit cases,
eight closure unit cases and all 15 browser cases. The [current R3 record](../../ai-docs/deployments/2026-11-29-identity-r3-live-proof.md#latest-executed-source-consumer-2365)
retains the exact artifact, full source custody and independent verification.
The following joined-source paragraphs retain earlier `840212f1` history.
The current delivery excludes the new GitLab namespace and product-consent
candidate while retaining existing GitLab behavior. Its native auth gate requires
28 cases: 13 central-session PostgreSQL, 12 native-user PostgreSQL and three
workspace unit cases. Earlier 33-case namespace receipts keep their original
source scope; no old receipt qualifies the changed current source.

The published source baseline combines `43463c0c` with actual main
`661c8dd335893024ef21944442ca2c7f95b7c7cb`. Before the earlier four documentation
updates, the three-way donor is tree
`fb0944cb2934969ed0ed0ade8012cafee52b43c7` with 5,173 files.
The incoming shared safe-error/logger/outbox source and native merged root
lock `df33cc52bbde361129f7b5fce2119314903795b9` change the previously
qualified inputs. The owning R3 workflow has now passed on the joined commit
and its exact source/lock. Ordinary repository CI is a separate gate.

The current joined consumer is `840212f103fc304d18f84493fcf0416a6cbd118e`,
tree `ac89cd4a85a6687e00900303c01525d4c551b227`. Its separate fresh
[R3 run 46279056085 / job 141396835011](https://github.com/agent-teams-ai/identity/actions/runs/46279056085/job/141396835011),
Identity caller `1898c00bae42ac034aaa7c9b30851425cfab2926` and producer
`5b51856e8936d2f345ff1219cfde548162c8208d`, passed all 20 native phases,
28 auth cases (25 real PostgreSQL plus three workspace unit), eight closure
application cases and 15 browser cases, strict before/after Next and mandatory
cleanup. Artifact `15316714180` is 463,650 bytes, SHA-256
`192741dbeb5b4a01a4819f7d414dc50b35880178262126bf8f57bd772714d279`.
All 12 members/all 11 outputs and the complete 5,173-file consumer and 210-file
producer source trees were verified. This proves the isolated actual Next host,
not central product Web login or a published SDK. The sanitized runtime status
does not replace the owning cleanup contract with a per-child receipt.

The current R4/UI [run 46277398834](https://github.com/agent-teams-ai/identity/actions/runs/46277398834/job/141391623600)
passed all 45 fresh phases on exact `840212f1` plus input `c6d559a4`,
including 52 PostgreSQL / 40 unit cases, full owning migrations, all six
viewport/theme contexts, the 200% text witness, 18 inspected actual PNGs and
cleanup. Its closed artifact `15316259841`, SHA-256
`a01062fdb0b2d6f22921bbd91cd6821f113308bb6c18c305ed9ad54791e1b474`,
binds all six source files and complete 5,179-file source snapshots. The fixed
homepage poster was locally fulfilled once per context; zero unexpected external
requests or runtime errors occurred. The executed six-file fixture is preserved
byte-for-byte. Retained proof `14c74682` remains exact-`43463c0c` history and
was not substituted for the fresh reports on the joined baseline.

The [R4 record](../../ai-docs/deployments/2026-11-29-identity-r4-github-consent.md#current-main-integration-and-remaining-gates)
retains merge coordinates, actual evidence and historical failures. Ordinary
checks for the final integration commit remain owned by live
[PR #1039](https://github.com/777genius/review-router-ai/pull/1039/checks).
The successful hosted run clears the earlier billing interruption as a current
blocker. External provider, central product login and deployment qualification
remain outside this TEST result.

The additional [independent R3 receipt](https://api.github.com/repos/777genius/review-router-ai/git/blobs/cd0ee950521bd8513a6454943ff670c910482841)
reuses the existing archive and binds its complete source census, 20 phases,
28 auth cases, validated eight-case application summary, 15 browser cases,
cleanup and SDK/lock integrity. The
[durable R4 packet](https://api.github.com/repos/777genius/review-router-ai/git/blobs/1c57a2530d0fc0180ed9801698f45ab735531a9d)
preserves the separate current R4 and all-image review receipts.

Subsequent ordinary-CI corrections affect only the provider-accounts TEST loader,
its real public-auth bridge and the closed 175-entry migration inventory.
They preserve product code and the exact six UI files, while changing test
inputs outside the recorded native source trees. Their validation and ordinary
final-head/resulting-main gates remain separate; the successful R3/UI receipts
are not relabeled as results for those later files.

## Questions this fixture answers

- Explicit `state`, `pkce` and `nonce` checks reject actual authorization flows
  with altered state/nonce or a downgraded PKCE method. Keycloak's built-in
  NextAuth provider does not select nonce by default.
- A genuine OIDC response without an email claim can resolve a central subject,
  create a local owner and issue a database session without email lookup or a
  synthetic email identity. The TEST client's scopes omit email; this does not
  claim an upstream GitHub or GitLab account without an email was exercised.
- The public adapter's separate `createUser`, `linkAccount` and `createSession`
  calls share an auth-owned Prisma transaction controlled by the request. A real
  database failure after binding rolls back User, binding, personal workspace,
  membership and session together. The HTTP response is withheld
  until a positively adopted new local session commits.
- Repeated session reads cannot extend the original database deadline, even
  when NextAuth requests a rolling update. The original opaque cookie becomes
  unusable at that deadline. A separate live session is denied after local
  logout, preserving its local owner and original issuance facts.
- A real database logout failure produces HTTP 503 without a misleading cookie
  clear or successful signout response, even if NextAuth catches that adapter
  error internally. The unchanged live session proves that negative control.

The owning route creates options and its adapter per request. OIDC exchange and
Identity `ResolveSelf` complete before the lazy transaction begins. No provider
network call runs inside that transaction. Adapter exceptions may be swallowed
by NextAuth and converted into redirects, so a resolved handler or HTTP 302 is
insufficient evidence of a successful callback. Commit also requires this
request's newly created session, its exact opaque cookie, an allowed success
redirect, a still-live database row and the original process-local proof.
The live entry activates only after the outer transaction reports commit. If
its deadline passes during commit or response cleanup, the success response is
withheld and no live entry survives. Already committed SQL facts are retained;
this later denial does not claim a retroactive rollback.

`AdapterUser.email` requires a string in this pinned version. Only its ephemeral
presentation object uses `""` for an absent claim. PostgreSQL retains `NULL`,
email lookup is forbidden, and the public session maps the field back to `null`.
No email value identifies, links or migrates a local owner.

NextAuth's cookie expiry envelope may still roll on a session read. Acceptance
is bounded by the immutable PostgreSQL deadline and retained live proof, so replaying that original
cookie after the deadline is denied even if its browser expiry moved forward.
The fixture does not claim that the `Set-Cookie` expiry field stays unchanged.

## Auth-owned persistence

The fixture imports `@reviewrouter/features-auth/central-session` and the existing
`@reviewrouter/platform-db` factory. `CentralSessionStorePort` owns transaction
admission, local revocation and a durable closed-account fence. Its return values
are local facts, never an authenticated principal or a new proof clock origin.
The outer NextAuth adapter still owns positive cookie adoption and withholds
every successful response until the store reports commit and the same live
proof still permits delivery after request-resource cleanup.

The store distinguishes a verified explicit-new flow from an exact existing
binding. Explicit-new can create a User only when the complete central reference
is absent under the account lock. A retained or closed binding is never treated
as absence. `hasBinding` is only a routing hint: the locked transaction rechecks
the choice, so a concurrent first login conflicts instead of adopting another
owner. No request-supplied UserId, email, GitHub login or legacy ownership claim
selects a User. Existing workspace names and restricted member roles survive
subsequent logins.

`000169_central_identity_sessions` adds `CentralAccountBinding`, `AuthSession`
and `CentralClosedAccountFence` to the existing application schema. The browser
fixture applies that actual migration to a minimal prior User/workspace schema
inside its empty TEST database. It has no separate user, binding or session
tables. `r0_adapter_events` records only the pinned library's attempted rolling
updates. The migration and package are separately tracked in the
[R2 rollout record](../../ai-docs/deployments/2026-11-28-identity-r2-persistence.md).

The real PostgreSQL suite exercises competing first logins, caught adapter
errors, overlapping session issuance, a successful retained-context operation
completed during final verification, original expiry after an actual advisory
lock wait and after response preparation, local revocation, closure competing
with login, exact fence replay and additive compatibility with a native owner.
Those tests start at the already verified application boundary. They do not
claim provider authentication or a remote closure receipt. The browser cases
continue to use actual provider authentication and the public Identity service.

## TEST scope

### R3 TEST live proof and process restart

The TEST host completes public `next build --webpack` before any admission and
runs public `next start`, including after the real process restart. The pinned
Next development server invalidates server entry modules when another page is
compiled, so a route-owned proof cache cannot survive that development lifecycle.
The production server keeps the explicit process owner without a global registry
or persisted proof. Build and browser checks still use the unchanged frozen
dependencies and strict TypeScript configuration.

The outer Next host creates one explicit `LiveProofs` owner with a fresh,
nonpersisted clock-instance identifier. A real authenticated `ResolveSelf`
response goes through the public `pinConsumerSession` export from the exact
packed Identity candidate. Its logical idempotency key retains the first
request's monotonic start. The original public proof/status ceilings and the
existing 20-second local cap jointly bound acceptance; the 2-second allowance
is unchanged. Persisted dates supply additional negative ceilings.

The owner stores at most 32 entries keyed by opaque-token digest, including
inactive callback reservations. Exhaustion refuses issuance. An entry activates
only after successful outer commit; ordinary reads also require the actual R2
store's current local facts, fences and original issued tuple. Missing or
expired live entries return no session. Failed logout preserves its existing
live entry; successful committed logout removes it. Adapter completion,
transaction completion and final response delivery each recheck the same
deadline. There is no row-to-proof constructor, refreshed origin or cache
rehydration.

Two additional native cases run after the original nine browser cases and
before account closure. They stop and drain the actual owned Next process
group, start a distinct PID with the same configuration, and explicitly replay
the captured original cookie. NextAuth's clearing of its browser jar cannot
supply the negative result. Exact local session facts and the actual Identity
receipt must remain unchanged, both source deadlines must remain live, and the
observer's elapsed time since before genuine login must remain below 20 seconds
after each denial and recovery check. The source receipt must independently
provide at least 22 seconds of proof/status duration. This conservative elapsed
bound never compares absolute clocks from different processes.

| Required case                       | Witness                                                                                                                                                                       |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `process-restart-lost-origin`       | A positive original cookie is refused after an actual Next OS-process restart while its local row, source receipt and original bounded window remain live.                    |
| `fresh-login-after-process-restart` | A new genuine browser login obtains a distinct session and logical resolution for the same owner; replaying the captured old cookie still fails before its original deadline. |

These two cases passed on the exact R3 predecessor
`fad4e23bdd7e77f926557fa7b27a03cf892f4238` in
[run 46219450725](https://github.com/agent-teams-ai/identity/actions/runs/46219450725/job/141210713639),
alongside the 13 earlier browser cases, the 27-case auth gate
(24 real-PostgreSQL cases and three mocked workspace unit cases) and eight
closure application cases. That predecessor's fixture lock has Git blob
`f5c39d0ddfb809b3bfccf546825be3a71ec71ca3` and SHA-256
`d215c9d28831b5851e515811ede883fd4d3834dd98d4d5455cfd9f2a4f3d9030`.
The review corrections passed on `59ee5bfa` with the current 28-case auth
gate, eight closure application cases and all 15 browser cases in the run
recorded above. This is one TEST host's loss of a live clock; cross-replica
freshness, central-status polling, token refresh and production authentication
activation remain outside its scope.
The [R3 rollout record](../../ai-docs/deployments/2026-11-29-identity-r3-live-proof.md)
retains the exact package, lock, native receipt and remaining acceptance gates.

### Bounded R5 terminal participation candidate

The current R5 extension uses the public auth application entry
`consumeCentralClosures` and the actual R2 store. Its separately configured
terminal client can list only its own captured closure participants and report
`repair-required`. A complete page is validated before any local write. Each
fence transaction commits before the remote report. A report failure returns
no cursor; reconciliation restarts from the beginning of a later sweep. Local
ownership, workspace membership and original session facts are retained.

After the original browser cases and R3 restart checks, the fixture creates an empty browser context
and performs a new real login. It verifies that cookie and its original local
deadline are live before closing the central account through the unchanged
producer-owned lifecycle CLI. The actual disposable Identity database is
`identity_test` and the configured incarnation is `keycloak-test-v1`, as that
CLI requires. The R0 realm, consumer and ordinary provider profile stay separate.
The fixture checks the actual database name and configured public readiness
before invoking the lifecycle operation; it does not widen a producer guard.

The four cases remain acceptance requirements for every current-source run:

| Case                            | Required witness                                                                                                                                                                                                                   |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `closure-lost-report-fenced`    | Real HTTP 200 plus separate typed public repair readback and local committed fence precede downstream response loss. The consumer receives a transport failure before its RPC deadline, while the original live cookie is refused. |
| `closure-repair-reconciled`     | A newly constructed terminal adapter gets its own real workload grant, sees no pending item and reads the exact repair tuple. The retained local fence and session state are unchanged.                                            |
| `closure-replay-stable`         | Exact local replay preserves the first recording timestamp; the typed public Connect response must confirm `accepted=true` for an identical repair report. Prior revocations, User, workspace and member rows are unchanged.       |
| `closed-account-login-rejected` | A new actual browser/provider callback after closure creates no session or owner and cannot resurrect the retained account.                                                                                                        |

The fault relay leaves the upstream response body opaque. Its positive delivery
witness is the exact public repair readback, not an independently decoded ACK.
Both upstream and downstream sockets and the first terminal adapter are stopped
before reconstruction. This is an in-process composition restart. It does not
qualify a process restart, a callback already in flight before closure, retained
data erasure or a chosen retention policy. Existing R2 PostgreSQL tests separately
exercise previously accepted application facts competing with closure; stored
rows are not used to reconstruct a principal or fresh login authority here.
The corrected R5 source `38b4c6bd8d58dab7bda2349f0d5788071f03d7e2`
reported success in [native run 46211890074](https://github.com/agent-teams-ai/identity/actions/runs/46211890074),
with strict checks, the 27-case auth gate, eight application cases and all 13
browser cases. It uses historical producer
`a5cb13ddcf8208aba4aafea4cb5e42aa7fff70e6`. That result does not qualify the
new R3 producer pin, live-proof owner or restart cases.
The [R5 rollout record](../../ai-docs/deployments/2026-11-29-identity-r5-terminal-closure.md)
tracks qualification and the remaining host integration.

### Shared fixture limits

The fixture's 20-second session cap and 2-second clock allowance are deliberately
bounded TEST values. The session deadline is clipped
to the real initial Identity status and admission deadlines. It selects no
production freshness, retention, migration or recovery policy. It stores no
provider access or refresh token. The fixture applies the actual additive
migration only in an empty database named `review_router_identity_r0_test`.
The PostgreSQL tests create and remove their own uniquely named TEST databases.
Neither path migrates or writes an existing application database.

This slice does not finish R0, qualify upstream broker logins, migrate legacy
assets, implement production central lifecycle admission, or qualify an old
local cookie as fresh reauthentication. A callback that reuses an existing
local session without issuing a new one fails closed in this fixture. The auth
store preserves that measured transaction boundary; production login policy
and owner intent admission remain separate integration work. The current TEST
composition adopts the public P5 helper, but persisted dates still cannot
reconstruct its origin after a process restart. The predecessor qualification
does not certify the current review corrections. D3-A is selected; D3 proof scope/age, D4 retention/restore,
D6 legacy ownership and D8 native-session enforcement remain separate owner
decisions. Published P5 packages and complete RR qualification remain R6 gates.

## Recorded R2 qualification

[R2 native run 46205846901](https://github.com/agent-teams-ai/identity/actions/runs/46205846901)
passed on 2026-11-29 at helper commit
`df53799424fb89e052093b7f6e8e0a9e0dcef1f2`. It qualified the reviewed R2
runtime against historical Identity producer
`a5cb13ddcf8208aba4aafea4cb5e42aa7fff70e6`: native Prisma 7.9.0
generation, shared/DB/auth builds, strict TypeScript 7.0.2 and the auth layer
check passed. All 27 auth cases passed: 12 central persistence, 12 existing
user repository and three workspace membership cases, with zero pending,
skipped or todo tests. The actual NextAuth/Keycloak/PostgreSQL/Connect/Chromium
flow passed all nine named browser cases below using
`localPersistence: reviewrouter-auth-prisma`. Strict checking after Next's
generated types, owned-process cleanup and source custody also passed.

The source was the immutable 39-path candidate
`46d07795d645fe2a768e40c4ee361f24d68e9db6` over RR
`9362999df2b89cd8863144b5fbf4a5ae7244fa6b`. Its complete review manifest SHA-256
is `cc66b1e3166996a172049014ac2bc5fc8a64f83971d482f1a1e2f053bd6bff59`;
the 19-file fixture manifest SHA-256 is
`57bdabc1fcfcf3ba18849e87c3bdda11d40a59538a4773db334a71ebb32f5653`.
[Artifact 15287845861](https://github.com/agent-teams-ai/identity/actions/runs/46205846901/artifacts/15287845861)
has ZIP SHA-256
`48c913b907aef20b5724922b42e55bd99dcde85170460a94daf6ff746b55bb22`.
All 12 artifact outputs, 5,085 baseline file identities, 39 candidate inputs and
19 fixture inputs were checked against that source. The committed native lock
comes verbatim from this artifact: Git blob
`ba51816238d4cb665d77986bbf8b40baabed3604`, SHA-256
`a9a4ee2707bfc165e067872ffbbfa1d7c2e06eb997673b1e759f8ff02e450562`.

The publication candidate is stacked on the existing
[R0 PR #1038](https://github.com/777genius/review-router-ai/pull/1038), source
`c76351b71cfa011f8a0720974b99e8ee8d3d715d`, which retains R1 and the original
R0 deployment record. Publication preserves every qualified runtime, test,
configuration and workflow input; subsequent edits record this evidence and
adopt the exact native lock. This helper result does not claim an accepted-main
integration, ordinary repository gate completion or an application deployment.

The earlier failed attempts remain part of the record:

- [46204011226](https://github.com/agent-teams-ai/identity/actions/runs/46204011226),
  helper `6243a602149ba0536233f3db6ed7e8b3f40a306e`, stopped at strict auth
  compilation with TS2345/TS2339. Naming the concrete login transaction generic
  fixed inference without changing runtime behavior.
- [46204686806](https://github.com/agent-teams-ai/identity/actions/runs/46204686806),
  helper `de504080f718e7caa8c9687bf4b71f126812f9c7`, passed all 27 auth-gate cases and
  strict-before-runtime, then timed out at Next readiness before browser cases.
  The fixture now uses the owning web app's `.js` to TypeScript extension alias
  for the public DB source imports. No timeout, assertion or compiler gate was
  weakened; the succeeding run above is the actual runtime acceptance.

### Earlier R0 qualification

The original checked-in R0 fixture on `ce100ea31e10bba83923962ff2d2bbcb3252826f`
passed its [permanent native workflow 46192317417](https://github.com/777genius/review-router-ai/actions/runs/46192317417).
These original consumer and V5 runs predate the R2 storage extension. Their
source identities and results remain historical; the separate R2 evidence above
qualifies the new storage paths. Ordinary required repository gates remain
separate.

[V5 run 46190374763](https://github.com/agent-teams-ai/identity/actions/runs/46190374763)
passed on 2026-11-28, using helper commit
`1da52ce80f718faf562a288da857a2edcabd1685` and historical Identity producer
`a5cb13ddcf8208aba4aafea4cb5e42aa7fff70e6`.
The run materialized the public contracts package with the producer's native
build and `pnpm pack`, generated the fixture lock with pnpm 11.28.7, and then
installed from that frozen lock. TypeScript 7.0.2 passed before runtime startup
and again after Next generated its types. Real NextAuth, Keycloak, PostgreSQL,
Connect and Chromium completed all nine scenarios:

| Witness                               | Observed result                                                               |
| ------------------------------------- | ----------------------------------------------------------------------------- |
| `nonce-rejected`                      | Altered authorization nonce is refused without creating local owners.         |
| `state-rejected`                      | Altered authorization state is refused without creating local owners.         |
| `pkce-downgrade-rejected`             | The provider rejects a downgrade from S256 to plain.                          |
| `atomic-callback-rollback`            | A real PostgreSQL session-insert failure rolls back user and binding.         |
| `missing-email-resolved`              | A real response without email creates the binding and a live session.         |
| `existing-cookie-not-reauthenticated` | Reusing an old local session does not count as fresh local reauthentication.  |
| `absolute-session-expiry`             | Reads preserve the database deadline; the original cookie is denied after it. |
| `failed-logout-not-acknowledged`      | A real PostgreSQL logout failure returns 503 without clearing the cookie.     |
| `live-local-logout`                   | Successful logout denies the still-live original cookie.                      |

Owned-process cleanup and source custody passed. The Keycloak launcher receives
the fixture's SIGTERM and uses its documented exit code 143; acceptance also
requires a reaped leader and an empty owned process group. A pre-existing
nonzero exit, an unexpected process exit or forced termination remains a failure.

The retained GitHub artifact is `15280549427`. Its ZIP SHA-256 is
`a1ece43db2578ad669a37e7de69746a436acc434016707c3f1525eec023bab5d`;
the reviewed 18-file source manifest SHA-256 is
`013727c315bc649931ebdaa7320bf8e5e68d0efa5ad77d749e3a48770ac4aaf7`.
The original V5 native lock had SHA-256
`13e254ab3ee73956052142d3056feee0a82527173e4de224bd6e9746b8d94d24`.
The contracts tarball, provenance and lock were byte-identical across the four
native candidates. These results belong to that exact fixture qualification;
the separately generated R2 lock and its own consumer checks are recorded above.

## Permanent consumer workflow

[Identity R0 compatibility E2E](../../.github/workflows/identity-r0-e2e.yml)
checks the exact consumer commit, builds the immutable Identity producer and
installs the fixture from its committed native lock. It runs for matching pull
request and `main` changes, and exposes a reusable `source-sha` input for an
exact consumer commit. It derives the fixture manifest from checked-in source
and records all tracked inputs from both repositories before native execution.

The workflow installs the selected auth/DB workspace dependencies from the root
frozen lock, generates Prisma through the existing offline entry, builds shared,
auth and platform-db with the pinned native compiler, and checks the auth layer.
It requires all 13 named central PostgreSQL cases plus 12 PostgreSQL
user-repository cases and three mocked workspace membership unit cases:
28 mandatory auth cases (25 real PostgreSQL and three unit), with no skipped
or pending tests. The five GitLab namespace cases belong to the removed feature
and are not selected. The fixture's two local package links must resolve to the
exact checked-in auth and platform-db paths. Current-source execution remains
required; historical receipts retain their original counts and source bounds.

The focused source qualification selects 18 unit files and 611 cases: 547 catalog
cases, 18 worker cases, three user-repository cases, 21 existing GitLab cases,
nine actual-host diagnostic/configuration cases, one central-session freshness
case, three configured-broker forwarding cases, two optional-capability/immutable
configuration cases, one Next loopback-origin regression and six
GitHub consent dependency cases. It additionally requires all 15 real PostgreSQL
GitHub consent cases, including the persisted central session generation and
logout fence, alongside the 28 baseline auth cases (43 total). Native JWT
generations remain UUID v4; central consent uses the actual persisted CUID.
The pinned NATS server omits a disabled durable inactivity threshold from its
JSON response. Only absent or numeric zero is admitted. The broker setup opens
and closes the same restricted worker delivery adapter without consuming any
message. The real Web network guard still refuses every non-loopback request.
Each completed case checks its append-only log, and both actual and joint hosts
check again after process shutdown. The bounded report retains only the count
and first closed destination/transport/owner classification, never a URL,
request body, token or stack. This selection does not replace the native auth,
lifecycle PG or browser gates.
The full chain preserves all 179 main migrations and adds only Identity-owned
`000169_central_identity_sessions`, `000170_github_connection_consent` and
`000172_central_identity_lifecycle_inbox`, for 182 SQL migrations.

It then runs strict compilation before and after the browser exercise,
requires all 15 named browser scenarios and complete cleanup, and verifies source and
lock bytes again before sealing the artifact. Its bounded artifact retains the
source manifests, tool versions, PostgreSQL results, native package/provenance, lock and final
result. Private service logs, tokens and browser protocol data are not uploaded.
The ordinary consumer CI gates remain separate requirements.

## Native reproduction

The native harness accepts only the declared loopback TEST databases and owns
the Keycloak, Identity and Next processes it starts. It refuses nonempty
databases and does not truncate an existing database. Use the exact Identity
checkout above, its pinned Keycloak/JVM, and a real Chromium executable. The
permanent workflow is the executable setup reference, including the isolated
databases, verified archive downloads and source-manifest preparation. With
those prerequisites and environment variables in place, the qualification
sequence from the repository root is:

```sh
"$RR_R0_IDENTITY_PNPM" --dir "$RR_R0_IDENTITY_ROOT" install --frozen-lockfile --ignore-scripts
node scripts/identity-r0-e2e/prepare-contracts.ts
pnpm --dir scripts/local-checks/native install --ignore-workspace --frozen-lockfile --ignore-scripts
pnpm --filter review-router --filter @reviewrouter/web... --filter @reviewrouter/worker... install --frozen-lockfile --ignore-scripts
pnpm rebuild @prisma/engines prisma esbuild
pnpm db:generate:offline
node scripts/local-checks/compiler-cli.ts --native -p packages/shared/tsconfig.build.json
node scripts/local-checks/compiler-cli.ts --native -p packages/platform/db/tsconfig.build.json
node scripts/local-checks/compiler-cli.ts --native -p packages/features/auth/tsconfig.build.json
node scripts/rewrite-dist-esm-imports.mjs
pnpm --filter @reviewrouter/features-auth typecheck
node scripts/check-architecture-boundaries.mjs
AUTH_TEST_POSTGRES_ADMIN_URL=postgres://postgres:postgres@127.0.0.1:5433/postgres pnpm exec vitest run packages/features/auth/src/tests/prisma-central-session-store.postgres.test.ts packages/features/auth/src/tests/prisma-user-repository.postgres.test.ts packages/features/auth/src/tests/prisma-workspace-membership-repository.test.ts packages/features/auth/src/tests/central-adoption.postgres.test.ts
pnpm --dir scripts/identity-r0-e2e install --ignore-workspace --frozen-lockfile --ignore-scripts
pnpm --dir scripts/identity-r0-e2e run check
pnpm --dir scripts/identity-r0-e2e run e2e
pnpm --dir scripts/identity-r0-e2e run check
```

Use Node 26.11.1, consumer pnpm 11.28.7 and a separate producer pnpm 11.20.0
executable selected by `RR_R0_IDENTITY_PNPM`. The contracts preparation step
requires `RR_R0_IDENTITY_ROOT`, verifies the exact producer commit and clean
tracked inputs, and owns its declared native build and package operation. Provenance includes the
public consumer-status helper input as well as the root export and generated
contract. The existing producer-owned `prepareTestRuntime` runs after build
so the unchanged compiled lifecycle CLI resolves its declared dependencies.
Its tarball and provenance stay under `tmp/identity-r0/`. The workflow consumes
the committed native lock without regenerating it. A deliberate dependency
update must regenerate and qualify that lock with the actual native pack.
Generated bindings are consumed from the built public package; they are never
copied or edited by hand.

The runner also requires `KEYCLOAK_HOME`, `JAVA_HOME`,
`RR_R0_BROWSER_EXECUTABLE`, `RR_R0_DATABASE_URL`,
`RR_R0_IDENTITY_DATABASE_URL` and `RR_R0_KEYCLOAK_DATABASE_URL`.
The workflow supplies `RR_R0_REVIEWED_INPUTS` and its
`RR_R0_REVIEWED_INPUTS_SHA256` from the exact checked-in fixture. Every authored
fixture byte is checked before native startup and after cleanup. The committed
lock is checked separately. Next's `next-env.d.ts` and `tsconfig.tsbuildinfo`
remain generated files, and `.next/` remains a build cache; authored
`tsconfig.json` must remain unchanged. Effective strict checking runs before
and after Next. `next-env.d.ts` is retained in the native artifact, not committed
with references to a transient `.next` tree.
Their database names are respectively `review_router_identity_r0_test`,
`identity_test` and `keycloak_identity_r0_test`. The RR database requires its
existing disposable PostgreSQL 17.5 profile from the `release-authority-pg17-contract`
job in [CI](../../.github/workflows/ci.yml). The Identity and Keycloak databases
require PostgreSQL 18.7 from the exact producer's runtime manifest. These are
separate native servers; qualification does not substitute one for the other.
Credentials and browser protocol data remain private; the final bounded report
contains completed case names and source provenance, not cookies or tokens.

## Actual applications and joint browser SSO

Owner scope decision (2026-11-30): the PR/push workflow accepts only
`RR_R0_ACTUAL_HOST_SCOPE=identity` (27 actual-host observations plus six joint
cases). The 15 ordinary-lifecycle PostgreSQL cases remain mandatory. The 18
baseline, four actual Web and four joint screenshots (26 total) require visual
review. Standalone export binds the same `RR_EXPORT_ACTUAL_HOST_SCOPE=identity`;
the reusable `actual-host-scope` input also accepts only `identity`.
The old `identity-and-gitlab` profile is rejected. Its new product-consent,
provider and namespace implementation is not part of this delivery; existing
GitLab behavior is retained. Results record `gitlabProductPostgres: null`, no
GitLab product PG phase and no GitLab product OAuth qualification claim.

The dependent actual-host job directly runs the real Web/worker qualification
described in the [actual Web composition task](../../ai-docs/deployments/2026-11-29-identity-actual-web-composition.md).
Its 27 Identity observations and 15 focused ordinary-lifecycle PostgreSQL cases
remain separate from the isolated R3 compatibility result above.
The actual-host setup builds the owning Web workspace dependency graph through
Turbo before Webpack selects its production exports. The Web host itself is
built only after the reviewed TEST composition is selected.

Both the actual Web and joint browser fixtures launch the worker directly with
the pinned ReviewRouter Node executable and `--import tsx`. The worker runtime,
not the `tsx` CLI signal relay, is the owned process leader. Both fixtures
require a reaped leader and an empty process group within the existing deadline.
The joint fixture also requires the worker stop marker. An unexpected numeric
143, an earlier failure or forced termination remains a failed qualification.

Only after all 27 Identity observations pass and their processes stop does
`actual-host-ci.ts` invoke `src/joint-native.ts`. That stage reuses the exact
two selected construction modules and already-built Web app. It starts a fresh
shared Keycloak/Identity user and two real BFF clients, builds canonical GetTok
with its own pinned Node/pnpm/Go toolchains, and runs the existing Go-native BFF
startup through `TestCentralJointBrowserSSO`. One RR-owned Chromium context
visits actual RR and actual GetTok, enters provider credentials once and requires
the second application to finish real SSO.

Six joint cases require distinct cookies/local owners with the same AccountId,
local logout isolation in both directions, both real lifecycle intakes and
denial of both original sessions before their original deadlines. They do not
replace the selected preceding observations or the existing seven-case R5 exercise.
The fixed homepage poster control remains local; every other unexpected
external browser request and every page error fails qualification.

The GetTok source revision must be an exact reviewed commit containing its
joint TEST entrypoint. CI verifies all three source inventories, frozen
dependencies, one selected Go test without skips, four actual screenshots,
closed private-protocol results and joined process/database cleanup. The
`GETTOK_NATIVE_*` executable paths keep GetTok's Node 26.12.1/pnpm 12.9.1/Go
1.27.4 independent of RR's Node 26.11.1 and Playwright 1.64.1. This TEST result
does not activate production, qualify real social brokerage or select a
continuity/legacy ownership policy.

## Deferred GitLab candidate history

The new GitLab namespace and product-consent implementation and its local
provider fixture are excluded from this delivery. The earlier full profile's
35 actual-host observations, 31 images and 22 product PostgreSQL cases describe
that historical candidate, not an executable current profile or a current
completion requirement. Its recorded bootstrap failures and other receipts keep
their original source, counts and outcomes; no failed run is relabeled as passed.
Existing GitLab installation behavior remains as in main688. Current Identity
qualification does not claim new GitLab provider, multi-instance, product OAuth
or live external-provider acceptance.

The actual-host TEST preload returns an in-process HTTP 503 only for the two
exact credential-free public model catalog GETs. This exercises the existing
product fallback without sending traffic to models.dev or OpenRouter. The
fixture is explicitly enabled by its separate receipt path; dashboard admission
requires both fixed receipts. All other requests still use the unmodified
loopback-only guard, and its zero-violation requirement remains independent.
The joint run records the same fixed receipt counts. No provider sign-in, SCM,
Identity, or lifecycle transport is simulated by this fixture.
