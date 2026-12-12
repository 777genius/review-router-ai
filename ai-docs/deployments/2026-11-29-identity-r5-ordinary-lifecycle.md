# Identity R5: ordinary lifecycle inbox and denial floor

- Task ID: `2026-11-29-identity-r5-ordinary-lifecycle`.
- Goal: apply authenticated central-account status to existing local sessions,
  retaining denial before a first binding and across process restarts, then
  acknowledge the actual lifecycle delivery only after its local commit.
- Affected services/targets: the existing auth package, PostgreSQL, worker and
  the isolated actual Web/worker acceptance host.
- Implementation PR:
  [ReviewRouter #1039](https://github.com/777genius/review-router-ai/pull/1039).
- Implementation reference: source-only successor of native source
  `739f3dd6ad7a8e239bb6396cb68d47e3d1670511`,
  tree `71ac949074dba185a20a739bba040fe8511ffdc6` (5,240 files).
  No R5 native execution, merge, release or installed image is claimed.
- Dependencies:
  [R2 local sessions](2026-11-28-identity-r2-persistence.md),
  [the separately retained terminal participant](2026-11-29-identity-r5-terminal-closure.md)
  and the accepted [Identity/SCM plan](../plans/2026-11-26-unified-identity-and-scm-connections.md).
- Last updated: `2026-12-12`.

## Environment status

| Environment / target      | Status     | Actual deployed version / image | Last verified (UTC) | Evidence / next step / blocker                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------- | ---------- | ------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Isolated R5 qualification | `pending`  | Not deployed                    | Not executed        | Source is authored; native format, strict, unit, PostgreSQL and actual host execution are required on the final combined source.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| staging                   | `pending`  | Not verified                    | Not verified        | No production SDK, transport credentials, consumer construction or timing policy has been selected by this TEST increment.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| production                | `deployed` | RR `6e4f9872`                   | 2026-12-12          | Live on prod with the disposable test account: suspend reached the RR floor within 3 s and sign-in was refused; enable plus a fresh authentication restored sign-in (the old SSO session predates the authentication cutoff and is rejected); close applied. The live run found that the ordinary CLOSED status failed with `counter-conflict` after the terminal fence, retried forever; fixed in [#1095](https://github.com/777genius/review-router-ai/pull/1095) and verified after the `6e4f9872` release (floor `closed`, 0 pending events, no failures in the worker log). |

The [status contract](README.md#status-contract) applies. `pending` means no
verified completion is recorded. Source review, a native predecessor, an ordinary
CI result and a deployment are different evidence.

## Source and evidence boundary

The historical namespace predecessor (deferred GitLab scope, not a current
dependency) completed native
[run 46311957716](https://github.com/agent-teams-ai/identity/actions/runs/46311957716):
22 phases, owner format and Prisma preparation, complete static checks, native
conflict-bundle build/parity/smoke and 608 selected unit cases. Those are 605
ordinary cases plus three explicitly selected adversarial cases; 28 private
PostgreSQL cases were not selected. Its observed tree is the immutable `739f3dd6`
base above. This predecessor did not run PostgreSQL, R3 or R4 on the new R5 source.

The subsequent R4 job retains its own 45 phases, 57 PostgreSQL cases, 50 unit
cases and 18-image matrix against that namespace source. Its result belongs in
the [R4 record](2026-11-29-identity-r4-github-consent.md); it cannot qualify the
later migration, inbox, transport or worker implementation described here.
Likewise, the successful ordinary R3 job on `c2411c68`,
[46311635868 / 141499119616](https://github.com/777genius/review-router-ai/actions/runs/46311635868/job/141499119616),
is an exact earlier-source result. No count or assertion from it is relabelled
as execution of R5.

Durable source checkpoints, each read back byte-for-byte, are:

| Source checkpoint                                     | Git blob                                   | Scope                                                                                                                                   |
| ----------------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Core, 15 PG cases and actual transport/worker fixture | `554c5e6343ff2571d4cedfe586275a527747039a` | 37 declared source files on the earlier 2365 base; all preimages except the native-formatted schema match 739.                          |
| Exact 180-catalog source                              | `ae4c8d7f41095f6dec692ef4feb5043a6ccdc2d0` | Nine catalog records and SQL172 remain exact. Its earlier schema assembly and subset tree are superseded by the corrected schema below. |
| Corrected complete native-schema union                | `5f5c54dad58a42aa956af5b5cf6e1f05cb5b5569` | Exact native 739 schema prefix plus only the two new models; 291 unique definitions.                                                    |
| Domain/application/worker unit source                 | `5823445f7e838c7a9d1d78ac9af37326473e293e` | Four files with 23 new named unit cases and their complete static inventory.                                                            |

The preceding checkpoints describe the historical source assembly, not the
current release scope. The final publication excludes the deferred GitLab
namespace and product-consent changes; it binds the reviewed actual Web
construction, host runner and native-generated fixture lock. These historical
source checkpoints do not themselves qualify R5.

## Durable owner and fail-closed ordering

The auth feature owns `CentralLifecycleFloor` and `CentralLifecycleInbox`.
The floor primary key is the authority ID, authority incarnation and account ID.
Consumer ID is required and immutable in that row; it is not another key
partition. Changing configuration therefore cannot select an empty floor and
hide previously retained denial. The inbox primary key uses authority,
incarnation and event ID, with the complete account/consumer/event tuple retained
immutably. Event-ID reuse with a changed tuple is refused.

The first transaction acquires the existing exact account advisory lock, retains
the immutable event and advances the monotonic denial floor. This works before
there is any local account binding. A pending or non-ACTIVE floor refuses human
admission, including a fresh higher-revision admission; only the actual status
reconciliation may clear pending denial. An already applied ACTIVE floor still
requires the independently live original admission proof.

Authenticated public `GetAccountStatus` IO occurs after that first transaction
commits and outside SQL. Its validated scalars and timestamp values are copied
before lock waits. The second transaction uses the same tuple lock and checks the
latest retained floor, original validity predicate and remaining original time
budget after its awaits. Caller mutation of a Date or function property cannot
replace that original observation.

The apply transaction commits before the delivery adapter sends and confirms an
ACK. A failed or uncertain ACK does not undo the committed receipt. A completed
duplicate repeats the confirmed ACK without another status request or apply
transaction. Out-of-order events cannot lower revision, epoch or attachment
generation. Configuration, scope, contradictory counters and immutable-event
conflicts remain refusals.

ACTIVE reconciliation may preserve a session only when its originally issued
epochs and cutoffs remain compatible. It never rewrites its issued facts,
expiry, original proof or lease, and cannot restore a proof lost with a process.
Suspend/close revocation remains durable through a later ACTIVE observation.
An ordinary CLOSED status denies admission but does not fabricate a terminal
closure receipt or advance the existing terminal participant's binding revision.
The original `000169` terminal fence and repair-required reporting semantics
remain separately authoritative.

The session read path uses a plain floor read before the existing consent owner
is entered. It does not acquire a new retained account/session lock across that
other owner's transaction. The existing Web logout ordering is preserved; this
is not a claim that two owners' transactions have become atomic.

## Migration and exact checkout admission

The additive migration is:

- Path:
  `packages/platform/db/prisma/migrations/000172_central_identity_lifecycle_inbox/migration.sql`.
- Git blob: `8213313ac88eff8bb944be5c26e520248e6aa66e`.
- SHA-256: `3dec8270d46d6bbb2cda45d1499031393fc12409ffee630209109eb56ccb9113`.
- Size: 8,590 bytes.

This source was freshly authored after an inaccessible earlier draft; it does
not claim recovery or execution of that draft. No version of SQL172 has been
applied to a live database in this work.

The DDL has explicit tuple/counter/state/timestamp checks and immutable,
non-deleting retention guards. The historical Prisma schema started with 289 definitions
of native schema `2dcefec0e32d4458ca00dcad7df865dbc8dc60ec`, including the
deferred namespace field, then added exactly the two lifecycle models. The historical corrected
217,475-byte schema is blob `5f5c54dad58a42aa956af5b5cf6e1f05cb5b5569`.
A source-assembly mistake in the earlier ae4c packet duplicated an old schema
tail; the final definition census caught and removed it before any execution or
branch publication. All nine catalog records and SQL172 remained unchanged.
This historical union is not the final schema. The current Identity-only
checkout excludes the deferred namespace field and must qualify its own schema.

The historical checkout policy admitted the physical 180-entry inventory only by the exact
new migration name and SQL hash followed by the unchanged accepted 179 validator.
It does not authorize a numeric range, unknown suffix, partial predecessor or
reordered tail. All 179 predecessor SQL paths, bytes and modes stay unchanged.
Historical96 and rehearsal extraction classify only this new checkout tail
after the physical inventory is validated; frozen deployment catalogs and their
older digest guards were not widened. The current combined checkout has 182
migrations, retaining all 179 current-main migrations plus central sessions,
GitHub consent and the central lifecycle inbox. The deferred GitLab migrations
are not included.

The bounded changes to existing maintained `.mjs` catalog owners are literal
name/hash/count extensions under their existing contracts. They do not introduce
another implementation or migrate those legacy owners' type coverage. New R5
maintained implementation, fixture and tests use the owning TypeScript project.

## Actual worker and explicit TEST host

The default `worker-identity-deployment.ts` construction remains native and
unconfigured. The worker has one fixed `central_identity.lifecycle` maintenance
operation in its real batch owner. It retains the actual pending operation across
observation budgets, keeps a failed-delivery category through empty polls and
clears it only after a committed, broker-confirmed delivery. Shutdown aborts and
joins that work and both owned transports before disconnecting Prisma.

The actual host materializer may replace only the reviewed Web construction and
this one worker construction. It verifies their original blobs and seals the
complete materialized source tree. The worker replacement is the fixed 235-byte
TEST export `c531f62ddd576c5726e54ad1867e367b7159621a` over default blob
`bbbcbfd903783334e90f60484c6c006d243a426f`. There is no environment
activation flag, runtime setter, arbitrary registry or producer management RPC.

The shared runner owns the actual Next build/start, worker process, Keycloak,
Identity and disposable PostgreSQL, and applies the owning complete migration
chain. The ordinary lifecycle fixture owns its disposable NATS process,
accounts and restricted connections. It borrows the runner's database and
existing producer process instead of starting a second host.

The public transport uses the exact already pinned packed producer
`5b51856e8936d2f345ff1219cfde548162c8208d`. Direct full-tree comparison
established that its 208 runtime/contract leaves equal producer main `5024fceb`;
the two differences are a workflow pin and a TEST provider-session guard. This
does not silently change the existing producer pin or fixture lock.

The fixture provisions a separate workload client with only
`identity.status:read`, and uses actual public Connect status requests with the
original shared request budget. Credentials, SQL data, URLs and error messages
stay in owned private process captures. Public observations contain only the
closed marker counts and named cases.

NATS uses real JetStream durable delivery and confirmed `ackAck`, restricted
runtime info/pull/ACK permissions, and separate TEST-only setup/inspection roles.
The exact stream/durable settings, public package pins and finite time budgets
are fixture policy, not production defaults. The first eligibility delivery
deliberately suppresses its ACK before sending it, after the apply commit.
The case then requires real redelivery and a confirmed ACK with no extra status
request. It is not a simulation of a lost server confirmation.

With `NODE_ENV=production`, the existing worker startup also requires a
validated `REVIEW_ROUTER_PUBLIC_API_URL`: HTTPS, non-loopback, root path and no
credentials/query/fragment. The shared isolated host instead declares the
existing `NODE_ENV=test` profile and the explicit public API root
`http://127.0.0.1:4000`, which that owner permits outside production. This is a
TEST construction and does not relax or qualify the production validator.
Its allowlisted environment excludes unrelated activation inputs, and its
controlled checkout has no dotenv files to import undeclared configuration.
Existing defaults keep unrelated optional owners inactive. This source check
is not a successful process-start observation; actual build/start behavior
remains part of the shared host's required evidence.

## Required qualification

All entries below are authored requirements, not completed runs:

1. Generate the joined fixture/worker dependency lock with the exact native
   owner, preserve the existing producer SDK integrity and run schema format,
   validate/generate, owner formatter, full strict/lint/architecture and required
   ordinary repository gates.
2. Execute the 23 new portable unit cases: eight domain evidence/deadline cases,
   ten two-transaction/ACK ordering and refusal cases, and five retained-worker
   scheduling/cleanup cases. Preserve the existing affected unit inventories.
3. Execute all 15 real PostgreSQL lifecycle cases, including event-before-first
   binding denial, immutable consumer reuse, out-of-order delivery, actual
   lock-wait expiry, caller mutation, rollback after writes and terminal closure
   separation. An absent PG opt-in is not a passing result.
4. Execute the catalog's four new policy cases, eleven historical96 cases and
   one rehearsal case, retaining every predecessor profile, checksum and
   existing assertion. Run the actual full migration chain on the joined host.
5. Run the actual Web/RSC/restart and native-default cases through the one
   shared host. After its Web cases, obtain a new genuine existing-bound
   browser session, start the actual worker and run the complete fixed
   lifecycle inventory below. Keep the original browser cookie for denial
   checks; clearing it early would weaken the reactivation witness.
6. Stop the actual worker and Identity before closing the fixture's owned NATS
   process. Require actual process/group drainage and report any cleanup debt.
   Bind full source, private-capture metadata and closed public evidence before
   reporting the result.

| Actual worker case                              | Required independent witness                                                                             |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `actual-worker-attached-status-ack`             | One genuine attached receipt, actual public status call and confirmed durable ACK.                       |
| `lifecycle-apply-before-ack`                    | Applied SQL and local revocation while the first eligibility delivery remains unacknowledged.            |
| `suspended-web-denied-before-original-deadline` | Actual authenticated RSC denies the unchanged original cookie before the session's original deadline.    |
| `unacknowledged-commit-redelivered`             | Real broker redelivery, unchanged committed receipt and no additional status call.                       |
| `completed-replay-no-extra-status`              | Exact original event bytes replayed through the broker, confirmed ACK, no new status/apply effect.       |
| `active-reconciliation-preserves-revocation`    | Actual enable/status reconciliation leaves original revocation, session facts and browser denial intact. |
| `reordered-delivery-preserves-floor`            | Older attached delivery cannot regress the applied floor or restore a session.                           |

The successful closed count oracle is three status requests, one intentionally
withheld ACK, five confirmed ACKs and six broker delivery attempts. It is checked
with the real retained receipts and original session facts; it is not inferred
from an exit code or the existence of an exported factory.

## Applicability and ordered rollout

1. Qualify the final combined source and confirm the exact selected release
   contains it. Read the [release procedure](../operations/07-environments-and-release-management.md)
   and outstanding deployment tasks for the target environment before any
   authorized rollout.
2. Reconcile the actual schema, prior `000169`/`000170`/`000171` prerequisites,
   consumer identity, retained bindings and compatible readers. Apply SQL172
   only through the owning migration procedure after backups and admission
   requirements are satisfied.
3. Deploy compatible code through the ordinary release path. The checked-in
   native construction remains unconfigured; code deployment alone does not
   activate the TEST adapter.
4. Production adoption separately requires the supported public SDK,
   authenticated status credential, fixed consumer, broker ACL/durable policy,
   timing limits and real host lifecycle construction. The owning environment
   must select these values; this record supplies none implicitly.
5. Verify actual denial, replay, drain and recovery on that installed release,
   record source/image/operator/time and durable evidence, then mark each
   environment's applicable steps complete.

No new feature flag, production SDK publication, migration application or
environment activation is authorized by this source task.

## Retry, partial completion, and rollback

Inspect committed inbox/floor state and the actual broker cursor before resuming.
A completed exact event can acknowledge again; an uncertain status/apply result
must reconcile under the original ordering rules. Never delete a floor, change
consumer ID, reset epochs or overwrite original session deadlines to force
admission. No ordinary lifecycle retry may replace the separate terminal
participant's retained closure/repair evidence.

Rollback ordinary code only through the owning release procedure with compatible
readers. Preserve additive tables, immutable receipts, revocations, original
session facts and all previous migrations. A reader that ignores committed
denial is not a valid rollback target. Restore and retention remain their
existing owner decisions; this increment does not establish physical erasure or
a production recovery SLA.

## Related links

- [R3 live proof](2026-11-29-identity-r3-live-proof.md).
- [R4 GitHub consent](2026-11-29-identity-r4-github-consent.md).
- [Terminal closure participation](2026-11-29-identity-r5-terminal-closure.md).
- [Actual source-only lifecycle fixture](../../scripts/identity-r0-e2e/src/lifecycle-fixture.ts).
- [Ordinary lifecycle application owner](../../packages/features/auth/src/application/use-cases/consume-central-lifecycle.ts).
- [Deployment status contract](README.md#status-contract).
- [Quality gates](../operations/03-quality-gates.md).

## Execution log

| Time (UTC)   | Environment          | Operator   | Actual version / image                              | Step and observed result                                                                   | Evidence                                         | Next action                                                                       |
| ------------ | -------------------- | ---------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------ | --------------------------------------------------------------------------------- |
| 2026-11-29   | Source review        | Agent team | Detached 739 base plus explicitly pending R5 source | Source packets and independent boundaries recorded; no R5 native or environment execution. | 554c / ae4c / 582344 immutable checkpoints above | Qualify the final joined source through its owning native and actual-host routes. |
| Not executed | staging / production | Unassigned | Not verified                                        | No deployment attempt recorded.                                                            | None                                             | Follow the ordered rollout only when authorized.                                  |
