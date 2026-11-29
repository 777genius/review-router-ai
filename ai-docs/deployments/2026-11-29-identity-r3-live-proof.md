# Identity R3: TEST live proof and process restart

- Task ID: `2026-11-29-identity-r3-live-proof`.
- Goal: the existing isolated Next host retains actual public Identity proof
  authority through callback commit and session reads, and denies an old cookie
  after losing its process-local proof even while persisted facts remain live.
- Affected target: repository native qualification in
  `scripts/identity-r0-e2e`. Production Web authentication is unchanged.
- Implementation PR: [existing R2/R5 PR #1039](https://github.com/777genius/review-router-ai/pull/1039).
- Implementation reference: reviewed source
  `a7a64ea1eb0f1cc8b4e3f85aafa4da40da9bb6be`; its tree is identical to
  `459903062f0a30829953c10d51184894b8d39909`. The native fixture lock is committed.
  The review corrections below still require their own final-source qualification.
- Producer: accepted Identity commit
  `5d8a3e627780b0495a0d79952c728e2775fccd99`, built and packed through its
  declared native route. This private TEST artifact is not a published SDK.
- Dependencies: the [R0 compatibility fixture](2026-11-28-identity-r0-compatibility.md),
  [R2 persistence](2026-11-28-identity-r2-persistence.md), and unchanged
  [R5 terminal participation](2026-11-29-identity-r5-terminal-closure.md).
- Last updated: `2026-11-29`.

## Environment status

| Target        | Status    | Actual deployed version | Evidence or next step                                                                                                                                                                                  |
| ------------- | --------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Repository CI | `pending` | Not deployed            | The committed lock and predecessor receipt are recorded below. Require the new source's strict checks, 28 PostgreSQL cases, eight application cases, all 15 browser cases, cleanup and source custody. |
| staging       | `pending` | Not verified            | Excluded from this TEST-only increment; no product authentication rollout or configuration change is selected.                                                                                         |
| production    | `pending` | Not verified            | Existing authentication remains unchanged. Published SDK adoption, policy and production integration remain separate gates.                                                                            |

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
2. Use the exact native Node/pnpm toolchains to build and pack Identity 5d8 and
   generate the fixture lock. The temporary materialization job records source,
   output and archive digests; it is not an E2E or qualification PASS. Never
   hand-edit a package integrity or substitute a different producer.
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

The [native fixture lock](../../scripts/identity-r0-e2e/pnpm-lock.yaml) is committed:
Git blob `f5c39d0ddfb809b3bfccf546825be3a71ec71ca3`, SHA-256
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

The new review corrections, added 28th PostgreSQL case and ordinary repository
gates remain pending on their own final commit. That predecessor receipt is not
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

| Time (UTC)           | Target                              | Actual source                              | Step and observed result                                                                                                                               | Next action                                                                                          |
| -------------------- | ----------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| 2026-11-29 03:18 UTC | R3 predecessor native qualification | `fad4e23bdd7e77f926557fa7b27a03cf892f4238` | Run `46219450725`, job `141210713639`, artifact `15292619033`: 15 browser / 27 PostgreSQL / eight application cases, strict checks and cleanup passed. | Preserve this receipt; qualify the review corrections and 28-case suite on the final current source. |
| Pending              | R3 review corrections               | Final reviewed follow-up                   | No runtime success claimed for the overlap, deadline, cleanup or stronger closure-window corrections.                                                  | Require the exact-source native workflow and ordinary repository gates.                              |
| Not executed         | staging / production                | Not selected                               | TEST-only increment; no environment mutation.                                                                                                          | Retain existing authentication and independent release prerequisites.                                |
