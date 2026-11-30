# Identity R0 compatibility: repository CI rollout

- Task ID: `2026-11-28-identity-r0-compatibility`.
- Goal: retain an executable, source-bound qualification of the selected
  NextAuth adapter before the later production Identity migration.
- Affected target: Review Router repository CI and the isolated
  `scripts/identity-r0-e2e` fixture.
- Implementation scope: R0 compatibility slice of the
  [Identity and SCM plan](../plans/2026-11-26-unified-identity-and-scm-connections.md).
  [R1 #1033](https://github.com/777genius/review-router-ai/pull/1033) separately
  decouples product repository authority from the last login provider.
- Implementation reference: `aef6175ad8b8fa9abc0e1f2304682ca8e1bb5e1c`; this identifies the
  implementation, not its merge or installation.
- Dependencies: the exact TEST Identity contracts/runtime pinned by the
  [current consumer workflow](../../.github/workflows/identity-r0-e2e.yml), its
  committed native fixture lock, and the repository's ordinary required checks.
- Last updated: `2026-11-29`.

## Environment status

| Environment / target | Status    | Actual deployed version / image | Last verified (UTC) | Evidence / next step / blocker                                                                                      |
| -------------------- | --------- | ------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Repository CI        | `pending` | Main installation not verified  | Not verified        | Qualify the checked-in fixture in its ordinary PR, merge through required checks, then verify its natural main run. |

This task installs a TEST qualification in repository CI. It changes no
application provider, production Prisma schema, login default, feature flag or
credential configuration. No staging or production application rollout belongs
to this task. Production migration remains a separate R2–R6 delivery under the
linked plan. `pending` follows the [status contract](README.md#status-contract).

## Applicability and prerequisites

The [consumer workflow](../../.github/workflows/identity-r0-e2e.yml) runs on
relevant pull requests and changes on main. Its reusable entry requires an exact
40-character Review Router source SHA. It always uses the explicitly pinned
Identity producer; the caller's SHA is not relabeled as producer qualification.

The fixture uses the maintained NextAuth 4.24.15 / Next 16.4.6 public integration,
actual Connect, Chromium and separate PostgreSQL 17.5 consumer / 18.7 producer
services. Keycloak 26.8.2 and Java archives come from the pinned producer's
checksum-verified runtime manifest. This is an isolated TEST account and database
profile. Public contract exports are built and packed from the exact producer;
the pack is a TEST candidate, not evidence of a published production SDK.

The [committed native fixture lock](../../scripts/identity-r0-e2e/pnpm-lock.yaml)
belongs to the current workflow's exact producer and source. Ordinary CI installs
it with `--frozen-lockfile`; it does not regenerate the lock or overlay external
source files. The original R0 producer, lock and nine-case result are historical
evidence recorded below; they do not replace the current acceptance contract.

## Ordered rollout

1. Review the fixture, native lock and permanent workflow as one source change.
   Run the existing static/architecture gates and the new native workflow on the
   exact PR head. Preserve every required check and protection.
2. Require the current workflow's exact inputs and complete named acceptance
   set: strict TypeScript 7.0.2, all 15 browser cases, 25 real PostgreSQL cases
   (13 central-session and 12 native-user), three workspace unit cases and eight
   closure application unit cases, owned-process cleanup, strict checking after
   Next generates types, and source custody. The 28 auth cases exclude the five
   new GitLab namespace cases removed from this delivery. The earlier
   25-PostgreSQL suite, including successful-overlap rollback, passed on consumer
   `2365b0d6` in ordinary run `46297744909`; that receipt and historical 33-case
   namespace results retain their exact source scope. Current-source execution
   remains required.
3. Merge through the ordinary protected path. Observe the natural main run and
   record its exact commit, job, artifact and outcome. Do not dispatch another
   copy of an already successful exact-source run.
4. Mark repository CI `deployed` only after the main workflow demonstrates the
   same completion contract. No application deploy, migration or activation
   command is required for this CI-only increment.

See the [fixture runbook](../../scripts/identity-r0-e2e/README.md) for setup,
ownership and the named checks. Existing
[quality gates](../operations/03-quality-gates.md) remain authoritative.

## Latest executed source

The [current R3 record](2026-11-29-identity-r3-live-proof.md#latest-executed-source-consumer-2365)
records ordinary run `46297744909`, job `141455455089`, artifact `15325679462`
and durable verification blob `d86517413a6718feaec2004d02c46993878b3166`.
Consumer `2365b0d69b8e58afc6213ba306fe0eb76121397d` passed all 20 phases:
25 real PostgreSQL, three workspace unit, eight closure unit and 15 browser
cases, strict checks, mandatory cleanup and full source custody. The successful
overlap regression has executed. The original nine-case result below remains
historical; it does not replace this current receipt or a later changed source's
required checks. Natural resulting-main verification remains a separate gate.

## Verification and completion

The native workflow must report all of the following:

- reject modified nonce, modified state and a plain-PKCE downgrade;
- roll back local user, binding and session when the callback transaction fails;
- resolve a genuine OIDC response without email, preserving database NULL rather
  than inventing an email or searching for ownership by email;
- refuse to treat a callback with an existing session cookie as fresh
  authentication;
- keep the original absolute session deadline across repeated reads and reject
  the original cookie after expiry;
- report failed durable logout as failure without falsely clearing the cookie;
- revoke a live local session so the same original cookie is rejected;
- deny an explicitly replayed cookie after actual process restart while its
  original facts and proof window remain live, then accept a new genuine login;
- qualify the four terminal closure, lost-response and replay cases while
  preserving local ownership and the original proof/deadline bounds.

The admission's network calls precede the local transaction. The database and
adapter own local session admission and revocation; no product grant or native
SCM token is transferred to Identity. A successful run also verifies every
tracked blob/mode in both exact checkouts before and after execution, the
committed lock and all bounded artifact hashes. Private service logs, tokens,
cookies and raw provider responses are not published.

A test-only 20-second session and two-second skew drive the expiry case. These
values do not select production freshness or retention policy. This slice does
not qualify upstream GitHub/GitLab brokers, independent-factor enforcement,
legacy ownership migration, lost native-session delivery, production retention,
restoration objectives or the entire R0 policy inventory. The remaining choices
and R2–R6 gates stay explicit in the plan.

## Retry, partial completion, and rollback

Inspect the failed named phase and its bounded diagnostics before changing
source. Keep the failed receipt and exact source identities. Correct a specific
failure and let the ordinary new-head workflow run; do not replace a missing
runtime result with static checks, a different source or a green ancestor.

The fixture owns its child processes and drains their groups before completion.
A forced kill or surviving descendant is failure. The pinned Keycloak launcher
returns 143 after its own SIGTERM trap; that result is accepted only in the
explicit Keycloak mode after the fixture successfully sent SIGTERM to a running
process and the entire group disappeared. Premature exit 143 remains failure.

Each hosted run uses disposable TEST services and temporary directories.
Application rollback, production data restoration and schema reversal do not
apply. If the permanent CI integration must be reverted, use an ordinary
reviewed revert and retain its evidence and required repository protections.

## Related links

- [Identity implementation plan](https://github.com/agent-teams-ai/identity/blob/a5cb13ddcf8208aba4aafea4cb5e42aa7fff70e6/docs/plans/identity-service-implementation-plan.md).
- [Review Router Identity and SCM plan](../plans/2026-11-26-unified-identity-and-scm-connections.md).
- [Pre-publication native qualification](https://github.com/agent-teams-ai/identity/actions/runs/46190374763/job/141119553440).
- [Verified native artifact](https://github.com/agent-teams-ai/identity/actions/runs/46190374763/artifacts/15280549427).
- [Release process](../operations/07-environments-and-release-management.md).
- [Quality gates](../operations/03-quality-gates.md).

## Execution log

| Time (UTC) | Environment                   | Operator                      | Actual version / image                                                                                                                                     | Step and observed result                                                                                                           | Evidence                                                                                                                  | Next action                                                                             |
| ---------- | ----------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 2026-11-28 | Isolated pre-publication TEST | Owner-directed implementation | RR base `788c0f5b64057366abb72f3aad8a8fad7932e48f`; Identity `a5cb13ddcf8208aba4aafea4cb5e42aa7fff70e6`; helper `1da52ce80f718faf562a288da857a2edcabd1685` | All nine native cases, strict TypeScript before/after Next, complete cleanup and source custody passed on the reviewed V5 fixture. | Run `46190374763`, artifact `15280549427`; ZIP SHA-256 `a1ece43db2578ad669a37e7de69746a436acc434016707c3f1525eec023bab5d` | Qualify the committed fixture through the consumer workflow and ordinary repository CI. |

The original R0 receipt above used Identity
`a5cb13ddcf8208aba4aafea4cb5e42aa7fff70e6`, nine browser cases and native lock
SHA-256 `13e254ab3ee73956052142d3056feee0a82527173e4de224bd6e9746b8d94d24`.
The later [R3 predecessor receipt](2026-11-29-identity-r3-live-proof.md#execution-log)
records 15 browser, 27 auth cases (24 real PostgreSQL and three workspace unit)
and eight application cases on its own exact producer and committed lock. Those
receipts do not qualify later source; the 28-auth-case consumer `2365b0d6` has
the independent ordinary receipt above.

The pre-publication run used a sealed source overlay for qualification. The
permanent consumer workflow uses only its checked-in source and frozen lock.
Their source identities and execution modes are distinct; the older receipt
does not certify a later PR or main commit.
