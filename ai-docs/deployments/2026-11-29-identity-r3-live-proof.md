# Identity R3: TEST live proof and process restart

- Task ID: `2026-11-29-identity-r3-live-proof`.
- Goal: the existing isolated Next host retains actual public Identity proof
  authority through callback commit and session reads, and denies an old cookie
  after losing its process-local proof even while persisted facts remain live.
- Affected target: repository native qualification in
  `scripts/identity-r0-e2e`. Production Web authentication is unchanged.
- Implementation PR: [existing R2/R5 PR #1039](https://github.com/777genius/review-router-ai/pull/1039).
- Historical implementation reference: qualified consumer
  `59ee5bfa3b2c9701ccc2e873aa24722577752266`, tree
  `0e5cd84bc8f8423586d187895b04b27857bf35f4`. Its R3 review corrections and
  SDK update passed the exact-source native qualification recorded below.
- Producer candidate: reviewed immutable Identity commit
  `5b51856e8936d2f345ff1219cfde548162c8208d`. Its declared native build/pack
  and matching fixture-lock preparation passed. The separate joined-runtime
  receipt below qualifies this exact consumer/producer pair; the packed TEST
  SDK remains a private qualification artifact rather than a published package.
- Dependencies: the [R0 compatibility fixture](2026-11-28-identity-r0-compatibility.md),
  [R2 persistence](2026-11-28-identity-r2-persistence.md), and unchanged
  [R5 terminal participation](2026-11-29-identity-r5-terminal-closure.md).
- Latest executed source: consumer `2365b0d69b8e58afc6213ba306fe0eb76121397d`
  with the same producer `5b51856e`; ordinary run `46297744909` passed all
  20 phases, 25 real PostgreSQL, three workspace unit, eight closure unit and
  15 browser cases, strict, mandatory cleanup and complete source custody.
  Earlier joined consumer `840212f1` retains its separate historical receipt.
- Last updated: `2026-12-12`.

## Environment status

| Target     | Status      | Actual deployed version | Evidence or next step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------- | ----------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging    | `pending`   | Not verified            | Excluded from this TEST-only increment; no product authentication rollout or configuration change is selected.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| production | `installed` | RR `5fc2a884`           | Source is included in the running fleet (revision 5fc2a884, 2026-12-11), which runs the central Identity composition with the public session pin; actual evidence: [adoption rollout](2026-12-04-shared-identity-adoption.md#production-rollout-2026-12-11-actual) (owner's real GitHub sign-in, 12 owner bindings, silent re-login; no completed GitLab sign-in, no real sign-in of the 11 migrated owners). Task-specific live verification: this increment's restart witnesses (`process-restart-lost-origin`, `fresh-login-after-process-restart`) were not exercised in production. |

The [status contract](README.md#status-contract) applies. Pending records do not
assert that an environment was inspected or changed. Source review, a packed
artifact, native qualification and deployment are distinct evidence.

## Latest executed source: consumer 2365

The ordinary [R3 run 46297744909 / job 141455455089](https://github.com/777genius/review-router-ai/actions/runs/46297744909/job/141455455089)
passed on `2026-11-29 19:27:01 UTC`, attempt 1. It qualifies consumer
`2365b0d69b8e58afc6213ba306fe0eb76121397d`, tree
`bd88ed2d4c0accdf8ca6ded2da427ce2b8954cb3` (5,230 files), and the unchanged
explicit producer `5b51856e8936d2f345ff1219cfde548162c8208d`, tree
`05c6233e6c8890dc1b8868c95735ac55772578d6` (210 files). The pull-request event
merge `7754fa282e73aa0b20911c848c05f4b5bfcf6b63` has the same consumer tree;
its parents are main `ef1d8be52b7a52ba9aef342e390a55620b8ab7df` and this
consumer. It is not a resulting-main or application-deployment receipt.

All 20 owning phases passed. The auth report contains 25 real PostgreSQL
cases (13 central-session and 12 native-owner) plus three mocked workspace
unit cases. All eight closure application unit cases and all 15 browser cases
passed, including the successful-overlap rollback witness, lost process-local
proof after restart, fresh login, terminal closure, lost report and repair
reconciliation. The overlap witness is one of the PostgreSQL cases. No case
was failed, pending, skipped or todo. Strict checks and mandatory owned-process
cleanup passed. The eight closure cases are supported by the source-validated
owning phase and summary; their raw report is not an exported artifact member.

[Artifact 15325679462](https://github.com/777genius/review-router-ai/actions/runs/46297744909/artifacts/15325679462)
is 468,184 bytes, SHA-256
`961cdad396226dc8abe7f41356eceaf8f4baed6d67c80ffafa15546672b5cc30`.
Independent verification checked the closed 12-member archive, all 11 output
digests, the complete consumer and producer trees, all 24 authored fixture
inputs, the private packed TEST SDK and the frozen native lock. Its SHA-256
remains `38aeda97e7986843ed66ab4522ee5eff6f205a64120f41f518bd24a5c661cf85`.
The [durable verification bundle](https://api.github.com/repos/777genius/review-router-ai/git/blobs/d86517413a6718feaec2004d02c46993878b3166)
is Git blob `d86517413a6718feaec2004d02c46993878b3166`, 62,895 bytes,
SHA-256 `6c0123ef2415f4d256b0242093f4903c725fad9571e163ac68f915a7cd7ceac7`.
Private authentication logs and raw provider credentials are not published.

This receipt executes the checked-in isolated Next host. The separate
[R4 receipt for the same source](2026-11-29-identity-r4-github-consent.md#latest-executed-source-consumer-2365)
qualifies actual Web connection UI with its declared native TEST session inputs.
Neither receipt proves central authentication in actual `apps/web`, a released
SDK, upstream social-provider registration or production activation. Changes
to those paths require their own source-bound qualification. Ordinary protected
merge and natural resulting-main gates remain separately required. Earlier
receipts below retain their original source and execution boundaries.

## Joined-main source qualification

This section retains the earlier `840212f1` join. The later `2365b0d6` receipt
above supersedes its applicability to current source without replacing history.

The recorded RR59 R3 pass below retains its exact consumer/producer and lock
scope. The published baseline joins `43463c0c` with main
`661c8dd335893024ef21944442ca2c7f95b7c7cb`. Its source-only three-way donor
tree is `fb0944cb2934969ed0ed0ade8012cafee52b43c7` (5,173 files), before
the earlier four documentation updates. The shared safe-error/logger/outbox changes
and native merged root lock `df33cc52bbde361129f7b5fce2119314903795b9`
required a fresh owning R3 run. That qualification has now passed on the
joined source, as recorded below. Ordinary checks for the final integration
commit remain separately owned by live PR #1039.

That earlier joined consumer is `840212f103fc304d18f84493fcf0416a6cbd118e`, tree
`ac89cd4a85a6687e00900303c01525d4c551b227`. Its fresh owning
[run 46279056085 / job 141396835011](https://github.com/agent-teams-ai/identity/actions/runs/46279056085/job/141396835011)
passed through Identity caller `1898c00bae42ac034aaa7c9b30851425cfab2926`.

| Boundary                        | Fresh joined-source evidence                                                                                                                                                                        |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Consumer inventory              | 5,173 files, tree `ac89cd4a85a6687e00900303c01525d4c551b227`                                                                                                                                        |
| Producer                        | `5b51856e8936d2f345ff1219cfde548162c8208d`, 210 files, tree `05c6233e6c8890dc1b8868c95735ac55772578d6`                                                                                              |
| Reviewed inputs / source inputs | SHA-256 `b33e303f932e2a6a07800c7954d9323d1bcc23a75aeb496f10ac4a3a94a00ca4` / `7253d4391444080543b0079066c2810db73291ac36e8dbfe7e12c321910da9d2`                                                     |
| Packed TEST SDK                 | 17,211 bytes, SHA-256 `54461bc6c81fe4ecfdcaf608054edfe1cb64d035e171d167f93ca829b80e392a`                                                                                                            |
| Native fixture lock             | SHA-256 `38aeda97e7986843ed66ab4522ee5eff6f205a64120f41f518bd24a5c661cf85`                                                                                                                          |
| Artifact                        | [15316714180](https://github.com/agent-teams-ai/identity/actions/runs/46279056085/artifacts/15316714180), 463,650 bytes; SHA-256 `192741dbeb5b4a01a4819f7d414dc50b35880178262126bf8f57bd772714d279` |

All 20 native phases exited zero. All 28 auth cases passed: 13 central-session
persistence and 12 native-owner cases use real PostgreSQL; the remaining three
workspace membership cases use mocked delegates. All eight closure application
cases and all 15 actual NextAuth/Keycloak/PostgreSQL/Connect/Chromium browser
cases passed, including process restart, new login and closure reconciliation.
Strict checks before runtime and after Next-generated types passed. Independent
review verified all 12 archive members, all 11 output hashes and the complete
consumer/producer Git trees. The successful owning browser gate includes its
mandatory cleanup; its sanitized `identityR0: passed` status is not a separate
per-child teardown ledger. The detailed cleanup authority boundary described
below remains unchanged.

An additional independent archive review reused the already downloaded ZIP
and verified the exact 5,173-file consumer, 210-file producer, 24 fixture inputs,
all output hashes, the frozen lock and SDK integrity. Its
[durable receipt](https://api.github.com/repos/777genius/review-router-ai/git/blobs/cd0ee950521bd8513a6454943ff670c910482841)
is Git blob `cd0ee950521bd8513a6454943ff670c910482841`, 19,200 bytes,
SHA-256 `88a10587f4c6696330f604f9518d0ee2df3b09be2e000d5ac871892dfe70d9d9`.
The 28 named auth cases are retained in the exported report. The eight application
cases are supported by the successful owning phase and its validated summary;
their raw JSON report was not exported. No new download or test run was needed.

This freshly executes the checked-in isolated Next host on the joined source
and native merged root lock. It does not activate central sign-in in production
Web or publish the packed TEST SDK. Earlier RR59 and predecessor receipts
remain historical evidence for their exact original inputs.

The separate [R4 run 46277398834](https://github.com/agent-teams-ai/identity/actions/runs/46277398834/job/141391623600)
passed all 45 fresh phases on exact `840212f1` plus the frozen six-file UI
input `c6d559a4`: 52 PostgreSQL / 40 unit cases, the full six-context browser
matrix, 200% text witness, 18 inspected PNGs, full migrations and cleanup.
Artifact `15316259841` has SHA-256
`a01062fdb0b2d6f22921bbd91cd6821f113308bb6c18c305ed9ad54791e1b474`.
It observed six locally fulfilled fixed-poster requests, with zero unexpected
external requests and runtime errors. That workflow did not run R3. The
exact-`43463c0c` proof `14c74682` remains historical; fresh joined-source
reports, rather than the old retained proof, establish the R4 result.

The executed six-file fixture is preserved byte-for-byte in this integration.
Ordinary checks for the final commit are owned by the live
[PR #1039 checks](https://github.com/777genius/review-router-ai/pull/1039/checks).
The [R4 integration record](2026-11-29-identity-r4-github-consent.md#current-main-integration-and-remaining-gates)
preserves merge/lock coordinates and scope. Hosted execution has resumed; the
earlier billing interruption is historical. No product central-auth activation
or environment deployment is included.

## Applicability and authority boundary

The exact public `pinConsumerSession` export owns proof/profile, source cutoff
and monotonic deadline validation. The TEST host supplies its already declared
20-second local session cap, 2-second uncertainty and unchanged provider-session
policy. Each logical ResolveSelf operation has one idempotency key and original
monotonic start; only its actual authenticated response can establish a live
pin. Persisted dates remain additional negative ceilings.

An explicit Next-host owner holds at most 32 opaque-token-digest entries.
Callback reservations count toward that bound and activate only after the outer
R2 login transaction reports commit. Exhaustion or missing/expired live state
fails closed. Reads also require current local R2 facts and fences. Failed
logout preserves its live entry; a successful committed logout removes it.
The same original monotonic deadline and the unchanged persisted `expiresAt`
ceiling are rechecked after adapter awaits, commit and request-resource cleanup
before response delivery. A failed request cleanup discards only that request's
undelivered reservation. A late expiry can withhold success after SQL committed;
that does not undo or relabel the committed facts.

The R2 store's final verification records whether any caller operation started
during its own read. A completed successful overlap poisons adoption just as an
in-flight or failed operation does. The new real PostgreSQL witness holds the
completed verification lookup, finishes a retained-context revocation, then
requires rollback of the original owner, binding, workspace and session.

The fixed cache is private to the owning process. It stores no provider token
and offers no persistence, row-to-pin reconstruction, clock injection or refresh
route. The actual R2 store remains the only owner of binding/session rows and
durable closure fences. This task adds no schema, grant, production flag,
central-status poller or new application authentication framework.

## Ordered qualification and rollout

1. Preserve the corrected base's producer-owned test-runtime preparation and
   compiled lifecycle CLI. Capture all 24 authored fixture files, the exact
   candidate source, both repositories' immutable inputs and the producer's
   public guard source digest.
2. Use the exact native Node/pnpm toolchains to build and pack the producer
   candidate above and generate the fixture lock. The preparation must retain
   complete source custody, verify the actual archive and installed public files,
   and pass the auth/fixture strict checks and targeted lint for the thirteen
   changed R3 TypeScript files. It records its own source, output and archive
   digests; it does not run the PostgreSQL, application or browser cases.
   Never hand-edit a package integrity or substitute a different producer.
3. Review the generated lock and pack/provenance, adopt those exact bytes in the
   existing PR, and run its permanent current-source workflow. Keep the ordinary
   frozen-install gate unchanged.
4. Require all 33 auth cases after the GitLab namespace expansion: 13 central
   persistence and 17 native-owner cases use real PostgreSQL; three workspace
   cases use mocked delegates. The five added cases need their own execution;
   the earlier consumer `2365b0d6` receipt remains a 28-auth-case result. Retain the
   eight closure application cases and all 15 browser cases, strict checks
   before/after Next, owned-process cleanup and complete source custody. The
   earlier 28-auth-case gate passed on the source recorded below; the expanded
   gate remains pending. Ordinary repository gates remain separate requirements
   before merge.
5. The fixture changes only the repository TEST target. The accompanying R2 auth
   store correction follows the existing R2 ordinary package rollout record and
   does not activate a Web authentication provider. Later product activation must meet
   the accepted R3/R6 plan and the existing release procedure, with published
   consumer artifacts and actual environment evidence.

## Verification and completion

The restart witness first obtains a genuine browser login and proves its
original cookie works. It captures the exact local session and actual Identity
receipt, then stops and drains the owned Next OS-process group and starts a
different PID with identical configuration. Identity, Keycloak and both
databases retain their original state.

- `process-restart-lost-origin`: explicitly replay the captured original cookie
  after restart and require an absent public session while the unchanged local
  row and original source proof/status deadlines remain live.
- `fresh-login-after-process-restart`: an empty browser context performs a new
  real login, gets a different opaque session and logical resolution for the
  same owner, and leaves the captured old cookie denied.

For both cases, the source receipt must provide at least 22 seconds of
proof/status duration, and observer elapsed time measured from before the
original login must stay below 20 seconds after every denial and recovery
assertion. This conservative bound proves the original local window remains
live without comparing absolute monotonic clocks from separate processes.
NextAuth's later cookie clearing cannot supply the negative witness because
the test explicitly replays the saved cookie.

### Current R3 native qualification

The [R3 job 141290213755 in run 46245053148](https://github.com/agent-teams-ai/identity/actions/runs/46245053148/job/141290213755)
passed at `2026-11-29 09:01 UTC` on consumer
`59ee5bfa3b2c9701ccc2e873aa24722577752266` and Identity
`5b51856e8936d2f345ff1219cfde548162c8208d`.
The caller `db8fc68814fbe0e4d5a01cc18db2bebddb7beeef` selects this same
RR source in both its reusable-workflow reference and source input.
All 20 native phases returned zero. The actual browser phase took 78,498 ms.

| Evidence                 | Actual result                                                                                                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mandatory auth gate      | All 28 passed, zero pending/todo/skipped: 13 central persistence and 12 native-owner cases use real PostgreSQL; three workspace membership cases use mocked Prisma delegates |
| Closure application gate | All eight passed; the owning workflow checks its actual JSON report for eight passed assertions and zero pending/todo before retaining the summary                           |
| Browser gate             | All 15 named NextAuth/Keycloak/PostgreSQL/Connect/Chromium cases passed, including process restart and lost closure response/reconciliation                                  |
| Strict and architecture  | Auth strict, auth layer boundaries, fixture strict before runtime and strict after Next-generated types passed                                                               |
| Source custody           | All 5,162 consumer and 210 producer records, modes and Git trees verified; all 24 fixture files unchanged                                                                    |
| Evidence archive         | 462,691 bytes; SHA-256 `91252e3d3a332b8b87945e8c78154d4071c5e79b59e390b7024301efd760bc1f`; closed set of 12 files with all 11 declared output hashes verified                |

[Artifact 15303543517](https://github.com/agent-teams-ai/identity/actions/runs/46245053148/artifacts/15303543517)
contains the exact auth report and native results. The successful-overlap
case, `rolls back a successful adapter operation completed during final verification`,
passed against real PostgreSQL. Its observed query barrier and completed
retained-context operation therefore qualify the store's rollback behavior.

The phase label `auth-postgres` names a mixed 28-case gate. The three
[workspace membership cases](https://github.com/777genius/review-router-ai/blob/59ee5bfa3b2c9701ccc2e873aa24722577752266/packages/features/auth/src/tests/prisma-workspace-membership-repository.test.ts)
construct `vi.fn()` delegates
and a callback-only fake transaction; they are unit evidence. All 28 remain
mandatory. The separate eight-case closure JSON report is checked during the
run; this archive retains its checked summary rather than a second raw report.

Cleanup is part of the native success gate. The runner awaits browser closure,
reverse-order owned process stops, pool termination and temporary realm-file
removal; any rejected cleanup or aborted parent prevents success. Each process
stop requires the leader's close event and an absent owned process group.
Forced termination fails the gate. The final source-custody check also precedes
publication of `native-result.json`.
The retained `safeNativeStatuses` contains only
`[{"identityR0":"passed"}]`; it is a sanitized summary, not per-child positive
shutdown telemetry. Private service logs are excluded from the closed archive.

The actual SDK tarball and eleven-input provenance match the preparation
receipt below byte-for-byte. Its nine packed `dist` files are unchanged;
the current runtime also checks the three critical installed public files.
The checked-in fixture lock remains
`9f449e98b4aececd15a05f620f7cf2a33687b7a3`, SHA-256
`38aeda97e7986843ed66ab4522ee5eff6f205a64120f41f518bd24a5c661cf85`.
No integrity was rewritten during this joined run.

This receipt qualifies the R3 job only. The shared run's R4/UI job failed its
separate qualification before completing the product browser matrix; it has no
success claim here. Ordinary repository gates, external provider registration
and environment deployment also remain outside this result.

### SDK preparation

[Native run 46242751556](https://github.com/agent-teams-ai/identity/actions/runs/46242751556/job/141283032097)
passed all 20 preparation phases on consumer
`25d62051ca23acb5dfde99f0a07992d6d1d52e9a` and Identity
`5b51856e8936d2f345ff1219cfde548162c8208d`. The caller was
`97f1f13a7d363d5404cb728a940dfa2f15b579c4`; its
[artifact 15302353607](https://github.com/agent-teams-ai/identity/actions/runs/46242751556/artifacts/15302353607)
contains the actual producer build/pack, full auth and fixture strict checks,
targeted lint for all thirteen changed TypeScript files, and native fixture-lock
generation followed by frozen installation. Every command returned zero with
complete bounded capture and drained owned process groups.

Independent archive verification matched all ten closed files, all 5,160
consumer source records and all 210 producer records. Only the two declared
producer pins and the native fixture lock changed; the other 5,157 consumer
files and every producer file stayed exact. The nine packed `dist` files match
the executed producer-build and frozen-installed SDK equality record.
The lock differs from the preceding lock only in its one SDK archive integrity.

| Output                   | Verified identity                                                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Native SDK archive       | 17,211 bytes; SHA-256 `54461bc6c81fe4ecfdcaf608054edfe1cb64d035e171d167f93ca829b80e392a`                                        |
| Package provenance       | SHA-256 `4ac23f9c686defb2b9dc70ca6ffa1e355b9045c2df710650f90fb8b6d4368d2a`; eleven immutable producer input digests             |
| Native fixture lock      | Git blob `9f449e98b4aececd15a05f620f7cf2a33687b7a3`; SHA-256 `38aeda97e7986843ed66ab4522ee5eff6f205a64120f41f518bd24a5c661cf85` |
| Materialized source tree | `c309bef5a392e1372684ffc954cadb607e7e1a15`, before this documentation update or later source changes                            |
| Evidence ZIP             | 912,822 bytes; SHA-256 `cb476821943e5ea25df92ef67a594a755f43395c7f9281a0725e683d28a3eaf5`                                       |

The earlier `224241d2` preparation
[run 46239993538](https://github.com/agent-teams-ai/identity/actions/runs/46239993538/job/141274387355)
stopped at auth typecheck: Prisma's query-extended transaction did not fit the
original overloaded host type. The corrected `25d62051` source preserves the
actual query-extension race witness and now passes full auth typecheck.

Adopt only the independently verified returned source and lock bytes. This
preparation did not run PostgreSQL, application or browser tests. Those
behaviors were subsequently qualified by the distinct `59ee5bfa` R3 native
run above; ordinary repository gates remain independently required.

The separate [R4 connections and signout visual review](2026-11-29-identity-r4-github-consent.md)
has a separate historical RR59 source receipt: run `46251107938` passed all
52 PostgreSQL and 40 unit cases, full owning migrations and cleanup on
`59ee5bfa`. Its browser error assertion stopped before the first screenshot.
UI run `46253891178` retained those exact source results and passed 37 fresh
phases before timing out at the controlled consent redirect. One actual
missing/390/light PNG was inspected; no completed context or connected/200% text
witness was claimed. After the fixture correction, run `46256873158` passed
37 fresh phases with zero external browser requests and runtime errors, then
failed the viewport-overflow assertion before the connected screenshot. Its
fixed source order places the failure after the real decline flow, but numeric
geometry and a completed context were not retained.

The subsequent product commit `43463c0c1fad3f4435fb5df777f8e27146f65081`
adds only paragraph wrapping. Fresh run `46258379066` passed all 52 PG /
40 unit cases, owning static/strict gates, full migrations, cleanup and source
custody on that exact source. Its browser attempt failed inside the text-geometry
`evaluate()` callback before clipping assertions: zero external requests or
runtime errors, one inspected missing/390/light image, no completed context.
The six reviewed UI files were unchanged in metadata-only envelope `cef0ec44`;
RR59 results were not relabeled as passes for this new source. Later run
`46264316645` retained the exact current-source 92 cases, passed 37 of 38 executed
fresh phases, and identified a missing second-tab Disconnect target after the
first real disconnect and its database/session assertions. Its two PNGs match
the already inspected missing/connected 390/light images; runtime errors and
external requests were zero. The DOM/navigation cause was not retained.
The separate `46263975478` compact-manifest failure preceded native/browser
execution and added no UI result. The original-request hold then reached release
in run `46266229420`, but its expected expired-URL/default-load wait timed out
without retaining the actual response or cause. Run `46268316047` added a direct
observation of that same Request and retained `no-response` with null status
before the later page-load check. Each attempt passed 37 of 38 executed fresh
phases, retained the same two PNGs with zero external/runtime errors, and kept the
exact source's 52 PostgreSQL / 40 unit proof plus successful migrations/cleanup.
The transport/HMR reason was not retained. Run `46270141856` used the
pre-browser OPTIONS readiness input `2ff77faa`. Source order shows the real
original-POST 303/expired and stale-tab recovery checks passed before the
immediate End-key Sign out focus assertion failed at journey line 603.
Of 38 executed fresh phases, 37 passed; `actual-ui` failed after 26,028 ms.
The closed 14-file archive/all 13 outputs, both source snapshots, retained
92 source cases, migrations and cleanup were independently verified.
The same two PNGs and zero completed contexts do not qualify the full
six-context/18-image matrix or 200% text witness. This does not recover the
earlier transport cause. The [R4 record](2026-11-29-identity-r4-github-consent.md#pre-browser-route-readiness-completed-attempt-and-remaining-focus-check)
retains the exact artifact and safe frames. The subsequent run `46271696443`
passed the focus and synthetic signout-failure/cookie/SQL checks, then timed
out waiting for the page heading while the reopened signout menu was active,
before the error-state screenshot. Its 38 fresh phases include 37 passes and
a 58,541 ms `actual-ui` failure; the closed 14/all 13 archive, source custody,
retained 92 cases, migrations and cleanup were verified. Two PNGs and zero
completed contexts did not qualify the full UI matrix in that attempt. The
later current-source pass is recorded separately above. The R3 fixture and
SDK preparation do not execute or rerun that product UI matrix.

### Historical predecessor qualification

The predecessor's [native fixture lock](https://github.com/777genius/review-router-ai/blob/fad4e23bdd7e77f926557fa7b27a03cf892f4238/scripts/identity-r0-e2e/pnpm-lock.yaml)
had Git blob `f5c39d0ddfb809b3bfccf546825be3a71ec71ca3`, SHA-256
`d215c9d28831b5851e515811ede883fd4d3834dd98d4d5455cfd9f2a4f3d9030`.
The actual checked-in predecessor
`fad4e23bdd7e77f926557fa7b27a03cf892f4238` passed all 15 browser cases,
the 27-case auth gate (24 real-PostgreSQL cases and three mocked workspace unit
cases), and eight closure application cases in
[native run 46219450725](https://github.com/agent-teams-ai/identity/actions/runs/46219450725/job/141210713639),
using Identity `5d8a3e627780b0495a0d79952c728e2775fccd99`.
The [predecessor workflow](https://github.com/777genius/review-router-ai/blob/fad4e23bdd7e77f926557fa7b27a03cf892f4238/.github/workflows/identity-r0-e2e.yml)
requires twelve central and twelve native-owner PostgreSQL cases plus the same
three mocked workspace cases.
Its [artifact 15292619033](https://github.com/agent-teams-ai/identity/actions/runs/46219450725/artifacts/15292619033)
retains strict checks, owned cleanup and source custody. The caller
`068571a771cea0381233201a06d9191660e44a71` pins that same RR source in both
the reusable workflow reference and `source-sha`.

The current SDK update, review corrections and added successful-overlap case
have their own `59ee5bfa` native receipt above. The predecessor remains evidence
for its own source and 27-case auth gate; ordinary repository gates are
separate from both native receipts. The earlier R5 source 38b4 passed in
[native run 46211890074](https://github.com/agent-teams-ai/identity/actions/runs/46211890074)
with historical producer `a5cb13ddcf8208aba4aafea4cb5e42aa7fff70e6`.
Its 13 browser cases do not qualify the new pin/cache/process-restart behavior
or the changed producer package. No cross-replica freshness, production central
login, upstream broker, retention/restore or complete R3/R6 result is claimed.

## Retry, partial completion, and rollback

Retain failed materialization or qualification evidence and fix only a concrete
source failure before a new run. A package artifact alone does not authorize
merge or deployment. Preserve the exact original source, lock and producer
provenance across any correction.

Revert the TEST code and its matching native lock together through the existing
repository process if necessary. Do not delete retained R2 bindings, sessions,
revocations or closure fences to make an older cookie succeed. This task
introduces no database migration or product rollback command.

## Related links

- [Accepted Identity and SCM plan](../plans/2026-11-26-unified-identity-and-scm-connections.md).
- [Auth provider boundary](../architecture/30-auth-provider-boundary.md).
- [Native fixture and permanent workflow](../../scripts/identity-r0-e2e/README.md).
- [Release process](../operations/07-environments-and-release-management.md).
- [Quality gates](../operations/03-quality-gates.md).

## Execution log

| Time (UTC)           | Target                                        | Actual source                                        | Step and observed result                                                                                                                                                                                                                                         | Next action                                                                                        |
| -------------------- | --------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 2026-11-29 03:18 UTC | R3 predecessor native qualification           | `fad4e23bdd7e77f926557fa7b27a03cf892f4238`           | Run `46219450725`, job `141210713639`, artifact `15292619033`: 15 browser / 27 auth cases (24 real PostgreSQL + three workspace unit) / eight application cases, strict and cleanup passed.                                                                      | Preserve this historical receipt and its original source scope.                                    |
| 2026-11-29 08:29 UTC | SDK preparation                               | Consumer `25d62051`; Identity `5b51856e`             | Run `46242751556`, job `141283032097`, artifact `15302353607`: 20 phases, full auth/fixture strict and thirteen-file lint passed; package, native lock and source custody independently verified.                                                                | Exact outputs were adopted in `59ee5bfa`; retain the preparation receipt separately.               |
| 2026-11-29 09:01 UTC | Historical RR59 R3 native qualification       | `59ee5bfa3b2c9701ccc2e873aa24722577752266`           | Run `46245053148`, job `141290213755`, artifact `15303543517`: 20 phases; 28 auth cases (25 real PostgreSQL + three workspace unit), eight application and 15 browser cases; strict, mandatory cleanup and source custody passed.                                | Preserve exact evidence; complete ordinary repository gates and separate R4 browser qualification. |
| Not executed         | staging / production                          | Not selected                                         | TEST-only increment; no environment mutation.                                                                                                                                                                                                                    | Retain existing authentication and independent release prerequisites.                              |
| 2026-11-29           | Current joined-source R3 native qualification | `840212f1` / Identity `5b51856e` / caller `1898c00b` | Run `46279056085`, job `141396835011`, artifact `15316714180`: all 20 phases, 28 auth cases (25 real PostgreSQL + three workspace unit), eight application and 15 browser cases, strict, mandatory cleanup and complete consumer/producer source custody passed. | Preserve this exact receipt; ordinary final PR checks and deployment remain separate.              |
