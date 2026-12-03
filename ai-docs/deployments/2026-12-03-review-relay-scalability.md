# Shared review relay capacity qualification

Status: Stage A implemented and partly qualified in
[Draft PR #1056](https://github.com/777genius/review-router-ai/pull/1056).
Some workload qualifications failed; the hour run was interrupted and overload remains unqualified.
B is not justified. Staging/production remain pending; this is not a rollout.

## Scope

Stage A of the [scalability plan](../plans/2026-12-03-review-relay-scalability.md)
adds process-local, fixed-cardinality resource observations to the existing
relay and a disposable workload using the pinned compiled Action and PostgreSQL.
The counters are observations only: admission, dispatch fences, deadlines,
cleanup and unknown-effect decisions retain their current owners and semantics.

The snapshot records current occupancy, peaks and monotonic slot-milliseconds
separately for ingress, active requests/status/recovery, retained sessions,
cleanup, shutdown cleanup waiters, pending retained cleanup and close operations.
`closeAuthority` describes the HTTP-close preflight gate, not the database pool
or the separate internal authority gate. Refusals count attempts, including
retries of one dispatch. They are not counts of rejected reviews.

Existing saturation diagnostics include the aggregate snapshot. There is no
new HTTP endpoint, label containing an identity, metrics backend, feature flag,
database migration, admission queue or public Action ABI. A retained session
is not evidence of a paid effect; an applied close does not resolve an unknown
model outcome. Native physical custody requires its own joined qualification.

## Source and evidence boundary

Clean load candidate: `3d567615ee492692b25a85811bab460a762e251f`, based on
`e44b4c6293b66024ad805fc7681c5c59553b954b`. Completed load reports bind before/after
source digests, tracked diff, Action inputs, configuration and PG admission mode.
Results belong to that measured candidate, not implicitly to a later report,
guard or release commit. Runs used a local disposable lab; they do not establish
qualification on the plan's isolated Hetzner worker or on production hardware.

| Component                            | Recorded identity                                                  |
| ------------------------------------ | ------------------------------------------------------------------ |
| Compiled Action                      | `a24b2a25d36334a66e6d0a3db6e8cb5a4ff2eef3`                         |
| Action bundle SHA256                 | `4d447abdb67af3631da69ef35eaadcbf11bbd4a0a92dd6af0af2a37daf74ac78` |
| Joined Gateway                       | `c0bd71fbc420f77ed6a409bea1d5febc284033d9`                         |
| Joined runner SHA256                 | `5f32434b9fb57c478b1e42acf9801a83300b05db7197767699bdedd272980396` |
| Joined Native / Go                   | `8397de16d73de5f150ad484fde0b654bdcccb74c` / `1.27.4`              |
| Source-bound load                    | Node `24.22.3`, PostgreSQL `17.12`                                 |
| Earlier PG/paired/Native regressions | Node `24.21.0` and/or `26.11.1`, PostgreSQL `17.10`                |
| CI smoke configuration               | Node `24.21.0`, PostgreSQL `17.10`, 50 ms turns, 1 s arrivals      |

Disposable PG setup used stock migrations and the existing restricted operator:
scoped concurrency active, legacy provider-wide vote-lane index absent. No guard
was bypassed. Initial inactive-fence probes are not comparable. The recorded
session default isolation is distinct from explicit transaction isolation.

Evidence: [machine summary](evidence/2026-12-03-review-relay-scalability.json)
and [allowlisted JSON archive](evidence/2026-12-03-review-relay-scalability-reports.tar.gz).
Final archive SHA256: `e43c911c646b2a7e600a3f897c21c84498a83887827087059a78a374ee9d40d2`.
The manifest identifies included bytes/hashes and unqualified interruptions;
credentials, request bodies and raw process/provider traces must remain excluded.

## Completed functional and regression checks

| Check                                    | Executed result                                     | Boundary                                                     |
| ---------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------ |
| Telemetry/transport/close diagnostics    | 237 passed                                          | 228 transport + 5 diagnostic + 4 accumulator                 |
| Schedule/GitHub fixture tests            | 6 passed                                            | 4 schedule + 2 token/scope boundary cases                    |
| PG runtime snapshot/model dispatch       | 64 passed, none skipped                             | 59 dispatch + 5 snapshot; Node26.11.1 / PG17.10              |
| Ordinary compiled-Action paired cases    | 7 passed; 2 Native cases unselected                 | Node24.21.0 / PG17.10                                        |
| Real Native private/public ingress       | 2 passed per Node lane; 7 ordinary cases unselected | Node24.21.0 and Node26.11.1 / PG17.10                        |
| Shared-relay plumbing smoke, 1/6 Actions | 2 passed, none skipped                              | Reduced delay and overlapping arrivals, not an ordinary soak |

Earlier Vitest JSON records outcomes/start times, not immutable RR tree digests.
Reflog reconstruction identifies base HEAD plus working-tree changes: initial
paired baseline `a437abe112053f1b8c8056b9820f1f106ed85cab`, PG/Native runs
`8bdba9ab26da5d41c67688ea84fbd138b80f48ce`, ordinary paired regression
`a02fb15a26eb77286ba5d26848d5bbc3a10d978e`. These are not clean final-source
3d567615 test claims. Joined wrappers asserted external pins and recorded
Action/runner hashes. Skipped/unselected cases never count as passed.

All four joined proofs record three spent dispatches, two completed provider
turns, one original grant, preserved original paid turn, held ACK denying a
successor, one identical permitted successor and one publication. This exercises
real Gateway/Native custody with a local provider fixture, not paid-provider
capacity, downstream headroom or the load candidate's sustainable rate.

There was no single clean final-source all-green `check:fast`: lint passed;
parallel typechecks hit compiler SIGKILL; serial typecheck completed 56/56 tasks;
shared build, spike/handoff and full architecture checks passed. Tooling exposed
missing child NODE_ENV, fixed in 3d567615. These earlier checks lacked per-phase
source digests. The subsequent tooling typecheck, focused ESLint and formatting passed for the
guard delta published as `4de2f51`; its content digest and command receipt are archived. CI queues
and skipped workflows are not PASS and do not block independent local work.

## Measured load outcomes

One relay and four actual workspace owners completed **64/64 publications and
448 unique model entries** with one ordinary review offered every 3 s. There
were zero HTTP/protocol failures, refusals, unknowns or retained resources,
64 prepares and 64 synthetic close ACK writes. Ingress/inFlight/sessions peaked
at 6/6/6 under unchanged 16/6 limits and zero relay wait budget.

The batch with drain lasted 211.656 s: **18.1426 completed reviews/min**.
First-model-entry to publication p95 was 16.7258 s; Action launch to exit p95 was
21.3213 s. This is an overlapping finite cohort, not 64 simultaneously active
reviews or maximum sustainable throughput. Costs were 15.6101 request-slot s and
17.0276 retained-allocation s/review. Resource-only bounds 0.38437 and 0.93965
reviews/s extrapolate those costs; neither is observed system throughput.

| Profile / simultaneous offers | Completed | Unknown | Model entries | Qualification                                           |
| ----------------------------- | --------: | ------: | ------------: | ------------------------------------------------------- |
| Ordinary / 1                  |         1 |       0 |             7 | Single passed                                           |
| Ordinary / 6                  |         4 |       2 |            35 | Failed; resource costs null                             |
| Ordinary / 16                 |         8 |       8 |            56 | Failed; 30 ingress refusal attempts                     |
| Ordinary / 32                 |         5 |      27 |            42 | Failed; upstream/protocol failures                      |
| Ordinary / 64                 |   Unknown | Unknown |       Unknown | SIGKILL before final report, including isolated attempt |
| Mixed slow / 1                |         1 |       0 |             7 | Single passed                                           |
| Mixed slow / 6                |         5 |       1 |            35 | Failed; censored cohort                                 |
| Mixed slow / 16               |         5 |      11 |            56 | Failed; 30 ingress refusal attempts                     |
| Parallel v4 / 1               |         1 |       0 |            14 | Single passed                                           |
| Parallel v4 / 6               |         4 |       2 |            56 | Failed; 33 ingress refusal attempts                     |
| Parallel v4 / 16              |         6 |      10 |            84 | Failed; 101 ingress + 2 inFlight refusal attempts       |

Slow is mixed: only the first request of the entire fixture holds SSE 60 s;
all other requests use 2 s. The four completed ordinary neighbors had p95
17.695 s (slow6) and 18.052 s (slow16); unknown counts 1/5 and 11/15 prevent a
healthy mixed-cohort/fairness claim. Parallel16 authorized only three workspaces.
Slow32/parallel32 also interrupted; larger/sustained slow/parallel remain unqualified.

PG readback/safe diagnostics exposed admission SSI; a separate debug cohort also
localized post-model finalization failure to SSI while inserting OutboxEvent.
The exact finalization error suffix was reconstructed, not fully recorded by
the original allowlist. These are control-plane findings. Actual relay refusals
also occurred. Unknown originals with model entries remain accounted for;
physical drain/ACK does not prove completion. SIGKILL is observed, but OOM as its
cause is unproven without host/cgroup evidence. Paced64 does not replace burst64.

## Real-time qualification: interrupted and unqualified

The planned steady workload was 15 warm-up originals followed by 871 measured
originals over 3600 s at 14.5141/min. The plan asks for 80% of measured sustainable
rate; this schedule uses 80% of a finite batch reference. Even a complete pass
would establish that lab rate only, not sustained 18.1426/min, maximum capacity
or full Stage A acceptance. Its single-reference latency limit was 24.2393 s.

| Scenario                                                         | Actual disposition                                                                                                                        |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Steady: planned 871 measured originals / one hour                | Interrupted before final report; no complete measured outcome accounting, latency distribution or final resource snapshot. Not qualified. |
| High/recovery: planned 182 originals / 300 s, then 137 / 900.4 s | Initial attempt interrupted before confirmed measurement; no subsequent scenario started. Overload/drain acceptance remains unfulfilled.  |

Initial simultaneous steady/overload attempts are retained as interrupted,
unqualified records. Steady then restarted alone at 2026-12-03 19:57:50 UTC
(21:57:50 Kyiv). At 20:21:59 UTC (22:21:59 Kyiv), the polling tool reported
`aborted by user`; the executor session inventory was empty and the PG run lock
was free. This is the observed cancellation evidence, not a completed hour.
No later long run was started and no completion-time forecast remains active.

Post-stop PG readback recorded 323 authorizations, 322 executions, 318 completed
executions and 318 publications, including the 15 warm-up originals; five
authorizations remained active and four executions running. The 28 preceding
progress samples reached 315 publications. These observations preserve partial
progress; they do not establish actual offered count, complete measured outcomes,
zero losses, final latency, resource drain or a sustained-rate PASS. Those values
remain unknown/null in `load/steady-hour/interrupted.json` in the evidence archive.

The measured source 3d567615 did not enforce Node equality when reusing a baseline
or per-phase producer lag in its overload boolean gate. Small follow-up guards
for both were applied after the load-source freeze. They do not remeasure or
retroactively qualify these reports; the interruption retains last-known source 3d567615.
Scheduling lag remains generator timing, not production queue wait; a future drain
estimate must identify its batch-rate assumption and actual arrival/finish times.

## Remaining limits and Stage B decision

A is implemented and partly qualified; burst/profile qualification partly failed.
B is deferred because representative sustained relay-first saturation or App-first
starvation with downstream headroom is unproved. Transient relay refusals, an
artificial 2x stream, upstream SSI and host termination do not establish that
trigger. No queue, inference retry, workflow replay, TTL extension or pause change
was introduced. If B is later justified, atomic original-intent terminalization
versus late OIDC authorization is required before releasing a start permit.

Production inflow p95/p99, pre-workflow/runner queue, DB pool wait, subscription
limits and Native/provider headroom are unmeasured. ACK-write latency is synthetic
server finish, not client receipt or physical custody. RSS covers one harness,
excluding child Actions/Codex, PG and total host memory; lock metrics count
sampled waiters, not wait-duration percentiles. Refusals count attempts, not
original reviews. Current successful rows cannot substitute for unknown originals.
In v2 reports, `offeredToEndMs` starts at scheduled arrival and includes generator
lag; the separate lag/preparation fields distinguish the actual offer boundary.

Historical test/fixture estimate: 700–1,200 changed lines. Before final report and
evidence edits, tests/fixtures/CI/tooling grew by **2,637 net lines**; production
changed by **+110/-6**. This exceeds the estimate and includes fixture extraction,
guarded PG setup, finite phases and provenance/reporting. It does not waive
incomplete acceptance or expand scope to a scheduler or horizontal scaling.

## Rollout

1. Verify focused telemetry/relay checks, shared-relay workload results and
   applicable checks against the exact candidate. Keep short fixture runs,
   real-time load/soak, and real Gateway/Native evidence separate.
2. Install the qualified API through the existing release process. Preserve
   current `maxSessions` and `maxInFlight`, profile configuration, runtime
   permissions and all retained work. No schema or Action activation is needed.
3. Verify the existing saturation log contains only bounded numeric resources
   and finite refusal reasons. Read current occupancy together with elapsed
   observation time; counters restart with the API process.
4. Run any rollout canary in the existing disposable App-first repository.
   Do not infer production capacity or provider quota from fixture latency.

## Rollback

Use the normal API drain/recovery and release rollback procedure. The change
adds no durable state. Rolling back observations does not authorize forgetting
retained capabilities, unknown effects or outstanding original cleanup.

## Environment rollout status

- Staging: pending; no deployment performed.
- Production: pending; no deployment performed.
- Production capacity and full multi-profile acceptance: not claimed.
