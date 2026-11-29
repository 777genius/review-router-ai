# Identity R3: TEST live proof and process restart

- Task ID: `2026-11-29-identity-r3-live-proof`.
- Goal: the existing isolated Next host retains actual public Identity proof
  authority through callback commit and session reads, and denies an old cookie
  after losing its process-local proof even while persisted facts remain live.
- Affected target: repository native qualification in
  `scripts/identity-r0-e2e`. Production Web authentication is unchanged.
- Implementation PR: [existing R2/R5 PR #1039](https://github.com/777genius/review-router-ai/pull/1039).
- Implementation reference: reviewed consumer baseline
  `25d62051ca23acb5dfde99f0a07992d6d1d52e9a`, tree
  `1e5bdb10bb50c05f4461537eaffb2fc552d84f82`. Its R3 review corrections and
  the SDK update below require qualification on the final combined source.
- Producer candidate: reviewed immutable Identity commit
  `5b51856e8936d2f345ff1219cfde548162c8208d`. Its declared native build/pack
  and matching fixture-lock preparation passed and are recorded below.
  This private TEST artifact is not a published SDK or a joined-runtime receipt.
- Dependencies: the [R0 compatibility fixture](2026-11-28-identity-r0-compatibility.md),
  [R2 persistence](2026-11-28-identity-r2-persistence.md), and unchanged
  [R5 terminal participation](2026-11-29-identity-r5-terminal-closure.md).
- Last updated: `2026-11-29`.

## Environment status

| Target        | Status    | Actual deployed version | Evidence or next step                                                                                                                                                                                    |
| ------------- | --------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository CI | `pending` | Not deployed            | SDK preparation passed on `25d62051` with Identity `5b51856e`. Require the final source's strict checks, 28 PostgreSQL cases, eight application cases, all 15 browser cases, cleanup and source custody. |
| staging       | `pending` | Not verified            | Excluded from this TEST-only increment; no product authentication rollout or configuration change is selected.                                                                                           |
| production    | `pending` | Not verified            | Existing authentication remains unchanged. Published SDK adoption, policy and production integration remain separate gates.                                                                              |

The [status contract](README.md#status-contract) applies. Pending records do not
assert that an environment was inspected or changed. Source review, a packed
artifact, native qualification and deployment are distinct evidence.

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
4. Require 28 PostgreSQL cases (the retained 27 and the successful-overlap
   regression), eight application cases and all 15 browser cases, strict checks
   before/after Next, owned-process cleanup and complete source custody. Then
   satisfy the ordinary repository gates on the same final commit before merge.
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

### Candidate SDK preparation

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
preparation did not run PostgreSQL, application or browser tests. The final
28 PostgreSQL, eight application and 15 browser cases remain required on the
combined source, together with the ordinary repository gates.

The separate [R4 connections and signout visual review](2026-11-29-identity-r4-github-consent.md)
also remains pending: its 18 actual viewport/theme/state screenshots require
inspection alongside the existing interaction and cleanup checks. The R3
fixture and SDK preparation do not execute that product UI matrix.

### Historical predecessor qualification

The predecessor's [native fixture lock](https://github.com/777genius/review-router-ai/blob/fad4e23bdd7e77f926557fa7b27a03cf892f4238/scripts/identity-r0-e2e/pnpm-lock.yaml)
had Git blob `f5c39d0ddfb809b3bfccf546825be3a71ec71ca3`, SHA-256
`d215c9d28831b5851e515811ede883fd4d3834dd98d4d5455cfd9f2a4f3d9030`.
The actual checked-in predecessor
`fad4e23bdd7e77f926557fa7b27a03cf892f4238` passed all 15 browser cases,
27 PostgreSQL cases and eight application cases in
[native run 46219450725](https://github.com/agent-teams-ai/identity/actions/runs/46219450725/job/141210713639),
using Identity `5d8a3e627780b0495a0d79952c728e2775fccd99`.
Its [artifact 15292619033](https://github.com/agent-teams-ai/identity/actions/runs/46219450725/artifacts/15292619033)
retains strict checks, owned cleanup and source custody. The caller
`068571a771cea0381233201a06d9191660e44a71` pins that same RR source in both
the reusable workflow reference and `source-sha`.

Joined runtime qualification of the SDK update, new review corrections, added
28th PostgreSQL case and ordinary repository gates remains pending on the final commit. That predecessor receipt is not
relabeled as qualification of these changes. The earlier R5 source 38b4 passed in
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

| Time (UTC)           | Target                              | Actual source                              | Step and observed result                                                                                                                                                                                                 | Next action                                                                                                      |
| -------------------- | ----------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| 2026-11-29 03:18 UTC | R3 predecessor native qualification | `fad4e23bdd7e77f926557fa7b27a03cf892f4238` | Run `46219450725`, job `141210713639`, artifact `15292619033`: 15 browser / 27 PostgreSQL / eight application cases, strict checks and cleanup passed.                                                                   | Preserve this receipt; qualify the review corrections and 28-case suite on the final current source.             |
| 2026-11-29 08:29 UTC | Candidate SDK preparation           | Consumer `25d62051`; Identity `5b51856e`   | Run `46242751556`, job `141283032097`, artifact `15302353607`: all 20 native preparation phases, full auth/fixture strict and thirteen-file lint passed; package, native lock and source custody independently verified. | Adopt exact outputs, then qualify the final 28 PostgreSQL / eight application / 15 browser cases and product UI. |
| Pending              | R3 review corrections               | Final reviewed follow-up                   | No runtime success claimed for the overlap, deadline, cleanup or stronger closure-window corrections.                                                                                                                    | Require the exact-source native workflow and ordinary repository gates.                                          |
| Not executed         | staging / production                | Not selected                               | TEST-only increment; no environment mutation.                                                                                                                                                                            | Retain existing authentication and independent release prerequisites.                                            |
