# Actual Web central-auth composition: ordinary admission TEST slice

## Status and source ownership

This is an executable source candidate with 19 central Web cases, seven real
worker/lifecycle cases and one existing native Web baseline. Native formatting,
strict compilation, actual execution, route/RSC authority ownership and restart
have not run on this candidate. No environment has been activated and no
production SDK release is implied.

The initial source proposal was rebased onto RR
`739f3dd6ad7a8e239bb6396cb68d47e3d1670511`, tree
`71ac949074dba185a20a739bba040fe8511ffdc6` with 5,240 checked-in files. Its
namespace input is historical; its new GitLab fields are excluded from the
current delivery. The corrected R5
source packet `02be4b5e38def2ede9ea44a855ea16350fe01f1a` supplies lifecycle
owners, the actual worker construction and two additive schema models; the
shared public auth export is the explicit union of both increments. No earlier
R3/R4 or namespace result qualifies these changed authentication callers.

This implements the ordinary real-host increment under
[the accepted Identity/SCM plan](../plans/2026-11-26-unified-identity-and-scm-connections.md),
particularly its explicit deployment construction and adoption sequence. The
checked-in selection remains the existing native provider/JWT composition.
Central production activation still requires the reviewed production transport,
the qualified published SDK and the existing rollout decisions. A local TEST
candidate may exercise the actual application with the exact packed SDK.

The first central slice admits an existing central-to-local binding or an
explicitly chosen new local account under the existing TEST policy. An unbound
account using ordinary sign-in is refused. Email, provider login and SCM metadata
never silently attach an older local owner. This slice neither registers global
account-mutation RPCs nor implements the separate one-use owner-migration proof.
D3, PAR and TOTP remain outside the authorized work.

## One deployment construction and actual callers

`apps/web/src/auth/auth-deployment.ts` is the one selected construction input.
Its checked-in body calls `createNativeWebAuth(authOptions)`. A disposable TEST
checkout materializes a reviewed replacement that calls
`createActualWebTestAuth()`. The replacement is source-bound; there is no
environment feature flag, mutable global setter or central-to-native fallback.

The selected composition is consumed by these real owners:

| Owner                                             | Responsibility                                                                                                                |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `app/api/auth/[...nextauth]/route.ts`             | Calls the selected public NextAuth handler in the Node runtime.                                                               |
| `app/layout.tsx`                                  | Reads the selected session for the actual root/RSC presentation.                                                              |
| `src/server/dashboard-principal.ts`               | Maps the actual selected session to the one authenticated local principal and reads local ownership.                          |
| `src/server/dashboard-mutations.ts`               | Retains the existing mutation, workspace and repository permission checks and their public caller exports.                    |
| `src/server/dashboard-repository-guards.ts`       | Requires the same authenticated principal across an intervening authorization wait.                                           |
| `src/server/github-connection.ts`                 | Re-reads the selected principal for each existing consent boundary; central opaque sessions are never decoded as native JWTs. |
| `src/server/dashboard-provider-selections.ts`     | Keeps the native GitHub local-admin exception specific to native GitHub authority.                                            |
| `app/auth/signin/page.tsx` and its client buttons | Expose only the selected public sign-in capabilities and the explicit new-account choice.                                     |

The native composition captures the original verified JWT `exp` inside the
existing session callback and retains that deadline after awaits. The pinned
RSC `getServerSession` path removes public `session.expires`; that presentation
field cannot supply native authority. A focused boundary unit models the exact
expiry removal and covers original-deadline/invalid-expiry denial. It is not
described as actual framework or signature verification. The real native
Web/R4 baseline is directly executed by the new runner before central selection.
Its six contexts, 18 screenshots, 200% text check, zero unexpected requests and
real logout/cookie checks remain required. The original 32 dashboard permission
cases retain their assertions; three held-await expiry controls and the two
other existing callback-mock adaptations exercise the changed native boundary.
These unit sources have not run yet.

The native identity reconciliation result is named `NativeIdentityLinkResult`
in its existing domain owner and retains the existing native identity metadata.
`AuthenticatedPrincipal` represents an authenticated request/session. These are
phases of the same local identity owner, not parallel identity authorities. SCM
metadata is carried separately from the native login source or central binding.

The current delivery preserves existing GitLab identity behavior and removes the
new provider-instance expansion and product-consent increment. It does not add
`providerInstance` to the domain/database or `sourceInstance` to JWT/session
presentation. Native lookup retains its existing provider/external-user key and
request-scoped cache; injected transactional database readers remain uncached.

