# Identity R0: NextAuth adapter compatibility

This disposable compatibility fixture is part of R0 in the
[accepted Identity and SCM plan](../../ai-docs/plans/2026-11-26-unified-identity-and-scm-connections.md).
Its current R2 extension consumes auth-owned Prisma persistence through public
package exports. Production providers, cookies, principal and login defaults
remain unchanged. It uses the public NextAuth 4.24.15 API,
the existing Next 16.4.6 runtime, real Keycloak, real PostgreSQL and reviewed
Identity candidate `5b51856e8936d2f345ff1219cfde548162c8208d`.
The owning native build/pack, full auth and fixture strict checks, targeted lint
for thirteen TypeScript files and matching fixture-lock generation passed on
consumer `25d62051` in
[SDK preparation run 46242751556](https://github.com/agent-teams-ai/identity/actions/runs/46242751556/job/141283032097).
The generated lock has Git blob `9f449e98b4aececd15a05f620f7cf2a33687b7a3`.
The [R3 rollout record](../../ai-docs/deployments/2026-11-29-identity-r3-live-proof.md)
retains the exact package, lock and source-custody receipt.
The current R3 TEST extension retains the public P5 live proof in the owned
Next process. The predecessor receipt below qualifies its own source and package.
The SDK update and review corrections require all 28 PostgreSQL, eight
application and 15 browser cases on their final source; preparation alone does
not qualify those behaviors. Earlier R0/R2/R5 results remain historical.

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
alongside the 13 earlier browser cases, 27 PostgreSQL cases and eight closure
application cases. That predecessor's fixture lock has Git blob
`f5c39d0ddfb809b3bfccf546825be3a71ec71ca3` and SHA-256
`d215c9d28831b5851e515811ede883fd4d3834dd98d4d5455cfd9f2a4f3d9030`.
The new review corrections require a separate exact-source result with all
15 browser, 28 PostgreSQL and eight application cases. This is one TEST host's loss of a live clock, not cross-replica freshness,
central-status polling, token refresh or production authentication activation.
The [R3 rollout record](../../ai-docs/deployments/2026-11-29-identity-r3-live-proof.md)
tracks the new packed candidate, native lock and remaining acceptance gates.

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
with strict checks, the 27 PostgreSQL cases, eight application cases and all 13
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
check passed. All 27 PostgreSQL cases passed: 12 central persistence, 12 existing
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
  helper `de504080f718e7caa8c9687bf4b71f126812f9c7`, passed all 27 PG cases and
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
It requires all 13 named central PostgreSQL cases plus the 12 existing user
repository and three workspace membership cases: 28 total, with no skipped or
pending tests. The fixture's two local
package links must resolve to the exact checked-in auth and platform-db paths.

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
pnpm --filter review-router --filter @reviewrouter/features-auth... --filter @reviewrouter/platform-db... --filter @reviewrouter/features-github-installations... install --frozen-lockfile --ignore-scripts
pnpm rebuild @prisma/engines prisma esbuild
pnpm db:generate:offline
node scripts/local-checks/compiler-cli.ts --native -p packages/shared/tsconfig.build.json
node scripts/local-checks/compiler-cli.ts --native -p packages/platform/db/tsconfig.build.json
node scripts/local-checks/compiler-cli.ts --native -p packages/features/auth/tsconfig.build.json
node scripts/rewrite-dist-esm-imports.mjs
pnpm --filter @reviewrouter/features-auth typecheck
node scripts/check-architecture-boundaries.mjs
AUTH_TEST_POSTGRES_ADMIN_URL=postgres://postgres:postgres@127.0.0.1:5433/postgres pnpm exec vitest run packages/features/auth/src/tests/prisma-central-session-store.postgres.test.ts packages/features/auth/src/tests/prisma-user-repository.postgres.test.ts packages/features/auth/src/tests/prisma-workspace-membership-repository.test.ts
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
