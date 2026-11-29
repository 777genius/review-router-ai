# Source connections UI qualification

This TEST entry runs the actual ReviewRouter web app with its existing shell,
shared controls, fonts, light/dark themes and source-connection handlers. It is a
controlled UI qualification, separate from Identity's R3 native login experiment.

## Boundary

The initial NextAuth JWT and SCM grant are explicit fixture inputs. JWTs use the
installed public NextAuth encoder and this run's random secret. Public auth
repositories create the fixture identities; the public consent store persists
the seeded grant. The test never treats these inputs as evidence of a real
GitHub/GitLab login, provider registration or production rollout.

The browser executes real begin, callback, disconnect and successful signout
requests against unchanged app routes and PostgreSQL. Its exact same-origin
begin POST is fetched with no redirects or retries and a 30-second bound. The
actual 303 Location, client/callback, S256/state and committed intent must pass
their checks before the fixture supplies a visibly labeled cancellation-only
TEST page at that local response boundary. The external redirect is never
forwarded to Chromium; Cancel still invokes the real callback. The actual begin
response is disposed even if validation fails. No authorization code or provider
token exchange is simulated. One signout response is deliberately held and
answered with a synthetic HTTP 503; the next attempt uses the real NextAuth
CSRF/signout route, consent fence and browser cookie.

Server public Fetch/HTTP clients refuse non-loopback requests. A browser request
observer counts unexpected external attempts, including redirected requests,
without retaining their URLs. Any nonzero count fails qualification. The global
route separately aborts unexpected external initial requests; it is not a general
redirect firewall because Playwright 1.64.1 does not re-intercept redirects.
The earlier run `46253891178` timed out waiting for the controlled Cancel link
and counted 39 route-observed external attempts; their destinations were not
retained. The corrected begin boundary prevents that known external redirect
chain from leaving the local app. The known Next development version probe
remains refused and classified separately. The harness neither requires real
GitHub credentials nor changes production provider configuration.

Browser-side evaluation callbacks must be self-contained after the declared
`tsx` transform: Playwright transfers their source, not the surrounding Node
module. The Range oracle keeps its unchanged clipping comparisons inline to
avoid a module-only naming helper for a nested named predicate. A bounded
`tsx` 4.23.1 / esbuild 0.28.1 serialization control reproduced the original
missing `__name` reference in a fresh VM, checked all 11 callback sites and
preserved ten geometry-data controls plus the missing-Card guard. It used the
public Node `--import tsx` loader because the local CLI IPC socket was unavailable.
This is a serialization/VM control, not Chromium or full app qualification;
the discarded hosted error message remains unrecovered and the complete
hosted browser matrix remains required.

The menu journey uses the actual Radix accessible name supplied by its trigger.
If a failed signout leaves the modal menu open, the fixture closes it with Escape,
requires the menu to become hidden and keyboard focus to return to the trigger,
then repeats the same Tab/Enter/End interaction. It does not search hidden
controls or increase timeouts.

Failure evidence retains at most four unique frames from the five owned fixture
filenames, containing only filename and positive line/column coordinates. It
preserves the first-frame fields and omits messages, function names and URLs.
The earlier shared `tabTo` frame did not identify its caller; an already-open
menu is a source-confirmed fixture risk, not a recovered historical call trace.

Run `46264316645` retained the exact stale-tab caller: after the primary tab's
disconnect committed, the second tab's previously visible Disconnect button
could no longer be found. Its safe frames do not establish why that tab changed.
The stale-request witness now submits the original rendered form with real
Tab/Enter while its revision is current, holds only that tab's exact local POST,
then lets the primary tab commit its real disconnect. Only after the existing
revision, revocation, assets and cookie assertions pass does the fixture forward
the unchanged held request to the real owning handler. It still requires the
expired/replaced notice, unchanged revoked grant and successful page recovery.
The request body, browser headers and response remain real; no stale DOM is
manufactured. The observer and cleanup keep their existing finite bounds, and
failure cleanup aborts a request that was never released for forwarding.

Run `46266229420` observed that original stale POST and passed the primary
revision, revocation, assets and cookie checks, then timed out waiting for the
stale page's expired URL. Its retained evidence did not contain the actual stale
HTTP response or prove that forwarding completed. Release now awaits the original
route task and that same request's response within one existing 30-second bound.
A route failure propagates before the URL wait. The actual response must be HTTP
303 with the exact owning expired Location; the original URL, notice, database
and recovery assertions still follow unchanged. No request is replayed or fetched
through another client.

If that stale witness fails after release starts, its original Error keeps its
existing class and source frames. One optional closed record reports only the
forward/response stage, a known 303 result (or other), and an integer HTTP status
or null. Known results require the exact same-origin connections URL with its
single declared result; arbitrary URLs, headers, bodies and error messages never
enter the record. A correct 303 expired response is retained even if the later
browser navigation fails. The record stops applying once the stale witness passes,
so it cannot relabel a later signout failure.

Run `46268316047` retained `no-response` with a null status: continuation
completed, but the original stale request received no HTTP response. This is not
evidence of a wrong owning redirect. The discarded browser transport reason is
unknown; a development hot reload remains a hypothesis, not a recovered event.