## Live authority, request work and expiry

`CentralSessionAuthorityPort` is a local application port. The TEST constructor
implements it using the already qualified public SDK and R0 live-proof owner.
Its resolver does external IO before the request opens a login transaction.

The existing auth package exposes one pure native leaf:
`@reviewrouter/features-auth/native/central-session-runtime`. The emitted file
has only type imports and a private module-lifetime owner. Its synchronous
constructor accepts one immutable configuration digest. A different digest
fails before calling another factory or replacing the retained authority. The
digest covers the authority, transport, proof policy, storage and immutable Web
configuration, including secrets as hash inputs. Secret values and the
configuration itself are never logged.

The Webpack external mapping names only this public leaf. It does not
externalize the existing extensionless auth/Prisma source graph. The selected
central build must run the existing native auth build before Next. The
Turbopack external request entry is also explicit, but its physical
`node_modules` resolution condition makes actual workspace symlink behavior a
runtime question.

Source inspection is not proof that route and RSC share one Node module owner.
The manifest must identify the actual qualified bundler/mode. A Webpack result
must not be described as a Turbopack result. Both actual selected central mode
and the ordinary native modes used by the owning fixtures must remain valid.

Each NextAuth request owns its adapter work and adoption transaction. Before a
callback succeeds, it must have the verified provider result, live proof,
permitted local binding/new-owner choice, original issued session, exact public
redirect and exactly the issued session cookie. The store verifies adoption at
commit; the live reservation activates only after the database commit succeeds.
No SQL date or row reconstructs a proof clock.

Session reads require both the current local SQL negative gates and the original
retained live proof. Dashboard and connection readers re-read the selected
central session after awaits; an earlier React cache entry or a still-valid
closure alone cannot hide a concurrent local revocation or a newer floor.
Public session `expires` is projected from the persisted original ceiling.
Neither the adapter's update method nor public NextAuth rolling presentation
extends that ceiling. The pinned library may still refresh the browser cookie's
retention date independently; retaining opaque cookie bytes does not renew the
SQL session or live proof. The actual expiry cases must establish this distinction.

Logout reads the central session without retaining an account/session row lock,
then awaits the separate consent-cancellation transaction before taking the
central session row lock for revocation. R4 principal reads occur outside its
claim/complete transactions. The R5 ordinary floor read is also a plain negative
read. This ordering avoids the newly considered cross-owner lock cycle; it does
not claim the two owners have one atomic transaction. Failure can retain an
additional consent denial, while the session response/cookie is withheld unless
the central request commits.

## Public protocol boundary

The configured provider is `identity`. The TEST profile uses no social broker
hints, so its UI offers real central OIDC sign-in without pretending to have a
GitHub/GitLab broker. A deployment may expose a broker button only for a
server-configured capability.

Ordinary sign-in and explicit-new are bound to a one-use, bounded pending entry
keyed by the public NextAuth-generated state. The public handler continues to
own CSRF, state, nonce and S256/PKCE. Duplicate or unsupported authorization query
fields are refused. A hint must equal one of the configured server values.

The exact NextAuth OAuth sign-in route forwards query parameters, rather than
form-body fields, to its authorization builder; that builder merges the query
over provider parameters. Consequently the closed query admission is required.
The runtime contract also tests forged form-body fields: they must not alter
client, scope, callback, state, nonce or PKCE. This source candidate does not
claim that those negative requests have already been executed.

## Reviewed TEST preparation

The fixture remains private and uses the native packed candidate from Identity
`5b51856e8936d2f345ff1219cfde548162c8208d`. The existing fixture package now
also declares exactly `@nats-io/transport-node@3.5.0` and
`@nats-io/jetstream@3.5.0` for the R5 owner. Their fixture lock must be generated
by the existing native package manager and reviewed before qualification;
no handwritten lock or speculative checksum is supplied. Both CI jobs install
only the resulting committed frozen lock.
The independently compared current Identity source changes only a GetTok
workflow pin and a TEST file relative to that producer; its runtime/public SDK
bytes are unchanged. This is a source compatibility reason to retain the
candidate, not a claim of a published private SDK.

The existing `identity-r0-e2e.yml` workflow retains its `native` R3 job and
adds a required dependent `actual-host` job. Its checked-in caller is:

```sh
node scripts/identity-r0-e2e/actual-host-ci.ts
```

