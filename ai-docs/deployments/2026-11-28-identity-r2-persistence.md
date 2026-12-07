# Identity R2 persistence: additive schema and auth package

- Task ID: `2026-11-28-identity-r2-persistence`.
- Goal: provide one atomic local owner/binding/workspace/session transaction and
  a retained closed-account fence for the later central-login integration.
- Affected targets: application PostgreSQL schema, the existing auth package,
  and the repository's permanent Identity R0 qualification workflow.
- Implementation scope: the independent persistence increment in R2 of the
  [Identity and SCM plan](../plans/2026-11-26-unified-identity-and-scm-connections.md).
  It does not switch the Web authentication default or adopt legacy ownership.
- Implementation: [PR #1039](https://github.com/777genius/review-router-ai/pull/1039)
  merged on 2026-12-01 at 05:38:29 UTC as
  `2e6850ac8d4255374cb6c4ba30be675aaae9f442`. The retained TEST checkpoint
  below uses consumer `2365b0d69b8e58afc6213ba306fe0eb76121397d`. The original
  stacked R0 preparation used branch `test/identity-r0-native-20261128`, parent
  `c76351b71cfa011f8a0720974b99e8ee8d3d715d`; its receipt remains historical.
  The completed merge does not relabel that checkpoint as resulting-main or
  selected shipping-source qualification; application acceptance remains separate.
- Dependencies: the existing migration/release path, accepted R0 fixture,
  Prisma 7.9.0 generation, and ordinary required repository checks.
- Last updated: `2026-12-07`.

## Environment status

| Environment / target | Status                                                | Actual deployed version / image | Last verified (UTC) | Evidence / next step                                                                                                |
| -------------------- | ----------------------------------------------------- | ------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Repository CI        | merged; shipping checks separate                      | `2e6850ac` (merge source)       | 2026-12-07          | Retain the source-bound 2365 TEST receipt; follow #1039 for its results and qualify the selected shipping revision. |
| staging              | `pending`                                             | Not verified                    | Not verified        | Reconcile the installed schema/fleet and select this additive migration through the release process.                |
| production           | source/schema installed; feature verification pending | `d524c09d` / image `8fc0b00b`   | 2026-12-02          | Paired rollout adopted this source and schema; remaining feature checks are listed below.                           |

`pending` follows the [status contract](README.md#status-contract). A passing
repository test is implementation evidence, not an application deployment.
The [R0 CI-only record](2026-11-28-identity-r0-compatibility.md) remains a separate
task: its original fixture introduced no application migration. This record
owns the newly added migration and auth persistence behavior.

## Latest executed source

This section retains the `2365` TEST qualification checkpoint. The later #1039
merge above and each selected shipping revision keep their own source-bound
checks; the earlier receipt is not retagged to those revisions.

The [current R3 receipt](2026-11-29-identity-r3-live-proof.md#latest-executed-source-consumer-2365)
qualifies consumer `2365b0d69b8e58afc6213ba306fe0eb76121397d` and the unchanged
producer `5b51856e8936d2f345ff1219cfde548162c8208d` in ordinary run
`46297744909`, job `141455455089`. All 20 phases, 25 real PostgreSQL cases,
three workspace unit cases, eight closure unit cases and 15 browser cases passed,
including successful-overlap rollback and lost proof after process restart.
Artifact `15325679462` and durable verification blob
`d86517413a6718feaec2004d02c46993878b3166` bind the full exact inputs and outputs.
The separate current [R4 qualification](2026-11-29-identity-r4-github-consent.md#latest-executed-source-consumer-2365)
also passed the full 178-migration disposable chain and actual connection UI.
These are TEST/source results; production migration and fleet readiness are
still environment-owned. Later auth/schema changes require their own checks.

## Historical qualified TEST evidence

[Native run 46205846901](https://github.com/agent-teams-ai/identity/actions/runs/46205846901)
passed on helper `df53799424fb89e052093b7f6e8e0a9e0dcef1f2` with the exact
Identity producer `a5cb13ddcf8208aba4aafea4cb5e42aa7fff70e6`. Actual Prisma
generation, auth/shared/DB native builds, strict checks, architecture boundaries,
all 27 auth cases (24 real PostgreSQL and three workspace unit) and all nine
joined browser cases passed. No tests were
pending or skipped. Strict compilation after Next generation and source/process
custody passed. RR PostgreSQL 17.5 and producer PostgreSQL 18.7 remained separate.

The qualified source payload is immutable Git blob
`46d07795d645fe2a768e40c4ee361f24d68e9db6`, with review manifest SHA-256
`cc66b1e3166996a172049014ac2bc5fc8a64f83971d482f1a1e2f053bd6bff59`.
[Artifact 15287845861](https://github.com/agent-teams-ai/identity/actions/runs/46205846901/artifacts/15287845861)
has ZIP SHA-256
`48c913b907aef20b5724922b42e55bd99dcde85170460a94daf6ff746b55bb22`.
All 12 output digests, 5,085 baseline file identities, 39 candidate inputs and
19 fixture inputs were independently checked. The native-generated fixture lock
is adopted without edits: Git blob `ba51816238d4cb665d77986bbf8b40baabed3604`,
SHA-256 `a9a4ee2707bfc165e067872ffbbfa1d7c2e06eb997673b1e759f8ff02e450562`.

The stacked publication retains every qualified runtime/test/configuration byte,
updates these evidence records and adopts that lock. It preserves the accepted
R1 history and the existing R0 task. Required ordinary source-head checks and a
later main integration remain separate from this helper qualification. The
[fixture record](../../scripts/identity-r0-e2e/README.md#recorded-r2-qualification)
retains exact earlier failed attempts and the original R0 evidence.

## Production reconciliation — 2026-12-02

Production source/schema adoption at `d524c09d` / image `8fc0b00b` is recorded
in the [paired Action 246 rollout](2026-12-01-paired-action-246.md). That record
owns full identities, migration/ACL receipts and the maintenance window.
Staging is unverified; feature-specific acceptance below retains its own scope.

The batch applied `000169_central_identity_sessions` and delivered the auth
persistence implementation with the ordinary application image. This is the
additive table/package adoption this record owns; it does not by itself establish
central-login default activation, owner transfer, legacy binding adoption or a
new product-wide freshness/restore policy.

Feature-specific installed-login/session/closure verification remains pending
for this record. The historical R0/R3/R5 and real-PostgreSQL receipts below retain
their exact source scope; source/schema installation does not convert them into
production user-flow evidence. No legacy users, ownership history or closure
fences were rewritten by this documentation reconciliation. Staging and any
separately owned central-login activation/widening remain unverified here.

## Applicability and prerequisites

Migration
[`000169_central_identity_sessions`](../../packages/platform/db/prisma/migrations/000169_central_identity_sessions/migration.sql)
adds `CentralAccountBinding`, `AuthSession` and `CentralClosedAccountFence`.
It does not rewrite `User`, native provider identities, memberships, grants,
SCM connections or historical ownership. New bindings reference the existing
User table with restrictive deletion/update rules. Session facts and the first
revocation cannot be refreshed in place. Exact closure fences and binding
ownership history remain retained through ordinary application writes.

The current Web provider/cookie/default flow does not call the new central
store. Repository CI adopts it through the isolated R0 public adapter. There is
no new feature flag, production client, realm change or automatic migration of
legacy users. Central login activation, one-use owner intent, published SDK
qualification, production proof/freshness policy and old-owner reconciliation
remain later work under the accepted plan. Stored wall-clock facts do not
restore P5's lost monotonic proof origin.

Before rollout, reconcile the actual migration ledger, installed release,
database role and applicable prior migrations with the
[release process](../operations/07-environments-and-release-management.md).
The new migration follows the existing chain; the isolated tests apply a
minimal prior auth schema and do not certify an arbitrary production upgrade
path, data volume or restore objective. Any environment-specific legacy data
or role limitation must be resolved in the ordinary release rehearsal.

## Ordered rollout

1. Require source review, native Prisma 7.9.0 generation, strict TypeScript 7.0.2,
   the real PostgreSQL auth suite and all 15 current R0/R3/R5 browser cases on
   the exact candidate. Preserve ordinary CI, architecture and repository admission gates.
   Commit only the fixture lock generated by the native package manager.
2. Select the exact merged implementation in an authorized release and inspect
   the installed fleet/schema. Use the existing `pnpm db:migrate:deploy` release
   path to apply the ordered migration chain before any code starts using these
   tables. Record the actual migration ledger and SQL identity.
3. Deliver the ordinary auth package with that release and verify the actual
   fleet/image and existing login readiness. This increment has no production
   central-login activation step. Do not invent a client, policy, backfill or
   owner transfer to make the persistence package reachable.
4. Record environment-specific verification and retained evidence below.
   Repository CI completion additionally requires the natural final main run
   using checked-in source and the frozen fixture lock.

## Verification and completion

The public store must keep a stable exact local owner, personal workspace and
member role across concurrent first login and subsequent existing-bound login.
Swallowed adapter errors, overlapping session issuance, expired original
admission after a real lock wait, and expiry during response preparation must
leave no partial User/binding/workspace/session. The outer adapter must discard
positive response/cookie effects if transaction finalization fails.

Closure and login use the same account lock. An authenticated closure tuple
must retain one exact fence, revoke local sessions and prevent late login;
replay preserves its first timestamp, and conflicting tuples fail. Existing
native User rows remain unchanged by the additive migration. Local session
revocation and immutable deadlines must remain observable through the public
NextAuth adapter. This scope does not assert physical product erasure, a remote
terminal receipt, cluster-wide freshness or recovery from a stale authority
backup.

The permanent [workflow](../../.github/workflows/identity-r0-e2e.yml) requires
all named auth PostgreSQL cases with zero skipped/pending tests, public package
links to the exact checked-in source, native builds and strict checks before
and after the actual browser flow. It retains bounded test/provenance outputs
and verifies all tracked inputs. The producer remains the explicitly pinned
Identity candidate; the consumer commit is never relabeled as a producer test.

Staging/production completion requires the real release/image, migration
readback, operator/time and existing login verification for that environment.
No environment execution is recorded by this source change.

## Retry, partial completion, and rollback

Inspect the exact failed phase, source and migration state before retrying.
Do not rerun green qualification to compensate for a different failing gate.
The migration is an ordinary ledger-managed additive migration, not a repeated
manual schema script. If the release stops after schema expansion, preserve the
tables and record that partial state before resuming the existing release path.

An ordinary code rollback can retain the additive tables. Do not drop binding
history, clear closure fences, modify issued deadlines or restore revoked
sessions to recover access. Future retention, transfer, restore and central
activation procedures require their own accepted owner policy and qualified
transition. This task introduces no destructive down migration.

## Related links

- [Auth provider and persistence boundary](../architecture/30-auth-provider-boundary.md).
- [Identity and SCM plan](../plans/2026-11-26-unified-identity-and-scm-connections.md).
- [R0 fixture and native setup](../../scripts/identity-r0-e2e/README.md).
- [Existing SCM authority rollout](2026-11-28-identity-scm-separation.md).
- [Release process](../operations/07-environments-and-release-management.md).
- [Quality gates](../operations/03-quality-gates.md).

## Execution log

| Time (UTC)        | Environment        | Operator            | Actual version / image        | Step and observed result                                                                              | Evidence                                                                                                           | Next action                                                                             |
| ----------------- | ------------------ | ------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| 2026-11-28 23:58Z | Native TEST helper | GitHub Actions      | `6243a602`                    | Strict auth compilation failed TS2345/TS2339; PG/browser did not run.                                 | [Run 46204011226](https://github.com/agent-teams-ai/identity/actions/runs/46204011226)                             | Concrete generic inference correction was reviewed and applied.                         |
| 2026-11-29 00:09Z | Native TEST helper | GitHub Actions      | `de504080`                    | Strict/build/architecture and PG27 passed; Next readiness failed before browser cases.                | [Run 46204686806](https://github.com/agent-teams-ai/identity/actions/runs/46204686806)                             | Existing web-app extension alias was added to the isolated fixture.                     |
| 2026-11-29 00:23Z | Native TEST helper | GitHub Actions      | `df537994`                    | All 20 phases passed, including PG27/browser9/strict-after/source custody; native lock verified.      | [Run 46205846901](https://github.com/agent-teams-ai/identity/actions/runs/46205846901) and artifact/digests above. | Publish the reviewed stacked candidate; require ordinary PR and eventual main gates.    |
| 2026-12-02        | production         | Coordinated release | `d524c09d` / image `8fc0b00b` | Additive migration 000169 and auth package installed; production user-flow verification remains open. | [Paired rollout](2026-12-01-paired-action-246.md)                                                                  | Verify existing login/session/closure behavior without inventing a separate activation. |
