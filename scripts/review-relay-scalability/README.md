# Shared relay qualification

One production API/worker/relay and PostgreSQL 17 serve distinct repositories
and authorizations across four workspaces. The compiled Action is unchanged;
the existing paired preload supplies a synthetic agent and external SCM/provider
transports. Each reviewer makes seven model requests through the real relay.
Limits remain 16 retained sessions and six active requests.

Every original runs in its own compiled-Action process, checkout and home.
The generator bounds each Action's V8 old space to 128 MiB and semi-space to
4 MiB, without size-oriented optimization, and shares Node's compile cache
between fixture runs. These test-process settings are recorded in every
report and matched by baseline validation; they do not change API, relay or
production Action configuration. Burst arrivals remain simultaneous.

The previous 80/1 MiB size-oriented profile remains in historical reports.
A bounded bootstrap comparison on the same compiled Action measured lower
CPU/GC cost at 128/4, with increased RSS. This motivates the fixture setting;
it is not a capacity result or proof that a 64-way startup failure is resolved.
A changed process profile requires fresh matching baselines and long phases.

## Setup

Use the repository's pinned toolchain and locked installer. Build shared helpers
with `pnpm --filter @reviewrouter/shared build` and run
`node scripts/rewrite-dist-esm-imports.mjs`. Set
`REVIEW_ROUTER_ACTION_SOURCE_DIR` to an absolute checkout of compiled public
Action `a24b2a25d36334a66e6d0a3db6e8cb5a4ff2eef3`.

Create a fresh local PG17 cluster with database `review_router_relay_test` or
`review_router_relay_ci_test`. Set both `DATABASE_URL` and
`REVIEW_ROUTER_TEST_DATABASE_URL` to the same **superuser owner connection**, then run:

```sh
node scripts/review-relay-scalability/setup-database.ts
```

Setup and capacity orchestration use pinned Node 24.21.0's built-in TypeScript
stripping. These maintained tools are checked by `tsconfig.tooling.json`; the
workload runner keeps its existing `tsx` loader.

This reuses stock migrations, existing role handoffs and restricted operator
activation of scoped provider concurrency. It rejects a nonlocal, nonempty or
incorrectly named database. The legacy provider-wide fence otherwise confounds
relay measurements. Workloads reset their disposable DB between cases; use a
separate DB and relay process for each concurrent qualification mode.

## Runs

The package command and opt-in CI capacity job execute the shared scenario
directly with Node and `tsx`, without a separate Vitest controller/worker;
their reports record `framework: "node-direct"`. The short CI smoke uses the
thin Vitest adapter over the same runner and assertions. Reports record the
framework and actual V8 heap limit; baselines must match both. A Vitest smoke
report cannot qualify a node-direct capacity baseline. Any harness memory setting, such as
`NODE_OPTIONS=--max-old-space-size=512`, must be kept the same across baselines
and their long runs.

The synthetic CLI uses a bounded Node process and core HTTP streams for its
seven sequential requests. It does not inherit the Action's network preload;
it calls only the Action's local model proxy. The compiled Action still uses
the pinned bundle, integrity check, transport and independent process per review.
Both process configurations are recorded and must match their baselines.

While arrivals continue, the worker performs one maintenance pass per tick.
Warm-up and final drain pause that pump and await its current pass before using
the existing bounded drain helper. Both thrown exceptions and returned
maintenance failures fail worker health. The report keeps bounded phase/error
codes and completion retry/claim deadlines without exception bodies or IDs.
Final drain still attempts cleanup after an observed failure; recovery does not
erase that failure. An active queue during incoming work is not itself a worker
failure.

Load scenarios pass one absolute monotonic retry deadline from their existing
case timeout through warm-up and final drain. The driver can wait for a persisted
completion retry beyond five seconds while time remains in that same case;
maintenance and earlier waits consume that deadline. It neither reschedules the
stored retry nor grants a fresh timeout to each drain. Other paired tests keep
the helper's default five-second total wait budget and single-pass fault probes.