That CI owner prepares the exact dependencies and complete source manifest,
then directly invokes the existing fixture script:

```sh
pnpm --dir scripts/identity-r0-e2e run e2e:actual-web reviewed-full-source.json <sha256>
```

The runner calls `materializeActualWebSource` internally after the native
baseline, and starts actual `apps/web` and the actual worker entry point.

It is run from the existing isolated fixture after the final reviewed candidate
has been checked out. The reviewed input has exactly `schemaVersion`, `commit`,
`tree` and `files`; every file has exactly `path`, `mode`, `gitBlobSha`,
`sha256` and `bytes`. The command verifies the complete original tracked
inventory and Git tree, exact bytes/modes and the checked-in native construction
hash. It replaces exactly `apps/web/src/auth/auth-deployment.ts` and
`apps/worker/src/worker-identity-deployment.ts` with their fixed TEST
constructions. It verifies the complete materialized inventory and writes both
inventories, both trees and both construction identities to
`tmp/identity-actual-web/source-inputs.json`. Materialization itself does not
start a server, change the index, edit a dependency lock or move a ref. Failure
restores the original construction bytes. The existing native baseline's
observed `next-env.d.ts` is restored before these two substitutions; the actual
central build's finite owning Next declaration is separately recorded in the
complete observed tree.

The authored runtime owner performs the following sequence; execution is pending:

1. Use fresh isolated PostgreSQL databases and the exact pinned Keycloak/Java/
   Identity runtime. Refuse a nonempty test database rather than truncating it.
2. Run the complete current owning RR `migrate-deploy` chain: 179 unchanged main
   migrations plus `000169_central_identity_sessions`,
   `000170_github_connection_consent` and
   `000172_central_identity_lifecycle_inbox`, for 182 SQL migrations. The small
   R3 persistence fixture is insufficient for actual Web and worker callers.
3. Derive the real isolated realm/client from the reviewed producer template,
   retaining S256 and its client policy. The Web client has the exact single
   `/api/auth/callback/identity` redirect; the old R0 client/realm flow is not
   retagged as this actual-Web test.
4. Generate TEST secrets only in owned private files/environment, with no raw
   credentials, protocol values or URLs in public artifacts.
5. Use the existing TEST environment contract for actual Web: set both Web URL
   owners to the loopback origin, use the same generated auth secret in its
   declared Next/Auth variables, and keep the existing dashboard mutation
   permission explicit. Generate only isolated token-encryption/recovery
   witnesses and SCM TEST credentials if the consent case needs them. These
   values do not select central authentication; the reviewed source construction
   does. Build the native auth package, perform the owning strict checks and start
   actual Next from `apps/web`. The decisive initial mode is the existing
   public `next build --webpack` followed by `next start` with the existing
   standard `NODE_ENV=test` process profile. The report records this explicitly;
   it is not production readiness. The current URL owner receives its runtime
   environment parameter and retains its unchanged production HTTPS/nonloopback
   checks. The worker receives the existing TEST API root
   `http://127.0.0.1:4000`; this unused public-API setting does not claim that a
   new API server is running. No validator edit, TLS proxy or arbitrary loader
   is introduced.
6. Exercise the real root/RSC, auth API and dashboard/connection consumers
   using one browser's actual cookies. Perform a real process-group restart
   with identical configuration and an otherwise unexpired SQL session.
7. Finish source custody, bounded logs, named case results, database census and
   process/database/realm cleanup. An incomplete or skipped required case is
   not a passing qualification.

The implementation is in `actual-web-native.ts`, the focused browser/protocol/
database/consent/fault owners and `actual-host-ci.ts`; it is called by the
workflow rather than left as an unused factory. After the 19 central Web cases,
a fresh real callback completes before the actual worker starts. This keeps the
positive admission deterministic while the R5 pending-floor race remains an
explicit store test. The same worker then consumes the real attached and
eligibility deliveries, including bounded ACK loss, genuine redelivery and
completed-inbox replay. No second service orchestrator or generic registry is
introduced. All 27 named observations, both source owners and cleanup must pass.
The existing R3 job requires 13 central-session and 12 native-user PostgreSQL
cases plus three workspace-unit cases (28 auth cases), eight closure-unit cases
and 15 isolated-browser cases; those do not substitute for this actual-host job.

## Mandatory actual-host cases

