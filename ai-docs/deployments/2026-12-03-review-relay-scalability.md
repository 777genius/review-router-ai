# Shared review relay capacity qualification

- Task ID: `2026-12-03-review-relay-scalability`.
- Goal: expose shared-relay pressure and preserve review completion through proven transaction rollbacks while keeping original identities and effect boundaries.
- Affected deployment targets: API and worker; the disposable laboratory tools are not production activation steps.
- Implementation reference: `31e1d27409d006db76ff0bbf78514bb807a739b1` in [PR #1056](https://github.com/777genius/review-router-ai/pull/1056).
- Dependencies: ordinary coordinated server release through the existing release process; no new migration or Action activation.
- Qualification snapshot: `2026-12-04 00:34 UTC`; this is evidence time, not a release or deployment receipt.

## Environment status

| Environment | Status    | Actual deployed version / image | Last verified | Next step                                                                               |
| ----------- | --------- | ------------------------------- | ------------- | --------------------------------------------------------------------------------------- |
| Staging     | `pending` | Not verified for this task      | Not verified  | Complete qualification and select an authorized release containing this implementation. |
| Production  | `pending` | Not verified for this task      | Not verified  | Reconcile the actual fleet and complete the authorized coordinated API/worker rollout.  |

No deployment was performed in this task. `pending` does not assert that an environment is absent or describe its unrelated currently installed version.

Stage A is implemented in [PR #1056](https://github.com/777genius/review-router-ai/pull/1056),
with functional evidence and negative load results preserved. Implementation source:
`31e1d27409d006db76ff0bbf78514bb807a739b1`; a documentation-only commit necessarily
has a later HEAD. Capacity acceptance is incomplete. Current matrices, real-hour
steady and overload/recovery are pending/unqualified; required gates have not
completed, so normal merge remains blocked. This record claims no merge or
staging/production deployment.

## Implemented scope

The change adds fixed-cardinality relay observations and a shared compiled-Action/
PostgreSQL laboratory runner. It also fixes observed SQL abort paths with bounded
whole-transaction retries in authorization and execution finalization. At most five
attempts are allowed, only on structured serialization/deadlock rollback evidence.
Each attempt preserves original IDs, runtime snapshots, fences and absolute deadlines.
Commit-unknown, network and domain failures do not authorize workflow or provider replay.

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
At the recorded 2026-12-04 00:34 UTC observation, 31e1 CI remained pending/queued
without an assigned runner. No current completed six-phase artifact is available.
Final CI checks its own exact PR HEAD and matching baseline; all current
matrix/hour/overload acceptance remains pending and unqualified.

Failed baseline blocks both long phases. Interrupted harnesses and invalid/incomplete
terminal receipts block remaining phases; completed negative cases remain recorded.
Job timeout is 210 minutes against 191.4 minutes of case deadlines, allowing 18.6
minutes for setup/overhead. Queued, skipped and absent reports are not PASS.

A valid direct-Action hour can set only `laboratorySustainedRateQualified`: complete
interval/cohort/drain, the offered-rate floor, and measured Action-launch publication
p95 within 1.5 times its matching single reference. App-first queue wait and
post-admission end-to-end remain null/unmeasured; `sustainedRateQualified` and
`planSteadyQualified` stay false. Production inflow, runner queue, subscription quota,
DB pool-wait durations and real provider headroom remain outside these measurements.

## Conditional B decision and retained failures

Current evidence does not establish B's causal trigger. The local failed run does
not isolate sustained relay-first saturation/starvation as the first limiter.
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