Recovery exceptions are observed before the production worker reduces them to a
safe summary. The fixture retains at most 64 fixed-code observations with monotonic
timestamps; it rethrows the original error and keeps the failed worker-health result.
No raw exception text, credentials, request bodies or database queries enter the
report. Known database-acquisition timeouts use the existing database classifier;
diagnostic SQLSTATE values do not authorize a retry.

The report's source inventory also binds the publication executor and SQL repository.
Their focused regressions cover structured transaction rollback, the unchanged
three-attempt limit, unavailable begin facts and a lost committed-begin response.
Publication retries retain the original durable attempt and absolute deadlines;
unavailable storage is not evidence of supersession or of an absent prior commit.

Bounded per-original HTTP observations distinguish authorization, checkout and
Responses ingress/response times from the existing Action-launch and Native-entry
timestamps. A five-second host timeline records CPU counters and available memory.
Host CPU includes unrelated processes, and HTTP durations do not independently
measure database-pool wait. These observations help locate an earlier limiter;
they do not change workload arrival times, limits or qualification assertions.

SQL lock sampling uses a separate fixture-owned pool with one connection. Its
first observation completes before Action offers, and cleanup disconnects it even
after partial setup failure. The API and worker still share their original
12-connection pool; diagnostic queries cannot borrow its connections. Sampling
keeps the same query, 100 ms cadence, failure reporting and pending-query drain.
Every report records this fixed topology and matching baselines must use it.
This removes direct observer use of the production pool. The completed c756
matrix below did not reproduce the earlier 64-way worker connection timeouts;
that observation does not establish the sampler as their sole cause. Historical
213 failures remain failures, and changed source or topology needs fresh matching
baselines and qualification.

The direct runner writes `tmp/review-relay-scalability/runner-results.json` with
per-case status and bounded errors. An optional positional argument chooses that
status file. Its case deadlines match the CI adapter (70 minutes steady,
30 minutes overload, or the existing burst bound); a hard timeout exits 124 and
cannot qualify an incomplete report or establish a clean drain. Normal runs
retain the existing 240-second timeout for each Action.

The Vitest adapter starts a case only after the previous callback and its cleanup
have settled. A timeout or cancellation prevents later cases from starting;
teardown awaits the original callback within the existing hook timeout. A failed
timeout does not certify drain. Before writing any status receipt, the CLI rejects
paths that alias a case report or a configured batch/single baseline, including
the effective default single baseline, symbolic links and existing hard links.

Short CI plumbing smoke has overlapping arrivals one second apart:

```sh
REVIEW_ROUTER_RELAY_SCALABILITY_E2E=1 REVIEW_ROUTER_RELAY_LOAD_STEPS=1,6 \
REVIEW_ROUTER_RELAY_TURN_DELAY_MS=50 REVIEW_ROUTER_RELAY_ARRIVAL_INTERVAL_MS=1000 \
pnpm exec vitest run scripts/review-relay-scalability/scalability.e2e.test.ts \
  --maxWorkers=1 --no-file-parallelism
```

Both CI jobs keep the compiled Action checkout under ignored `tmp/`, so the
fixture checkout does not make the server's source snapshot dirty.

The diagnostic burst matrix uses the plan's seven 2-second turns:

```sh
REVIEW_ROUTER_RELAY_BURST_ACCOUNTING_ONLY=1 \
REVIEW_ROUTER_RELAY_LOAD_STEPS=1,6,16,32,64 pnpm review-relay:capacity:e2e
```

This explicit, burst-only mode checks complete original-work accounting,
source integrity, tenant ownership and physical limits. It preserves refusals,
unknowns and residual authority; a successful accounting test does not make
`completeCohort` or the capacity qualification pass. Without this setting,
every original must complete. CI smoke and all baselines keep that strict
default, and diagnostic accounting reports cannot serve as long-run baselines.

Set `REVIEW_ROUTER_RELAY_LOAD_PROFILE=slow` for one 60-second stream or
`parallel` for v4 with two reviewers/allocations and seven turns per reviewer.
`REVIEW_ROUTER_RELAY_CLOSE_DELAY_MS` delays synthetic close acknowledgements.

Commit the candidate before measuring baselines. The fixed calibration uses
a single review and a strict 64-review cohort offered every six seconds:

```sh
REVIEW_ROUTER_RELAY_LOAD_STEPS=1,64 REVIEW_ROUTER_RELAY_ARRIVAL_INTERVAL_MS=6000 \
pnpm review-relay:capacity:e2e
```

The previous three-second candidate failed its strict cohort and remains in the
historical evidence. The completed c756 series qualified its own 6,000 ms
calibration with all 64 originals completed and drained; each new candidate
still needs its own matching qualification. This does not prove recovery of the
three-second profile. The simultaneous burst matrix and every qualification
assertion remain unchanged. A measured batch rate calibrates this schedule;
doubling a conservative rate may not saturate the relay, so the overload schedule
alone does not prove pressure or a maximum sustainable rate.

Long runs require complete, drained baselines from clean matching source,
Action inputs, Node/PG versions and admission mode:

```sh
REVIEW_ROUTER_RELAY_LOAD_MODE=steady \
REVIEW_ROUTER_RELAY_BASELINE_REPORT=tmp/review-relay-scalability/short-64.json \
REVIEW_ROUTER_RELAY_SINGLE_REPORT=tmp/review-relay-scalability/short-1.json \
pnpm review-relay:capacity:e2e
```

`steady` drains a 60-second warm-up, then offers work for a real hour at 80% of
the measured batch rate. `overload` uses the same command with mode `overload`:
after warm-up, five minutes at 2x and 15 minutes plus 400 ms at 0.5x, preserving
the same relay and original work. Long modes use the ordinary 2-second profile,
bound the schedule to 4,096 originals and do not compress time. A batch rate is
a measured lower bound, not a maximum sustainable rate.

Every actual steady offer must fall inside the measured hour; its completion may
occur during final drain. Completed reviews per second over the interval through
workload drain must meet the recorded `steadyRateFloor`, which includes the
ordinary latency, observed preparation and worker-tick drain allowance. Each
overload and recovery offer must likewise fall inside its own phase.

The overload gate checks generator lag separately for the high-arrival and
recovery phases; each p95 must remain within two 200 ms worker ticks. Inspect
actual arrival timestamps and phase counts before interpreting pressure or drain.

The steady report distinguishes laboratory qualification from the complete plan.
`laboratorySustainedRateQualified` requires a full hour, complete original-work
accounting, healthy worker and drain, bounded generator lag and both model-entry
and Action-launch-to-publication p95 within 1.5x their matching single-review
baseline. This fixture starts at Action launch: it does not measure the App-first
intent or GitHub runner queue. Those plan metrics remain `null`, and
`planSteadyQualified` and the legacy `sustainedRateQualified` remain `false`.
Use the measured resource pressure and downstream headroom for the conditional
admission decision; neither flag alone proves the need for a queue.

## Opt-in capacity job

The `Review relay scalability smoke` workflow keeps its short default smoke.
Its separate capacity job runs on the next PR synchronization or ready event
when the PR has the `ci:relay-capacity` label. Adding that label starts a capacity
run; unrelated label events do not start or cancel one. Label-only runs use
isolated concurrency groups, so adding `ci:github-hosted` to reroute the smoke
does not cancel an active capacity run. Alternatively, dispatch the workflow against the explicit candidate branch:

```sh
gh workflow run .github/workflows/review-relay-scalability.yml \
  --ref feat/review-relay-scalability \
  -f capacity_qualification=true
```

Verify the reported SHA matches the intended candidate. Manual dispatch measures
the branch selected by `--ref`.
PR runs check out the exact PR head, use a standard GitHub-hosted Ubuntu runner and record actual
CPU and memory alongside the source revision. This isolates simultaneous
compiled-Action startup from a memory-constrained development executor.

The job runs ordinary, parallel-reviewer and slow-stream accounting matrices
at 1, 6, 16, 32 and 64 originals, then a strict single/64 paced baseline,
a real 60-minute steady experiment and the full five-minute overload plus
fifteen-minute recovery. Both long phases require the job's own successful,
matching baseline and run sequentially on that same host, runtime and configuration.
The 210-minute job limit covers the existing finite case deadlines and setup;
it does not shorten the workload schedules or change per-case limits.