The existing Next 16.4.6 development server compiles routes on demand and can
refresh active pages. Setup now requests the owning disconnect route with OPTIONS
after health readiness and before any browser context exists. The pinned Next
implementation automatically serves this POST-only route with HTTP 204, the exact
`Allow: OPTIONS, POST` header and an empty body without calling POST. All three
facts are checked with manual redirects and a 30-second abort bound; an unused
response body is cancelled. This is compilation readiness, not a consent or
disconnect result. The browser still submits and forwards its original held POST,
requires the actual 303 expired response, and executes every existing keyboard,
database, cookie, recovery and cleanup assertion.

Run `46270141856` passed that setup readiness and the complete original stale-POST
witness: the real 303 expired response, safe notice, unchanged revoked grant,
assets and cookie, then page recovery. It failed later at the immediate focus
assertion after End in the signout menu; this does not establish the cause of the
prior transport failure.

The pinned Radix roving-focus implementation (1.1.11) defers keyboard focus with
`setTimeout`, and its focus-scope implementation (1.1.7) likewise defers unmount
focus restoration. The journey now waits for the exact named Sign out item to
match `:focus` after the real End key, and for the exact menu trigger to match
`:focus` after both real Escape paths. The existing active-element and visible
focus assertions remain unchanged. These waits use the existing context timeout;
they do not set focus, delay for a fixed interval, change a timeout or bypass a
keyboard action. The complete six-context qualification is still required.

Run `46271696443` progressed through the synthetic signout failure, safe error
text, unchanged cookie and uncommitted logout checks. It then timed out at the
unchanged accessible Source connections heading check while capturing the
signout-error state with the menu open. The pinned Radix modal menu hides
background content from the accessibility tree. The actual focused element and
background ARIA attributes were not retained in that failure.

The error is a real global notification: the signout button calls the existing
Sonner-backed action toast, and the root layout owns its Toaster outside the
menu. The fixture now reuses its real Escape, hidden-menu and trigger-focus
checks to close the menu before capturing the page. The actual notification
title and body must still be visible after closing; if either has expired,
qualification fails. The owning ten-second toast lifetime is unchanged.
The original accessible heading, geometry, theme and error-screen checks still
run before the screenshot. The fixture then reopens the menu with the same
keyboard sequence and executes the real successful signout retry. It neither
queries hidden controls nor substitutes a synthetic error display.

## Required observations

Each of the six contexts (390, 900, 1440 pixels; light and dark) must complete:

1. Missing-grant state, usable Connect button, keyboard focus and harmless unknown
   notice key. Narrow/intermediate sessions also contain explicitly hostile-looking
   fixture display metadata, which must remain escaped text.
2. Real begin and persisted state/session-bound intent, controlled cancellation,
   actual callback and cancelled intent with the verifier removed.
3. Seeded connected state with a 39-character unbroken GitHub login. Original local
   identity, workspace, membership, installation and repository facts are stable.
4. Actual disconnect advances the retained revision. An already open second tab
   submits its original form before that commit; its held, unchanged request
   reaches the real handler after the commit and receives the safe expired/replaced
   notice. Reopening the page reads the current revision and keeps the sign-in cookie.
5. Keyboard menu opening, Escape focus return, held signout request without
   premature navigation, safe recovery from the synthetic 503 without cookie
   loss, then real retry, durable consent fence and actual cookie removal.

There are exactly 18 planned PNGs: missing, connected and signout-error states
for every viewport/theme. The actual theme, text wrapping, control bounds and
absence of viewport overflow are checked before each capture. The connected
account's real Range rectangles must fit the Card's inner content box and the
viewport; body/Card clipping cannot turn hidden text into a passing overflow
check. An additional 200% computed root text-size stress check runs at 900/light; this is explicitly
not a browser page-zoom claim. Unexpected browser runtime errors fail the run.

Screenshots must subsequently be opened and inspected by a reviewer. A passing
script sets automatedInteractionPassed only; visualInspection remains pending
until that actual review is recorded.

## Native route and prerequisites

Use the reviewed, natively materialized R4 source, its frozen lock and the exact
TEST-only source delta. Current tool inputs are Node 26.11.1, pnpm 11.28.7,
Next 16.4.6, public NextAuth 4.24.15 and Playwright Core 1.64.1/its matching
Chromium. The disposable database profile is the existing R4 image:

    postgres:17.5-bookworm@sha256:fbcea1bd13b6a882cd6caa6b58db3ae5c102efe50ec625b3e2a5cbc50db5bfe4

The owning offline Prisma prerequisite remains the actual prepared native route:
rebuild the declared Prisma/engines/esbuild packages after the frozen
ignore-scripts install, then run the owning offline generation command.
The existing `pnpm subscription-runtime:prepare` owner prerequisite also runs
after the frozen install, so the real web imports use their declared pinned
public runtime exports. No generated bindings, lock entries or migration
history are authored here.