| Case                             | Required observation                                                                                                                                                                                                                                                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Ordinary unbound denial          | A real provider login using the ordinary choice creates no local user, binding, session or personal workspace. The response supplies no authenticated local cookie.                                                                                                                                                      |
| Explicit new owner               | The actual sign-in UI and real Keycloak/Identity callback create one new local owner, binding, personal workspace and session. No existing assets or native identity are adopted by email/login.                                                                                                                         |
| Existing bound login             | A subsequent real admission resolves the exact existing owner; no duplicate user/workspace/binding is created.                                                                                                                                                                                                           |
| Public callback controls         | Missing/wrong CSRF, state, nonce, S256 and reused callback state cannot commit or deliver authentication.                                                                                                                                                                                                                |
| Query and form override controls | Forged client/scope/redirect/PKCE fields in query are refused; the same form-body fields cannot alter server-owned authorization values. Duplicate admission/state/hint and unsupported hints cannot change the selected choice.                                                                                         |
| Route and RSC ownership          | The actual auth API, root/layout RSC, dashboard status and connection principal accept the same newly issued session while its original proof is live. No TEST-only auth endpoint supplies a substitute principal.                                                                                                       |
| Original expiry                  | Repeated actual session/RSC reads do not change the SQL deadline; public session expiry equals that deadline and becomes unusable when the original live clock expires.                                                                                                                                                  |
| Real restart                     | Stop and join the actual Next process group, start a new process with the same source/configuration, and reuse the browser's unchanged cookie while the SQL row is unexpired. Authentication is denied because the live proof was lost.                                                                                  |
| New admission after restart      | Only another actual provider/Identity admission restores login; reading SQL alone cannot do so.                                                                                                                                                                                                                          |
| SQL negative gates after waits   | Local revocation and a newer applicable lifecycle floor deny a fresh selected session/principal after an awaited owner read. The test must observe the real wait and committed denial, rather than inject a fake authenticated object.                                                                                   |
| Actual consent principal         | The real connection begin/callback owners read the central opaque session through the selected local principal and retain their existing state/owner/revision checks. The native JWT decoder is not used as central authority.                                                                                           |
| Real logout                      | The existing public signout route, real CSRF and actual browser cookie exercise consent cancellation, local session revocation and cookie delivery. A failed owner operation does not report a successful signout.                                                                                                       |
| Adapter failure containment      | A deferred real AuthSession insert failure rolls back user/binding/workspace/session creation and withholds authentication. A temporarily unavailable session-read column and a real revocation trigger failure return 503 without setting/deleting an authenticated cookie; every fixture fault is restored in finally. |
| Native compatibility             | The native construction retains current GitHub and existing GitLab behavior. New GitLab provider-instance and product-consent implementation is excluded; this Identity profile makes no new GitLab qualification claim.                                                                                                          |
| Configuration mismatch           | A different immutable runtime configuration cannot replace the process-owned live authority. No reset endpoint or global setter is introduced to make the test pass.                                                                                                                                                     |
| Capability separation            | SCM metadata cannot become sign-in authority or the native GitHub local-admin exception. Empty central broker capabilities do not fall back to native sign-in.                                                                                                                                                           |

Where the real UI reaches a provider-owned page, only the isolated reviewed
Keycloak/Identity services are allowed. Any existing controlled SCM response
must remain explicit and retain its actual begin/callback boundary and all
zero-unexpected-request assertions. It is not a fabricated central identity
proof. A screenshot or HTTP status alone does not prove session/owner adoption.

## One browser across ReviewRouter and GetTok

After all 27 Identity actual-host observations pass and their owned services
stop, the same CI owner runs a separate joint stage. Only the `identity` scope
is accepted; `identity-and-gitlab` is rejected. The joint stage reuses the reviewed
Web build and the same two selected construction modules; it does not rerun the
native R4 baseline or replace either product's authentication handlers.
The three disposable RR/Identity/Keycloak databases are reset only after a
zero-client census, then the complete current RR migration chain is applied.

The joint source binds an exact canonical GetTok commit and builds its actual
Vue assets and existing native BFF test with GetTok's own Node 26.12.1,
pnpm 12.9.1 and Go 1.27.4. The RR fixture remains on Node 26.11.1 and
Playwright 1.64.1. The same Chromium context visits both real applications;
the result does not relabel GetTok's separate Playwright 1.65.1 qualification.

One isolated Keycloak user enters credentials once. Real RR and GetTok
callbacks use distinct BFF clients, state, nonce and S256, issue different
local opaque cookies and preserve separate local owners with the same central
AccountId. Actual UI logout in each product leaves the other issued session
admitted. Subsequent sign-ins use the retained provider session rather than
another credential form.