Negative cases with complete terminal receipts remain in the artifact and do
not prevent later phases from running. A failed baseline blocks both long phases.
A killed harness, missing or incomplete receipt blocks all remaining phases.
Every selected terminal case and its raw report must pass for the job to succeed;
accounting success alone does not certify a complete cohort or sustainable
capacity. Steady success uses the existing laboratory qualification gate; the
unobserved App-first queue and admission criteria remain unqualified.

Reports and terminal receipts are kept in distinct directories and uploaded
even after failure. Never combine a local baseline with a different runner's
overload or steady result. A host-killed generator is an interrupted experiment,
not a relay capacity measurement.

## Completed c756 laboratory qualification

Source `c756eb40eba3516a5b25db93b50c1c8c3488900b`, tree
`a28cd081645550b74db0cbb1fc279485a0fa7c33`, includes merged main ee68af14
(Shared Identity/migration000174) and the separate SQL observer. Its own
[workflow 47360733852](https://github.com/777genius/review-router-ai/actions/runs/47360733852),
attempt 1, completed successfully on 2026-12-04: capacity job 145137227676 and
smoke job 145137228346. The primary and separate independent capacity readbacks
verified all 26 raw JSON files, 19 reports, 57 clean source snapshots and 1,482
immutable digest comparisons. They also verified the shared production pool max12,
observer pool max1 and successful preflight in every report. All worker failure
counters were zero, SQL sampling succeeded, physical relay resources drained,
and synthetic Native fixture residue was zero. The fixture uses four workspaces,
two reviewers for parallel, and a 60,000 ms first request for slow; ordinary
modeled service delay is 2,000 ms. Earlier 213 outcomes are retained under their
original source identity.

All **19 selected assertions passed**, including diagnostic burst accounting.
That does not imply complete burst cohorts. Here C/F/U means completed /
failed_known / unknown original reviews:

| Profile  | 1: C/F/U | 6: C/F/U | 16: C/F/U | 32: C/F/U | 64: C/F/U |
| -------- | -------- | -------- | --------- | --------- | --------- |
| Ordinary | 1/0/0    | 6/0/0    | 12/0/4    | 12/1/19   | 13/0/51   |
| Parallel | 1/0/0    | 6/0/0    | 11/0/5    | 12/0/20   | 12/0/52   |
| Slow     | 1/0/0    | 6/0/0    | 12/0/4    | 14/0/18   | 12/0/52   |

All nine 16/32/64 cohorts remain incomplete, with unavailable resource costs.
The 357 burst originals comprise 131 completed, **225 unknown and one
failed_known**. Ordinary32 row 26 records `partial` / `blocked_partial` /
`partial_coverage_published`, exit code 1, one partial publication and seven Native
entries. Its phase observations contain authorize 500 `ambiguous_outcome`, then
authorize 201/checkout 200, 15 Responses 503 `relay_saturated / not_dispatched`,
six Responses 200 and a last sample with no response. No recorded bounded
deadline/root-cause code establishes why that original became partial; it is
not relabelled as completed, an expected timeout, or a proven new runtime defect.

The strict single and 64-review baselines both use the fixed 6,000 ms interval.
Baseline64 completed **64/64 in 398.694596 s**, giving calibration
**μ = 0.160523871 reviews/s (9.631432264/min)**. The real one-hour schedule at
0.8μ completed **463/463**, following eight separately drained warm-up originals.
All offers were inside the hour; lag p95 was 1.647 ms, below 400 ms. Completion
rate 0.127990189/s exceeded the calculated floor 0.127542064/s. First-model and
Action-launch publication p95 were **16.505603 s / 20.555781 s**, below their
matching single-review limits **24.280845 s / 29.602577 s**. HTTP/protocol/worker
failures were zero, with complete accounting and drain.

Overload/recovery completed **170/170** measured originals (97+73), with a
separate eight-original warm-up: 300,000 ms at 2μ followed by 900,400 ms at 0.5μ.
Every offer stayed inside its phase; p95 lag was 3.262/1.598 ms. Backlog 7 drained
in **19.817216 s**, within **131.221664 s** allowance. Retained failures include
**62 HTTP 503** (ingress 1/in-flight 61): six before publication and 56 afterward.
Later failures have no inferred endpoint. Overload latency is reported, not
added as an acceptance requirement for the drain gate.

For the complete hour cohort, mean request-slot cost 15.503376 s and retained
allocation cost 16.901148 s imply algebraic resource ceilings **6/Sreq = 0.387012**
and **16/Sret = 0.946681 reviews/s**. These are not measured sustainable maxima;
neither is the baseline calibration μ. App-first queue/admission/runner time,
post-admission end-to-end, mixed-profile/workspace fairness, DB pool wait,
representative production demand and causal first limiter remain unmeasured or
unestablished. `laboratorySustainedRateQualified=true` and
`overloadDrainQualified=true`; `planSteadyQualified=false`,
`sustainedRateQualified=false`, `stageBTriggerEstablished=false` and
`stageBUnnecessaryEstablished=false`. This closes the finite laboratory
readback: `matrixQualificationPassed=true`, `fullCapacityQualified=false`.
Complete production acceptance and the decision to implement B remain open.

The separate Vitest smoke passed 447 regressions and 2 smoke cases with 7/7
originals and 49 model entries, zero HTTP/protocol/worker failures and full drain.
It retains actual checkout `ea305db98fc40cdb811bfcedb75d59f59ae83d5d`, whose
tree equals c756, and its 50 ms functional-only boundary. All nine owning c756
workflows on attempt 1 completed successfully, including Identity's eight
exporter shards. Final-head/merge/main gates are recorded separately in PR #1056; staging and production
remain pending. Runtime, thresholds and CI selection are unchanged by this
documentation checkpoint.

The [continuation summary](../../ai-docs/deployments/evidence/2026-12-04-review-relay-scalability-continuation.json),
[manifest](../../ai-docs/deployments/evidence/2026-12-04-review-relay-scalability-continuation-manifest.json)
and [raw archive](../../ai-docs/deployments/evidence/2026-12-04-review-relay-scalability-continuation-reports.tar.gz)
retain `tmp/relay-scalability/ci-capacity-c756-47360733852-1/` members:
`capacity-readback-audit.json`, `secondary-independent-readback.json`,
`terminal-ci-receipt.json` and the full `raw/` inventory. Smoke evidence and
actual-checkout binding are under
`tmp/relay-scalability/ci-smoke-c756-47360733852-1/`. The plan records the
[passed and unpassed Stage A criteria](../../ai-docs/plans/2026-12-03-review-relay-scalability.md#шаг-5-результат-и-границы-приёмки-a).

## Evidence

Reports are `tmp/review-relay-scalability/<profile>-<count|mode>.json`; copy them
before reusing the same name. Final qualification assertions run after report
writing. Unknown outcomes remain unknown; failed qualifications are not PASS.
Do not retry an entire original review to conceal an ambiguous result.

The report verifies actual SQL tenant/run ownership and Native fixture account
ownership, records every original outcome and arrival/launch/publication timing,
and integrates resource slot-time from monotonic clocks. Native preparations
are matched to the complete frozen operation intent even when binding attachment
failed; unattached and unclosed preparations remain separate observations and
do not turn an unknown original into a successful review. Resource ceilings are
null for incomplete, undrained, changed-source or confounded cohorts. Refusal
counters count attempts, while outcomes count distinct original reviews.
Each completed reviewer must own exactly seven Native model entries; a matching
global total cannot hide a missing turn or duplicate entry in another preparation.
Failed warm-up writes its own reconciled failure report before measured arrivals
begin and cannot qualify a baseline or a long run.

RSS describes the sampled harness process, lock waiters are sampled PG values,
and close latency describes synthetic server ACK writes. Production demand,
pre-workflow intent/runner queue, DB pool wait, subscription capacity and real
Native physical custody are explicitly unmeasured. Existing joined Native E2E
qualifies custody separately. See the [plan](../../ai-docs/plans/2026-12-03-review-relay-scalability.md)
for the conditional admission-queue decision.

The [recorded qualification](../../ai-docs/deployments/2026-12-03-review-relay-scalability.md)
preserves successful, failed, interrupted and unexecuted cases. Its frozen-source
reports remain historical when the runner or candidate changes; generate new
matching baselines for subsequent long runs.