The full owning `tsconfig.tooling.json` also includes the existing standalone
accounts-reference fixture. Before its strict compilation, install that fixture
from its own committed lock:

    pnpm --dir scripts/accounts-reference-e2e install --ignore-scripts --frozen-lockfile

Its declared inputs include TypeScript 7.0.2, PGlite 0.5.10 and PGlite Socket
0.2.13. This prerequisite supplies the fixture's actual public types.

The UI entry creates its own random `rr_r4_ui_<hex>` database on an explicitly
supplied loopback /postgres authority. Before any browser it must successfully
run the unchanged packages/platform/db/scripts/migrate-deploy.mjs across the
complete owning migration chain. Focused R4 PostgreSQL tests do not qualify this
full-chain prerequisite. Migration failure stops UI qualification; no history
pruning or alternate reduced schema is permitted.

With the environment supplied privately by the owning helper:

    IDENTITY_CONNECTIONS_UI_SOURCE_SHA=<actual R4 checkout SHA>
    IDENTITY_CONNECTIONS_UI_POSTGRES_ADMIN_URL=<owned loopback /postgres URL>
    IDENTITY_CONNECTIONS_UI_OUTPUT=<new absolute /tmp/rr-r4-ui-... directory>
    IDENTITY_CONNECTIONS_UI_CHROMIUM=<matching pinned Chromium executable>
    pnpm exec tsx scripts/provider-setup-visual/identity-connections-run.ts

The existing tsconfig.tooling glob already owns these TEST modules. Required
preflight is the actual formatter/check plus strict tooling check. The UI helper
must pin the materialized source and this closed delta, preserve complete source
inventory, and run the same strict check after Next emits native metadata.
The surrounding helper qualifies the changed R4 source with its required
52 real-PostgreSQL cases and 40 unit cases before this UI entry runs. R3 has
its separate qualification; this UI entry does not rerun the R3 suite.

## Cleanup, custody and artifacts

Migration and Next both use the existing R3 OwnedProcess process-group owner.
Migration has a real bounded 180-second completion wait; forced process cleanup
fails qualification. Browser/context work joins before app shutdown. PostgreSQL
pools close before dropping only the random owned database; absence of that exact
database is queried before success. Observer and administrative SQL waits use
finite statement/query bounds; the actual migration process retains its separate
180-second owner deadline.

The whole tracked and nonignored source census is compared before/after cleanup.
Only apps/web/next-env.d.ts is a declared native output, retained separately;
all other source bytes, file modes and symlink targets must remain identical.
The surrounding helper binds this census to the reviewed source inputs.

The public artifact allowlist is manifest.json, browser-progress.json,
source-before.json, source-after.json, next-env.d.ts and the 18 declared PNG
paths. Private migration/Next/network logs are excluded. No cookie, JWT, OAuth
state, code, grant token, raw assertion value or general error text is serialized
into public evidence. Failure diagnostics contain only an owned stage, a bounded
known error class, allowlisted source frames and the optional closed stale-response
record described above.

Preparation status: the preceding focus source reached the real failed-signout
notification in run `46271696443`, then failed before its first signout-error
capture. Native formatter and scoped lint results for this ordering correction
belong to its exact source evidence. The complete hosted tooling, migration,
browser, cleanup and screenshot qualification remains required for these bytes;
no results from different source bytes are transferred.

## Local landing poster control

The real successful signout still navigates to the actual local `/` page and
checks the deleted session cookie, durable logout fence and empty public session.
That page's existing hero declares a fixed external Mux poster before any video
play gesture. The TEST browser supplies an inert, fixed local SVG response only
for that exact source-pinned public URL: GET, image, no request body, no redirect,
and the requesting owned page's main frame at the exact local root URL.
It never fetches, continues or permits live media traffic.

The same closed predicate drives observation and interception. Each context
must observe exactly one declared poster request and complete exactly one local
fulfillment; all six contexts must produce totals of six. Route operations are
joined, duplicate/failed fulfillments fail qualification, and every other
off-origin request remains unexpected and aborted. The unchanged unexpected
request count must be zero. Public evidence adds only bounded integer counters,
not request URLs, headers, cookies, bodies or error text.

This control does not alter the production poster or qualify landing-page video,
external media service availability or external provider authentication. The
captured matrix remains the three actual `/connections` states, with the b044
closed-menu accessible heading and both real toast visibility assertions intact.

The actual separate 441 candidate completed six contexts and 18 PNGs but failed
its final unexpected-request assertion with count six. Its request URLs were
not retained. Source shows the landing poster as a concrete required external
asset; the historical six requests are not asserted to have been that asset.
The next exact run must establish the declared local fulfillment counts and
zero unexpected requests itself.

Public owning source on the selected product baseline:
`apps/web/app/page.tsx` (726e8a3223e461ea4b8613e5c856b71be5095f0a),
`home-hero.tsx` (51e132eb13746ebd4bd8316f7198e111bfc99f03),
`home-hero-video.tsx` (fbf0f5bb0bf6b61f06c4f7dac58b6c498f792111)
and `home-landing.css` (216088a5d8aa852ba0be411aef6dd41046fe04ae).
