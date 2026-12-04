# Shared review relay capacity qualification

- Task ID: `2026-12-03-review-relay-scalability`.
- Goal: expose shared-relay pressure and preserve review completion through proven transaction rollbacks while keeping original identities and effect boundaries.
- Affected deployment targets: API and worker; the disposable laboratory tools are not production activation steps.
- Historical tooling reference: `31e1d27409d006db76ff0bbf78514bb807a739b1`; the later publication correction has a separate source boundary in [PR #1056](https://github.com/777genius/review-router-ai/pull/1056).
- Dependencies: ordinary coordinated server release through the existing release process; no new migration or Action activation.
- Qualification snapshot: `2026-12-04 04:30 UTC`; this is evidence time, not a release or deployment receipt.

## Environment status

| Environment | Status    | Actual deployed version / image | Last verified | Next step                                                                               |
| ----------- | --------- | ------------------------------- | ------------- | --------------------------------------------------------------------------------------- |
| Staging     | `pending` | Not verified for this task      | Not verified  | Complete qualification and select an authorized release containing this implementation. |
| Production  | `pending` | Not verified for this task      | Not verified  | Reconcile the actual fleet and complete the authorized coordinated API/worker rollout.  |

No deployment was performed in this task. `pending` does not assert that an environment is absent or describe its unrelated currently installed version.

Stage A is implemented in [PR #1056](https://github.com/777genius/review-router-ai/pull/1056),
with functional evidence and negative load results preserved. The historical tooling
candidate is `31e1d27409d006db76ff0bbf78514bb807a739b1`; subsequent publication
changes require their own qualification. Capacity acceptance is incomplete. The first exact38 CI matrices
finished with 13 selected cases passed and 4 failed; strict baseline was incomplete,
so real-hour steady and overload/recovery did not start. Required gates have not
completed, so normal merge remains blocked. This record claims no merge or
staging/production deployment.

## Implemented scope

The change adds fixed-cardinality relay observations and a shared compiled-Action/
PostgreSQL laboratory runner. It also fixes observed SQL abort paths with bounded
whole-transaction retries in authorization and execution finalization. At most five
attempts are allowed, only on structured serialization/deadlock rollback evidence.
Each attempt preserves original IDs, runtime snapshots, fences and absolute deadlines.
Commit-unknown, network and domain failures do not authorize workflow or provider replay.

Publication keeps its existing three-attempt SQL transaction limit and now uses
the same structured rollback classification. Before an external effect, unavailable
storage or freshness facts at `beginOperation` leave the operation retryable instead
of falsely recording supersession. Actual typed domain rejections retain their
terminal result, and possible external effects retain ambiguity handling. A retry
reconciles the same durable operation/attempt and absolute deadlines, including a
lost response after a committed begin; it does not infer that the prior SQL rolled
back or authorize a duplicate SCM mutation.

Deployment affects API and worker owners of those paths. It adds no schema, durable
scheduler/state, admission queue, public HTTP endpoint or Action ABI. Relay limits
remain 16 sessions / 6 requests. Compiled Action stays at
`a24b2a25d36334a66e6d0a3db6e8cb5a4ff2eef3`, bundle SHA256
`4d447abdb67af3631da69ef35eaadcbf11bbd4a0a92dd6af0af2a37daf74ac78`.
Counters are observations: refusal attempts, physical close custody, publication
and model-effect knowledge remain distinct.

## Completed evidence and source boundary

The completed PG/Native batch belongs to clean
`f675ecc5f75d94d744c5da6fb9af29277d718530`, with matching before/after snapshots and
an exact hash manifest. Its PG17.10 correctness/custody environment is distinct from
the PG17.12 local load environment; capacity/latency references cannot cross them.

| Check                         | Observed result                                                        | Boundary                                                                                                                |
| ----------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Transaction unit              | 84/84 PASS, exact 43 authorization + 41 finalization                   | One clean-source contextual repeat at 2048 MiB old-space with a read-only observer; later copies are the same execution |
| PG dispatch/runtime           | 64/64 PASS, no skips                                                   | Node26.11.1 / PG17.10; completed clean f675 batch                                                                       |
| Native private/public         | 2 selected PASS on Node24 and 2 on Node26                              | Seven other cases per lane unselected; four Native proofs verified                                                      |
| Compiled-Action plumbing      | Ordinary 1/6 and parallel 1: 3 selected PASS                           | Clean f675, reduced delays; never capacity baselines                                                                    |
| Build/typechecks/architecture | Composed coverage complete                                             | Earlier precommit commands and two interruptions remain distinct; root remaining has clean f675 snapshots               |
| Loopback ingress              | 1 selected PASS / 4 unselected                                         | Separate terminal receipt, not the PG64 batch                                                                           |
| CLI alias preflight           | 6 expected-rejection checks PASS                                       | Evidence preservation/setup rejection, not workload execution                                                           |
| Strict TypeScript tools       | 21 focused tests, 15 mock scenarios, strict typecheck/lint/format PASS | Manifest bytes match 31e1; no PG/Action/load runs were performed for this conversion                                    |

All four production files are byte-identical between f675 and 31e1, verified against
immutable Git blobs. This is production-source equivalence, not a new load/tooling
attestation. The maintained-tool conversion changed the helper path/import boundary;
reports keep their actual f675 identity. The summary records that boundary explicitly
and does not relabel earlier runs as current-head tests. Lint keeps its separate
evidence; composed static coverage is not one clean-head CI execution.
This historical equivalence covers only its four listed files. It does not attest
the later publication repository/executor correction; both files are now explicit
inputs to the next load report's source inventory and require fresh validation.

The publication correction passed 82 focused unit cases before commit: the full
54-case executor suite and 28 SQL retry cases. They cover a fresh version fence
after rollback, exactly three attempts, rejection of unknown commit evidence and
reconciliation of a committed begin after its response is lost, with one SCM
mutation and unchanged durable attempt/deadlines. Its owner strict typecheck and
lint passed. These are patch-level unit/static checks, not a new PG/Native/load run.

Clean `126be82064337b214b32df5b50a5da0c215e5e2e` subsequently passed three selected
real PG17.12 publication cases (eight unselected) and ordinary compiled Action 1/6
plus parallel 1. The eight originals produced eight publications, 63 model entries,
nine preparations and nine close ACKs; worker health passed and every physical
relay current/Native residue was zero. All 24 source digests matched immutable
126 blobs. The parallel authorization remained active; physical drain is not
claimed as terminalization of that authorization. Reduced 50 ms delays make this
functional evidence, not capacity. A preceding cold-copy ENOSPC happened before
PG/tests started; its partial copy was removed and the separate resumed batch
completed with exit 0 and confirmed PG shutdown. Later fixture corrections require
their own source-bound qualification.

Completed artifacts: [continuation summary](evidence/2026-12-03-review-relay-scalability-continuation.json),
[exact manifest](evidence/2026-12-03-review-relay-scalability-continuation-manifest.json),
and [allowlisted JSON archive](evidence/2026-12-03-review-relay-scalability-continuation-reports.tar.gz).
The manifest records every file hash and archive hash. Raw process/provider logs,
credentials and request bodies are excluded. The [historical machine summary](evidence/2026-12-03-review-relay-scalability.json) and original
[38-JSON archive](evidence/2026-12-03-review-relay-scalability-reports.tar.gz) remains
unchanged at SHA256 `e43c911c646b2a7e600a3f897c21c84498a83887827087059a78a374ee9d40d2`.

## Negative local result and pending capacity acceptance

The f675 local strict baseline returned one passed single and one failed 64-original
case: **27 completed, 4 confirmed predispatch rejections, 4 failed-known and
29 unknown**. It was neither complete nor drained. Resource costs and a capacity
reference are unavailable. Nominal three-second pacing paused for 89.189 s, then
offered originals 35–63 within 2.294 ms near t=192.082 s; scheduling-lag p95 was
78.084 s. Host memory pressure and observer gaps were recorded. They confound a
sustained relay-first inference, establish no specific runtime root cause, and do
not rule out a runtime regression. The serial wrapper stopped after baseline;
its following local hour **did not start**.

The opt-in CI sequence is ordinary/parallel/slow matrices at 1/6/16/32/64, its own
strict single/64 baseline, a real 60-minute steady experiment, and five-minute
overload plus fifteen-minute recovery on the same runner, Node24.21.0 / PG17.10.
The [first exact38 CI run](https://github.com/777genius/review-router-ai/actions/runs/47238413646)
finished on 2026-12-04 at 03:32 UTC: each burst matrix passed 1/6/16/32 and failed 64;
strict baseline passed the single and failed 64. Accounting PASS at 16/32 retains
negative outcomes and does not establish complete-cohort capacity. Baseline64
recorded **62 completed, 1 failed-known, 1 confirmed predispatch rejection**, zero
unknown/unfinished, healthy worker and full resource drain. It nevertheless failed
the unchanged strict gate, so both long phases did not start. Host: 4 logical CPUs,
15.61 GiB RAM, Node24.21.0 / PG17.10, node-direct. All 17 load reports retain clean
source38 and the pinned Action. Artifact 15805403700 contains 22 original JSONs;
ZIP SHA256 is `0fd91ef02e0f4e1192118ae24812b4bc70a0a3052649900e51f9fb9d2875fbe6`.
The continuation archive now retains these 22 raw capacity JSONs and four raw
smoke JSONs in a separate historical CI collection with their original source
identities and compact verification receipts. It contains 188 JSON records,
preserving every earlier raw payload; qualification remains incomplete.

The next experiment fixes baseline arrivals at six seconds, retaining the failed
three-second source38 cohort separately. It still requires strict 1/64 completion
and drain on the same source/host before either long phase. Simultaneous bursts
and acceptance gates are unchanged; a new result would qualify only its measured
lower-rate profile, and the nominal 2x schedule does not itself prove saturation.

Smoke and ordinary64 also exposed a test-driver cutoff before a persisted snapshot
retry. The load driver now shares one absolute monotonic case deadline across
warm-up/final drains, without changing production retry timestamps or outer case
timeouts. The ordinary paired helper retains its default five-second wait budget.
All three 64-burst cases additionally returned an early unclassified recovery error;
the original structured cause was not retained. Fixture-only recovery observation
and bounded HTTP/host phase timings address that evidence gap, not the unknown
underlying cause. Source38 outcomes are not relabelled after these harness changes.
Code review separately established the publication begin classification defect.
A nearby SQL rollback in CI lacks original identity correlation and is not claimed
as the historical cause of the failed publication.

Failed baseline blocks both long phases. Interrupted harnesses and invalid/incomplete
terminal receipts block remaining phases; completed negative cases remain recorded.
Job timeout is 210 minutes against 197.8 minutes of case deadlines, allowing 12.2
minutes for setup/overhead. Queued, skipped and absent reports are not PASS.

A valid direct-Action hour can set only `laboratorySustainedRateQualified`: every
actual offer must fall within the declared hour, and the full cohort must complete
and drain. Completed reviews per second, measured through the end of workload
drain, must meet `steadyRateFloor`; meeting the planned offered rate alone is
insufficient. That floor allows the existing ordinary-latency limit, measured
runner-preparation p99 and two worker ticks beyond the hour. Both first-model-entry
to publication and Action-launch to publication p95 must stay within 1.5 times
their matching single references, and scheduling-lag p95 must stay within two
200 ms worker ticks. Offers inside the hour may finish during drain. Overload and
recovery offers must each stay within their own declared phase, independently of
their per-phase p95 lag gates. App-first queue wait and
post-admission end-to-end remain null/unmeasured; `sustainedRateQualified` and
`planSteadyQualified` stay false. Production inflow, runner queue, subscription quota,
DB pool-wait durations and real provider headroom remain outside these measurements.

## Conditional B decision and retained failures

Current evidence does not isolate B's causal trigger. The exact38 CI baseline
records 1251 relay 503s, arrival lag p95 7.985 ms, Native service p95 2008.591 ms,
63 preparations/ACKs and full drain. Its capacity counters record 1,326,665.270
in-flight slot-ms over 248,502.945 ms: mean occupancy is 5.339 of six slots
(88.98%). This is aggregate occupancy over 248.503 seconds, not refusal duration
or proof of continuous saturation. However,
launch-to-first-Native delay already grows before the first observed 503. SQL and
authorization inside occupied relay slots, and child Action CPU scheduling, are
not separated by those reports. Neither low generator lag nor sampled lock-waiter
counts prove their absence. The earlier local failed run also remains confounded.
Synthetic downstream can establish an engineering trigger when real arrivals,
every original outcome, downstream progress/headroom and absence of an earlier
checkout/SQL/generator/host bound support it. That does not establish production
capacity. Missing production traffic alone is not the reason to defer B; no queue
has been added without the required causal evidence.

The archives retain earlier negative bursts, SIGKILL interruptions, c917's deliberate
SIGINT hour interruption, and the two earlier f675 correctness-verification attempts. The first f675 unit
attempt had 83 passes and one watchdog timeout; its cause remains unestablished,
and a later 84/84 repeat did not prove a fix. The next attempt failed disposable DB
setup at stock migration 000079 before PG tests. The repaired batch later completed;
original setup evidence and reused-unit provenance remain separate. Database reuse
verified current migration checksums/source trees; a historical schema-dump hash
was unavailable and was not reconstructed. Earlier positive finite baselines remain
historical and cannot qualify a new-source or different-environment long run.

## Rollout and rollback

Staging and production remain pending. Follow the existing
[release process](../operations/07-environments-and-release-management.md) after
required checks and release approvals; this record is not deployment authorization.

Deploy the reviewed server build coherently to API and worker owners that perform
authorization and execution finalization. Preserve existing schema, admission
settings, relay limits, Action pin and transport contracts. Disposable database
repair and load fixtures are laboratory tooling, not production migrations/configuration.

Use the existing controlled App-first canary and normal publication/cleanup checks.
Observe bounded retry/fence outcomes, worker progress and relay occupancy/refusal/
cleanup snapshots. Confirm that rolled-back retries preserve one original
identity and unknown model effects remain unknown. HTTP close ACK is distinct
from physical Native custody.

If regressions appear, use the normal release rollback to the previous compatible
API/worker build with existing drain/recovery. There is no schema rollback in this
change. Retain durable work, unresolved capabilities and unknown effects; rollback
must not discard retained sessions or replay paid work to make a check pass.

## Related records

- [Scalability plan and conditional B criteria](../plans/2026-12-03-review-relay-scalability.md).
- [Quality gates](../operations/03-quality-gates.md).

## Deployment execution log

| Environment | Execution in this task | Actual version / image | Evidence                                                     | Next action                                              |
| ----------- | ---------------------- | ---------------------- | ------------------------------------------------------------ | -------------------------------------------------------- |
| Staging     | Not executed           | Not verified           | Local/CI qualification is separate from deployment evidence. | Record the exact authorized release and rollout results. |
| Production  | Not executed           | Not verified           | Local/CI qualification is separate from deployment evidence. | Reconcile fleet state before an authorized rollout.      |
