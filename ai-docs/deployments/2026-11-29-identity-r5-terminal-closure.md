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
- Source status: isolated candidate based on reviewed R2 V5 input
  `46d07795d645fe2a768e40c4ee361f24d68e9db6`. Record its final implementation
  commit and executed qualification before selecting it for release.
- Producer: immutable TEST contracts candidate
  `a5cb13ddcf8208aba4aafea4cb5e42aa7fff70e6`; the native route builds and packs
  that producer and consumes its public package. No product-private Identity
  import or production dependency adoption is introduced.
- Last updated: `2026-11-29`.

## Environment status

| Target        | Status    | Actual deployed version | Evidence or next step                                                                                                                                                                             |
| ------------- | --------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository CI | `pending` | Not deployed            | Require the current source's strict checks, eight application cases, existing 27 PostgreSQL cases, all nine retained browser cases and four closure cases, plus owned cleanup and source custody. |
| staging       | `pending` | Not verified            | Ordinary auth package rollout requires the R2 schema and existing release procedure; this slice does not activate a terminal worker.                                                              |
| production    | `pending` | Not verified            | No deployment, central activation, erasure or retention settlement is claimed.                                                                                                                    |

The [status contract](README.md#status-contract) applies. Previous R0/R2 native
results do not qualify this added flow. CI evidence and source review remain
separate from deployment and production policy.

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
original cookie is denied before its deadline. Reconstruction, exact replay and
a new closed-account login preserve User, workspace, membership, prior
revocation times and original session facts.

This is one bounded in-process terminal composition restart. It does not claim
two application processes, a callback already admitted before closure, physical
product erasure, legacy migration, ongoing central-status freshness, native
provider logout coverage or complete R5/R6 qualification. R2's separate real
PostgreSQL tests retain their accepted facts/concurrency scope.

## Rollout and rollback

1. Qualify the exact reviewed source with the current native lock and existing
   repository gates. Preserve the 27 PostgreSQL and nine original browser
   cases; the closure cases and application unit checks are additional.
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
