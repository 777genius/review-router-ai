# Identity R5: bounded terminal closure participation

- Task ID: `2026-11-29-identity-r5-terminal-closure`.
- Goal: durably fence the exact closed central account before reporting only
  `repair-required`, preserving local ownership and retained assets.
- Affected targets: the existing auth package and isolated Identity qualification
  fixture. The Web authentication default and production client configuration
  do not invoke this flow.
- Implementation scope: the terminal participation portion of R5 in the
  [accepted Identity and SCM plan](../plans/2026-11-26-unified-identity-and-scm-connections.md),
  built on the [R2 store and additive migration](2026-11-28-identity-r2-persistence.md).
- Source status: delivered in [existing PR #1039](https://github.com/777genius/review-router-ai/pull/1039).
  Final-source qualification and ordinary repository gates remain required
  before selecting the package for release.
- Producer: the exact immutable TEST contracts candidate pinned by the shared
  [consumer workflow](../../.github/workflows/identity-r0-e2e.yml). The native route
  builds and packs that producer and consumes its public package. The original
  R5 receipt below used an earlier producer; no product-private Identity import
  or production dependency adoption is introduced.
- Last updated: `2026-12-12`.

## Environment status

| Target        | Status      | Actual deployed version | Evidence or next step                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------- | ----------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository CI | `pending`   | Not deployed            | Consumer `2365b0d6` passed strict, 25 real PG + 3 workspace unit + 8 closure unit + 15 browser cases, cleanup and source custody; protected merge and natural main checks remain required.                                                                                                                                                                                                                                         |
| staging       | `pending`   | Not verified            | Ordinary auth package rollout requires the R2 schema and existing release procedure; this slice does not activate a terminal worker.                                                                                                                                                                                                                                                                                               |
| production    | `installed` | RR `5fc2a884`           | Source is included in the running fleet (revision 5fc2a884, 2026-12-11); the worker runs closure participation (Keycloak client `reviewrouter-prod-terminal`); actual evidence: [adoption rollout](2026-12-04-shared-identity-adoption.md#production-rollout-2026-12-11-actual). Task-specific live verification: no terminal closure, `repair-required` report or erasure was exercised; retention settlement remains unselected. |

The [status contract](README.md#status-contract) applies. Previous R0/R2 native
results do not qualify this added flow. CI evidence and source review remain
separate from deployment and production policy.

## Latest executed source

Ordinary [R3 run 46297744909 / job 141455455089](https://github.com/777genius/review-router-ai/actions/runs/46297744909/job/141455455089)
passed all 20 phases on consumer `2365b0d69b8e58afc6213ba306fe0eb76121397d`
and the unchanged explicit producer `5b51856e8936d2f345ff1219cfde548162c8208d`.
The [full receipt](2026-11-29-identity-r3-live-proof.md#latest-executed-source-consumer-2365)
binds 25 real PostgreSQL cases, three workspace unit cases, eight closure unit
cases and 15 browser cases, including successful-overlap rollback, lost-report
reconciliation, exact replay and closed-account denial. Artifact `15325679462`
and durable verification blob `d86517413a6718feaec2004d02c46993878b3166`
retain the complete source and output custody. Strict and mandatory cleanup
passed. This executes the bounded terminal participant in the isolated host;
it does not establish an ongoing product status/inbox worker or physical erasure.
Later auth, schema or host changes need their own source-bound qualification.

## Contract and uncertainty

The application owns a narrow closure-authority port and one bounded-page use
case. All participants must match the configured authority/incarnation, strictly
increase by canonical account ID and carry positive signed-64-bit counters and
manifest version 1. The whole page and its cursor are checked before the first
local mutation. The authenticated server client mapping supplies consumer scope;
no body or browser field can choose it.

`recordClosureFence` commits the irreversible local fence and revokes retained
sessions before the use case invokes the remote `repair-required` report.
An unknown outcome returns no advanced cursor. The fence remains committed;
earlier accepted reports in a partial page also remain committed. Every later
sweep starts from an empty cursor to find lower account IDs closed since a
previous sweep. Paging is not settlement, and empty pending results are not
acknowledgements. Exact public repair readback establishes the recorded outcome;
exact replay must preserve first local timestamps and require `accepted=true`.

The TEST client has a distinct client ID and generated secret, fixed
`identity.closure:participate` scope and a per-RPC timeout no greater than the
producer's 5,000 ms limit. The application layer contains no credential,
generated message or Connect dependency. Its current outer adapter lives only
in the disposable fixture. It never reports `not-provisioned`, `erased` or
`retained-by-policy`, and does not create a fake User when no binding exists.

## Required verification

The [native fixture](../../scripts/identity-r0-e2e/README.md#bounded-r5-terminal-participation-candidate)
requires a new actual Keycloak/NextAuth login after the existing local-logout
case, then verifies a live original cookie and database deadline. It closes the
actual owned account through the producer's existing TEST CLI. That CLI keeps
its original loopback `identity_test` and `keycloak-test-v1` guards.

For the lost-response case, the relay must observe a completed upstream HTTP
200, exact typed public repair readback and the committed local fence before
discarding the downstream response without headers. A live parent context,
whole-batch duration below the report timeout and an explicit positive relay
witness distinguish response loss from an unrelated error or timeout. The
original cookie is denied before its deadline. Before and after each retained
cookie denial, the original authority receipt and a conservative observer window
also prove that the original process-local proof deadline has not elapsed.
This does not reconstruct a lost proof handle or claim that a handle evicted by
the first closed-account read is retained. Reconstruction, exact replay and a
new closed-account login preserve User, workspace, membership, prior revocation
times and original session facts.

This is one bounded in-process terminal composition restart. It does not claim
two application processes, a callback already admitted before closure, physical
product erasure, legacy migration, ongoing central-status freshness, native
provider logout coverage or complete R5/R6 qualification. R2's separate real
PostgreSQL tests retain their accepted facts/concurrency scope.

## Rollout and rollback

1. Qualify the exact reviewed source with the current native lock and existing
   repository gates. Require all 30 real PostgreSQL cases after the GitLab
   namespace expansion, three workspace unit cases, eight closure application
   unit cases and all 15 browser cases,
   including `process-restart-lost-origin` and `fresh-login-after-process-restart`.
   The overlap regression and stronger closure-window checks passed on exact
   consumer `2365b0d6`; a changed candidate must qualify its own affected paths.
2. Select the resulting auth package in an authorized ordinary release only
   after the R2 migration and current release prerequisites are satisfied.
   Record the installed source/image and environment verification here.
3. Production terminal-worker construction, credential provisioning, schedule
   ownership and operational recovery require their actual host integration.
   This increment supplies no flag, automatic worker activation or erasure job.
4. Roll back ordinary package/fixture code through the existing release path.
   Retain already committed closure fences, binding ownership, original
   revocations and authority receipts. Do not delete durable denial state to
   make an older login flow succeed.

D4 retention/restore, D6 legacy ownership, D8 provider-session enforcement and
published consumer contracts keep their existing owner boundaries. No numeric
production policy or destructive settlement is selected by this TEST slice.

## Historical qualification

The corrected R5 source `38b4c6bd8d58dab7bda2349f0d5788071f03d7e2`
passed 13 browser, 27 auth cases (24 real PostgreSQL and three workspace unit)
and eight application cases in
[run 46211890074](https://github.com/agent-teams-ai/identity/actions/runs/46211890074)
with producer `a5cb13ddcf8208aba4aafea4cb5e42aa7fff70e6`.
The later shared R3 predecessor `fad4e23bdd7e77f926557fa7b27a03cf892f4238`
passed all 15 browser cases with producer `5d8a3e627780b0495a0d79952c728e2775fccd99`
in [run 46219450725](https://github.com/agent-teams-ai/identity/actions/runs/46219450725).
The [R3 record](2026-11-29-identity-r3-live-proof.md#execution-log) retains its
committed lock and exact evidence. Neither historical receipt qualifies later
source or asserts an application deployment. The 28-auth-case consumer
`2365b0d6` has the independent ordinary receipt above.