Both final callbacks commit before intake starts. GetTok uses the existing
production subscriber behind a fixed private child-protocol barrier; RR uses
the actual worker entrypoint and retained batch. One NATS process keeps the
two consumers in separate fixed accounts and durables. The existing producer
lifecycle command performs one suspension. Both actual local inbox/status
owners must apply it, and both original cookies must be refused before their
original session deadlines. Stored issued facts are not rewritten to create
that refusal. The worker's existing TEST control withholds the first eligibility ACK; its real redelivery must then settle
through real redelivery before shutdown.

The joint runner adds six named observations and four actual screenshots.
The preceding 27-case Identity result remains separate. CI requires one selected GetTok Go test with no skip, all six
browser observations, zero unexpected requests and
page errors, complete source inventories for all three repositories, actual
owned database disposal and joined shutdown. Private child output is parsed
using closed records and never copied into public artifacts. This is ordinary
TEST SSO; external social brokers, independent continuity, production
activation and SDK publication retain their separate requirements.

## Evidence and remaining gates

The eventual public record must bind final source commit/tree/count, original
and materialized inventories, the two construction changes and separately
observed native Next declaration, root/fixture locks,
native package/dist provenance, migration identities, runtime versions, actual
bundler, complete named results and cleanup. Private logs stay private. Public
diagnostics contain only closed stage/error-class codes and reviewed owning
source locations, never access tokens, cookies, secrets, provider subjects or
raw exception text.

The corrected R5 source is an explicit prerequisite. Its ordinary
floor/inbox/status and actual worker process have their own owner tests and
seven joined runtime cases; a source draft is not R5 qualification. All private
process logs remain outside the upload. The CI owner verifies complete bounded
phase capture, exact source bytes, all required screenshots and actual zero-client
isolated-database disposal before declaring qualification. Current completion
requires 15 ordinary-lifecycle PostgreSQL cases, 27 actual-host observations,
six joint cases and 26 actual screenshots. The removed GitLab candidate's
22 product PostgreSQL cases, eight provider/product cases and five extra images
are historical scope, not current runnable gates. Results retain an explicit
`gitlabProductPostgres: null` and make no new GitLab product OAuth claim.
Retained provider failures remain failures, with their original source and
counts. The selected source qualification is 17 unit files/595 cases; it does
not replace the PG and real-browser gates. The one-use legacy owner-migration
increment retains its separate owner decision. Production transport/SDK
publication and activation require their existing decisions, rather than
invented credentials or a new authority policy.

## Pinned implementation references

- Next `16.4.6` commit
  [54b876b6](https://github.com/vercel/next.js/tree/54b876b6b161b0ecda19562eb264bec637e60d6d):
  `packages/next/src/build/handle-externals.ts`,
  `packages/next/src/build/webpack-config.ts`,
  `crates/next-core/src/next_server/resolve.rs` and
  `crates/next-core/src/next_server/context.rs`.
  The exact reviewed blobs are `af585379`, `3a56b1ba`, `0ab33332` and
  `4a1f197a` respectively. These explain the narrow externalization design;
  actual route/RSC/restart evidence remains mandatory. The exact CLI blob
  `1b6e56747591717c5d16165e6c2d2516f2ddcdb4` preserves standard TEST
  NODE_ENV; `packages/next/src/build/define-env.ts` blob
  `ac2132688aaf08feddd50abeba07ef175ba5a7db` substitutes direct
  `process.env.NODE_ENV` expressions. The reviewed URL owner instead reads the
  parameter `env.NODE_ENV`; real built-handler execution must verify that
  boundary. The native R4 baseline uses its existing development server.
- NextAuth `4.24.15`:
  `packages/next-auth/src/core/routes/signin.ts`,
  `packages/next-auth/src/core/lib/oauth/authorization-url.ts`,
  `packages/next-auth/src/next/index.ts` and the public
  React sign-in API. The existing fixture lock, public native strict gate and
  actual real-handler cases determine compatibility.
- Existing RR owners:
  `packages/features/auth/src/infrastructure/prisma/prisma-central-session-transaction.ts`,
  `prisma-github-connection-store.ts`,
  `application/use-cases/complete-github-connection.ts` and
  `scripts/identity-r0-e2e/src/{admission,live-proof,process,realm}.ts`.
