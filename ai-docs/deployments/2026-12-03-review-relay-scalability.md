# Shared review relay capacity qualification

- Task ID: `2026-12-03-review-relay-scalability`.
- Goal: expose shared-relay pressure and preserve review completion through proven transaction rollbacks while keeping original identities and effect boundaries.
- Affected deployment targets: API and worker for relay/recovery changes, plus Web for bounded Skills-readiness diagnostics; the disposable laboratory tools are not production activation steps.
- Historical tooling reference: `31e1d27409d006db76ff0bbf78514bb807a739b1`; the later publication correction has a separate source boundary in [PR #1056](https://github.com/777genius/review-router-ai/pull/1056).
- Dependencies: ordinary coordinated server release through the existing release process; no new migration or Action activation.
- Implementation: PR #1056 merged as `83a5f96f2b81b4f0e5d6c217a8711ff6d0ef1b50`; the E2E-only follow-up #1061 merged as `bc60ce4a51bc80ecf8a9aef694b935ccb4b9a529`.
- Last updated / qualification snapshot: `2026-12-06`; this is evidence time, not a release or deployment receipt.

## Environment status

| Environment | Status     | Actual deployed version / image | Last verified | Next step                                                                                  |
| ----------- | ---------- | ------------------------------- | ------------- | ------------------------------------------------------------------------------------------ |
| Staging     | `pending`  | Not verified for this task      | Not verified  | Select an authorized release, retaining the laboratory qualification limits below.         |
| Production  | `deployed` | Not verified for this task      | Not verified  | Reconcile the actual fleet and complete the authorized coordinated API/worker/Web rollout. |

No deployment was performed in this task. `pending` does not assert that an environment is absent or describe its unrelated currently installed version.

Stage A and its bounded E2E follow-up are merged and accepted with recorded limits.
The final workload on `f545b2560604d60322c40ac29e2b417b7734a65e` passes all 19
selected matrix assertions, strict64/64, a 466/466 real hour and 170/170
overload/recovery. Nine diagnostic burst cohorts remain incomplete; across all
15 bursts, 357 originals comprise 139 completed, 216 unknown and two
`failed_known` outcomes. These are not complete-cohort capacity passes.
The plan's step 5 closes A with explicit passed and unpassed criteria; both the
causal trigger for B and evidence that B is unnecessary remain unestablished.
Production capacity, App-first queue/fairness and maximum sustainable rate remain
unqualified. The completed c756 series below is a historical checkpoint, with
its original results preserved separately from final-source evidence.

## Final implementation and qualification (2026-12-06)

The verified main snapshot is
[`2361e8cc5eb5a3906c972b3eb64f127d5f44022e`](https://github.com/777genius/review-router-ai/commit/2361e8cc5eb5a3906c972b3eb64f127d5f44022e).
This records source readiness, not a selected release or an installed image.

| Change                                                                                                   | Verified delivery                                                                                                | Deployment consequence                                                                                         |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| [#1056: relay diagnostics and bounded recovery](https://github.com/777genius/review-router-ai/pull/1056) | Merged as `83a5f96f2b81b4f0e5d6c217a8711ff6d0ef1b50`; final PR source `f545b2560604d60322c40ac29e2b417b7734a65e` | Ordinary coordinated API/worker/Web code rollout; no task-specific migration or Action activation.             |
| [#1061: Identity joint-worker launch](https://github.com/777genius/review-router-ai/pull/1061)           | Merged as `bc60ce4a51bc80ecf8a9aef694b935ccb4b9a529`                                                             | E2E fixture and its README only. Production worker entrypoints are unchanged; no separate environment rollout. |
| [#1060: progress-comment investigation](https://github.com/777genius/review-router-ai/pull/1060)         | Merged as `2361e8cc5eb5a3906c972b3eb64f127d5f44022e`                                                             | Investigation document only; no runtime rollout or claim that the investigated product behavior is fixed.      |

| Evidence                                                                                                      | Physical source and accepted result                                                                                                                                         | Boundary                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Final capacity workflow 47544663416](https://github.com/777genius/review-router-ai/actions/runs/47544663416) | `f545b256`; 19/19 assertions, strict64/64, 466/466 measured originals plus eight warm-up originals over a real hour, 170/170 overload/recovery plus eight warm-up originals | Finite laboratory qualification; nine large-burst cohorts incomplete, 216 unknown and two known failures retained.                                                            |
| [Post-fix CI 47591310818](https://github.com/777genius/review-router-ai/actions/runs/47591310818)             | `bc60ce4a`; SUCCESS, 15/15 latest jobs, attempt 2                                                                                                                           | Thirteen physical jobs from attempt 1 and two from attempt 2. The original bootstrap failure and dependent failed gate remain historical failures.                            |
| [Identity 47591310807](https://github.com/777genius/review-router-ai/actions/runs/47591310807)                | `bc60ce4a`; SUCCESS, 10/10 jobs and all eight exporters; 30 actual-host cases / 95 phases and six joint cases for each of native, GitHub and Google                         | Strict worker cleanup passes after #1061. The earlier exit-143 failure remains recorded; no live-provider acceptance or unexported successful numeric exit/signal is claimed. |
| [Main CI 47628966154](https://github.com/777genius/review-router-ai/actions/runs/47628966154)                 | `2361e8cc`; SUCCESS, all 15 jobs in physical attempt 1, including both installer platforms                                                                                  | Terminal workflow metadata updated on 2026-12-06 at 13:56:10 UTC. This is fresh CI on that main snapshot, not fresh Identity/capacity execution or deployment evidence.       |

The final capacity artifact is
[`15947293101`](https://github.com/777genius/review-router-ai/actions/runs/47544663416/artifacts/15947293101):
780,308 bytes, SHA256
`628ad6446ef1e6702279f0b8031a6605b2a784264ec010719d30d229fafbb2e0`.
Strict64 calibrates μ = 9.694764216 reviews/min; it does not establish a maximum.
The real-hour first-model-to-publication p95 is 15.425879 s. Overload completes
97 + 73 measured originals; backlog 5 drains in 14.644759 s. Physical drain does
not convert unknown effects or partial outcomes into successful reviews.

The final scoped acceptance is `PASS_WITH_RECORDED_LIMITS`. Seven other owner
workflows retain their successful executions on `83a5f96f`; the unchanged-input
comparison covers 82 files and 27 owned subtrees through the E2E-only fix.
The only subsequent change from `bc60ce4a` to `2361e8cc` is the investigation
document. The source comparisons and complete workflow/evidence links are in
the final-state block of PR #1056; original executions keep their original SHAs.
Neither this documentation refresh nor the successful CI qualifies a different
runtime source, production provider capacity, native conversation release or
physical Memory forget. Reconcile the actual release candidate and existing
release gates before rollout.

## Implemented scope

The change adds fixed-cardinality relay observations and a shared compiled-Action/
PostgreSQL laboratory runner. It also fixes observed SQL abort paths with bounded
whole-transaction retries in authorization and execution finalization. At most five
attempts are allowed, only on structured serialization/deadlock rollback evidence.
These are implementation guarantees, not guarantees enforced by this record; re-check
the companion source and its tests together before relying on these limits in any release.
The limits are enforced by `authorizationTransactionRetryLimit` in
`packages/features/review-run-control/src/infrastructure/prisma/prisma-review-run-authorization-repository.ts`
and `transactionRetryLimit` plus `isRetryableFinalizationConflict` in
`packages/features/review-executions/src/infrastructure/prisma/prisma-review-execution-store.ts`.
Each attempt preserves original IDs, runtime snapshots, fences and absolute deadlines.
Commit-unknown, network and domain failures do not authorize workflow or provider replay.

Publication keeps its existing three-attempt SQL transaction limit in
`packages/features/review-publishing/src/v2/infrastructure/prisma/prisma-review-publication-repository.ts`
and now uses the same structured rollback classification. Before an external effect, unavailable
storage or freshness facts at `beginOperation` leave the operation retryable instead
of falsely recording supersession. Actual typed domain rejections retain their
terminal result, and possible external effects retain ambiguity handling. A retry
reconciles the same durable operation/attempt and absolute deadlines, including a
lost response after a committed begin; it does not infer that the prior SQL rolled
back or authorize a duplicate SCM mutation.

Deployment affects API and worker owners of those paths. The same PR also changes
[`apps/web/src/server/repository-skills-readiness.ts`](https://github.com/777genius/review-router-ai/blob/83a5f96f2b81b4f0e5d6c217a8711ff6d0ef1b50/apps/web/src/server/repository-skills-readiness.ts):
Web emits bounded `repository_skills_readiness_unavailable` diagnostics with
stage/error classification. Its advisory `unknown` fallback is preserved, and a
logging failure does not change the response. Include Web to deliver that change.

This task adds no schema, durable
scheduler/state, admission queue, public HTTP endpoint or Action ABI. Relay limits
remain 16 sessions / 6 requests. Compiled Action stays at
`a24b2a25d36334a66e6d0a3db6e8cb5a4ff2eef3`, bundle SHA256
`4d447abdb67af3631da69ef35eaadcbf11bbd4a0a92dd6af0af2a37daf74ac78`.
Counters are observations: refusal attempts, physical close custody, publication
and model-effect knowledge remain distinct.

## Completed c756 qualification and limits

The runtime source for this completed checkpoint is `c756eb40eba3516a5b25db93b50c1c8c3488900b`,
tree `a28cd081645550b74db0cbb1fc279485a0fa7c33`. The full
[Relay workflow 47360733852](https://github.com/777genius/review-router-ai/actions/runs/47360733852)
and its capacity/smoke jobs finished successfully on attempt 1. Capacity raw
timestamps span **15:24:49.152–17:16:57.365 UTC on 4 December 2026**. The capacity
runner uses `node-direct`; the separate 50 ms functional smoke uses Vitest.

The c756 results below remain historical evidence and do not qualify the later
final PR source. Final-source qualification, merge and actual-main verification
are recorded separately in [the 2026-12-06 snapshot](#final-implementation-and-qualification-2026-12-06).

All 26 raw capacity JSON files were checked against the original artifact ZIP
(777,698 bytes, SHA256 `b69053fa1f33dca340a1e0e6f968fcbd117671500ab680077287c984b18c7b12`).
Two independent readbacks verified the formulas, outcomes and source boundary:
26 immutable runtime files × 3 snapshots × 19 reports = **1,482 matching digests**.
Every report retains one production API/worker pool max12, a separate observer
pool max1, a successful observer preflight, worker health, complete physical
relay drain and zero synthetic Native fixture residue. Returned, thrown and
recovery worker failures are zero.
The old213 burst64 connection-timeout failures did not recur in this series;
this does not prove the sampler was their sole historical cause.

The host has four logical CPUs, AMD EPYC 9V45, 16,759,431,168 bytes of memory,
Node24.21.0 and PG17.10. Fixed Action heap parameters remain old128/semi4 with
the shared compile cache; the synthetic agent remains old32/semi1. Relay limits
remain 16/6, ordinary modeled service delay 2,000 ms and worker polling 200 ms.
The fixture has four workspaces; parallel uses two reviewers, and slow uses a
60,000 ms first request. Host/runtime differences prevent causal performance
comparisons with earlier series.

| Current proof                 | Observed result                                                                                                         | Qualification boundary                                                                                                                           |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Hosted regression and smoke   | 447/447 regressions and 2/2 smoke cases; seven originals/publications, 49 model entries and seven ACKs                  | Functional 50 ms plumbing; actual synthetic checkout `ea305db98fc40cdb811bfcedb75d59f59ae83d5d` has exactly the c756 tree                        |
| Strict single and staggered64 | 1/1 and 64/64; 398.694596482 s for 64                                                                                   | Fresh calibration μ = 9.631432263902 reviews/min; 6,000 ms stagger, not simultaneous burst64 or maximum throughput                               |
| Real hour at 0.8μ             | 463/463 plus eight separate warm-up originals; target 7.705145811/min, observed 7.679411331/min through drain           | All actual offers inside 3,600,000 ms; rate/latency/health/drain gates pass                                                                      |
| Overload/recovery             | 170/170: 97 at 2μ over 300,000 ms, 73 at 0.5μ over 900,400 ms; eight separate warm-up originals                         | Backlog 7 drains in 19.817216347 s against 131.221664471 s allowance                                                                             |
| Real Gateway/Native custody   | Four selected private/public executions on Node24.21.0/26.11.1, each with one publication                               | Original paid turn preserved; held close ACK denies a successor; one identical successor only; functional custody, not capacity                  |
| Identity actual host          | All 30 required cases and 95 phases pass; all six process/environment cleanup rows and two authority shutdown rows pass | Current source and new adoption cases; external-provider acceptance remains false; successful worker cleanup does not expose a numeric exit code |

The hour's Action-launch→publication p95 is **20.555780867 s**, below its fresh
single-baseline limit **29.6025765165 s**. First-model→publication p95 is
16.505603100 s against 24.2808451455 s. Scheduling-lag p95 is 1.647161 ms against
400 ms, and HTTP/protocol failures are zero. The 463 measured originals account
for 3,241 model entries; with warm-up there are 3,297 entries and 471 preparations/ACKs.
`laboratorySustainedRateQualified=true`; the broader `planSteadyQualified` and
`sustainedRateQualified` remain false because the App-first and post-admission
boundaries are not measured.

Overload/recovery records **62 HTTP503 attempts**: ingress 1 and inFlight 61;
six precede publication and 56 follow it. These are not 62 rejected originals.
The retained phase observations identify Responses for the six early failures;
they do not identify the endpoint of the later 56. All 170 measured originals
complete, with 1,190 measured model entries; including warm-up there are 1,246
entries and 178 preparations/ACKs. Recovery timing, worker health and physical
drain pass without changing the existing gate.

### Incomplete burst cohorts retained

Each cell is **completed / failed_known / unknown**. The 15 diagnostic burst
assertions pass their accounting contract; that contract does not require every
offered original to complete. Every 16/32/64 cohort below remains incomplete,
with resource-cost and throughput-ceiling outputs unavailable.

| Simultaneous originals |    Ordinary | Parallel reviewers | Slow stream |
| ---------------------: | ----------: | -----------------: | ----------: |
|                      1 |   1 / 0 / 0 |          1 / 0 / 0 |   1 / 0 / 0 |
|                      6 |   6 / 0 / 0 |          6 / 0 / 0 |   6 / 0 / 0 |
|                     16 |  12 / 0 / 4 |         11 / 0 / 5 |  12 / 0 / 4 |
|                     32 | 12 / 1 / 19 |        12 / 0 / 20 | 14 / 0 / 18 |
|                     64 | 13 / 0 / 51 |        12 / 0 / 52 | 12 / 0 / 52 |

Across all 15 bursts, 357 originals comprise 131 completed, 225 unknown and one
`failed_known`. Ordinary32 row26/workspace2 retains `partial`, `blocked_partial`
and `partial_coverage_published`, two completion attempts, one partial publication,
seven Native entries, exit1/signal null and no physical residue. Its one
publication is not a successful completion: the cohort has 12 completed originals
and 13 publications. Retained observations show authorize500 `ambiguous_outcome`,
then successful authorize/checkout, 15 Responses503 `relay_saturated`/
`not_dispatched`, six200 responses and a final null response observation.
No bounded deadline/root-cause code is retained. The evidence proves this partial
outcome, not its cause or a specific component defect. The harness field
`actionExited=false` denotes unsuccessful `execFile`, not a surviving child.

Ordinary/parallel/slow6 launch→publication p95 is 29.327106688/46.409001447/
84.662108396 s. Even complete parallel6 retains 97 HTTP503 attempts. Complete
small cohorts therefore do not imply an error-free HTTP path; larger burst
HTTP500/protocol failures also remain in the raw reports.

### Passed criteria, open limits and source custody

The strict64 baseline reports 15.691892011 request-slot seconds and 17.160023814
retained-allocation seconds per completed review. Algebraic ceilings are
6/15.691892011 = 0.382363070 reviews/s and 16/17.160023814 = 0.932399638 reviews/s.
These are resource-accounting bounds, not measured maximum sustained capacity.
Only the ordinary profile has a qualified real-hour laboratory run.

Mean overload inFlight is 5.268671080/6 and weighted host CPU is 70.6110963%;
42/58 fully contained pressure intervals retain refusals. The first recorded
peak at six precedes the first retained refusal; no sampled CPU value reaches 90%.
Those observations do not separate relay service, child Action execution, SQL
pool wait or scheduling causes. App-first queue age/fairness, post-admission
end-to-end latency, real subscription/provider capacity and production arrival
series remain unmeasured. `firstLimiterEstablished`, `stageBTriggerEstablished`
and `stageBUnnecessaryEstablished` all remain false. No queue is added.

| Criterion                                                                | Current disposition                                                      |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| Finite 19-case matrix, source/topology consistency and worker health     | PASS, independently checked                                              |
| Strict calibration, real-hour laboratory rate/latency and overload drain | PASS within the fixed fixture                                            |
| Completion of every diagnostic burst cohort                              | NOT PASSED: nine incomplete cohorts and one known partial outcome remain |
| App-first queue/fairness and full plan steady-state qualification        | NOT MEASURED / not qualified                                             |
| Causal first limiter and conditional B trigger or lack of necessity      | NOT ESTABLISHED                                                          |
| Production capacity and staging/production rollout                       | NOT QUALIFIED / pending                                                  |

All **nine owning workflows** on c756 attempt 1 completed successfully. A fresh
GitHub inventory at 17:44:07 UTC confirms both required checks, `Quality Gates`
and `Dedicated Release Authority PG17 contract`, on the exact head and GitHub
Actions app15368. Main CI has 14 successful jobs and the expected PR-only skip
of the full private PG16→PG17 rehearsal. Identity has all 10 successful jobs,
including every step of all eight exporter shards; it closed at 17:40:12 UTC.

| Owning workflow                             | Completed run                                                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------- |
| CI                                          | [47360733867](https://github.com/777genius/review-router-ai/actions/runs/47360733867) |
| Identity R0 compatibility E2E               | [47360734034](https://github.com/777genius/review-router-ai/actions/runs/47360734034) |
| Review relay scalability smoke and capacity | [47360733852](https://github.com/777genius/review-router-ai/actions/runs/47360733852) |
| Hindsight native qualification              | [47360734090](https://github.com/777genius/review-router-ai/actions/runs/47360734090) |
| Account Gateway long-run P115               | [47360733953](https://github.com/777genius/review-router-ai/actions/runs/47360733953) |
| Account Gateway operator grants S           | [47360733964](https://github.com/777genius/review-router-ai/actions/runs/47360733964) |
| Unified OCR acceptance                      | [47360733841](https://github.com/777genius/review-router-ai/actions/runs/47360733841) |
| Memory authority and delivery               | [47360733911](https://github.com/777genius/review-router-ai/actions/runs/47360733911) |
| Skills browser acceptance                   | [47360733787](https://github.com/777genius/review-router-ai/actions/runs/47360733787) |

The current source includes migration174 from main;
older213 measurements and its 27 host cases do not qualify it. Focused local
Identity13/13 and observer 62 unique cases also remain precommit evidence: one
initial CLI dependency-resolution failure and a separate interrupted lint
attempt are preserved, not renamed as clean-c756 executions.

The [4 December summary](evidence/2026-12-04-review-relay-scalability-continuation.json),
[manifest](evidence/2026-12-04-review-relay-scalability-continuation-manifest.json)
and [JSON archive](evidence/2026-12-04-review-relay-scalability-continuation-reports.tar.gz)
contain **285 JSON payloads**: all 194 predecessor payloads byte-for-byte, their
full historical summary and hash-only boundaries, plus 91 explicitly selected
current proofs. Expanded payloads total 33,083,057 bytes; the archive is 3,355,442
bytes with SHA256 `861ddde83912b6260acd08fc4bdec0869632950ced207b22f91792dde2eda973`.
The manifest separately records 81 new verified hash-only references. Two archive
builds are byte-identical, and every archived member matches its recorded bytes.
Primary
capacity audit SHA256 is `240466b46ec0d0de5482bfda2e25b63640cacf9aa97143f5bf32436ce129c97a`;
the separate formula/source readback is
`0f0969d8d35cd69dd91970d1e73d7de091ac4a2438437d6453e78fa0b331db0b`.
The final evidence-only commit must preserve every tracked path/mode and every
blob outside the seven declared documentation/evidence files. Its immutable
source guard and fresh owning CI are additional gates; neither is implied by
this c756 workload record.

## Completed evidence and source boundary

The following sections preserve historical checkpoints. Their actual source
identities, failed outcomes and qualification limits remain unchanged.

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

The a07 fixture corrections preserve absolute phase/case deadlines and raw
reports. A prior timed-out Vitest callback settles before the next reset; host
cadence uses independent monotonic time; workload timing stops before diagnostic
I/O; steady and recovery offers stay inside their own windows. Forty-four unique
focused cases passed: 23 observation/schedule, 18 CLI/settlement and three controlled
overlap cases. Scoped strict checking, lint and formatting passed. A separate
full-API compiler attempt ended with SIGKILL of unestablished cause and remains
negative evidence.

Clean `a07f4811e4017c21cc93a8ae3554ee6ee58b2aea` passed the actual Vitest
ordinary 1/6 adapter: two selected cases, seven originals/publications, 49 model
entries and seven close ACKs, with matching 25-file source snapshots and normal
PG17.12 shutdown. The first ignored auditor rejected the full PostgreSQL version
string; its false result and launcher exit 1 remain preserved. Vitest and PG stop
exited 0. Corrected independent readback checked unchanged raw files without
rerunning the workload. Reduced 50 ms delays qualify plumbing only.

Hosted smoke in [run 47271379372](https://github.com/777genius/review-router-ai/actions/runs/47271379372)
passed 434 regression cases in 18 files and both ordinary 1/6 cases. Its actual
source is synthetic merge `c0b1837624f8250f748537ae43ad63eade8d3f68`; official Git
tree readback matches a07 without renaming that source. Node24.21.0 / PG17.10 /
Vitest produced seven originals/publications, 49 model entries and seven close
ACKs; worker and HTTP failures were absent and physical residue was zero.
One original recorded four completion attempts; all originals durably completed.
Artifact `15812998090` contains four unchanged raw JSONs. Its ZIP is 15,807 bytes,
SHA256 `e39c07f42e60f675c63d6293ca381af74348caeeb6093fc7ac74bf1d4d70a34a`.
This is functional evidence, not a capacity baseline.

The a07 full tooling and Identity actual-host checks exposed seven missing
`NODE_ENV` errors before actual-host runtime. Next's ambient declaration requires
that property in `NodeJS.ProcessEnv`; the test helper's parameter contains only
overrides. Its correction to `Partial<NodeJS.ProcessEnv>` leaves the complete
child-environment merge, runtime behavior and assertions unchanged. Nine focused
regressions, lint and strict checking with the real Next declaration passed.
The local full-tooling attempt ended with SIGKILL of unestablished cause, not a
PASS. Pinned esbuild produced identical 6,954-byte JavaScript before and after:
SHA256 `cfbd877ea86cdf236590aeb6149f1b685223940452598f2b5877a6664cce7817`.
Fresh full CI on the published correction remains a separate requirement.

Completed artifacts: [continuation summary](evidence/2026-12-03-review-relay-scalability-continuation.json),
[exact manifest](evidence/2026-12-03-review-relay-scalability-continuation-manifest.json),
and [allowlisted JSON archive](evidence/2026-12-03-review-relay-scalability-continuation-reports.tar.gz).
The manifest records every file hash and archive hash. Raw process/provider logs,
credentials and request bodies are excluded. The [historical machine summary](evidence/2026-12-03-review-relay-scalability.json) and original
[38-JSON archive](evidence/2026-12-03-review-relay-scalability-reports.tar.gz) remains
unchanged at SHA256 `e43c911c646b2a7e600a3f897c21c84498a83887827087059a78a374ee9d40d2`.

A separate [4 December continuation summary](evidence/2026-12-04-review-relay-scalability-continuation.json),
[manifest](evidence/2026-12-04-review-relay-scalability-continuation-manifest.json)
and [JSON archive](evidence/2026-12-04-review-relay-scalability-continuation-reports.tar.gz)
first retained **137 unique JSON records**, now nested unchanged in the current
continuation. The original 62 retain their exact bytes,
source paths and historical summary: 14 functional raw proofs, 12 metadata
references, their descriptor, five hosted-smoke records, and 26 raw a07 capacity
reports/receipts plus four bounded audits. Another 58 records preserve current77
functional, custody, CI and capacity evidence, including every failed load case.
The final 17 contain the bounded bootstrap diagnostic and both local compiler
attempts. Both compiler processes ended with SIGKILL and no TypeScript diagnostics;
their cause is unestablished and neither is a PASS. Lint, format and diff checks
passed; the candidate still requires full owning CI. Nested log/source references are hash-only boundaries,
not claims that those raw logs are included. The preceding 188-record archive
remains byte-identical at SHA256
`e6ab1e036af38cd3abe9f94ea453b05d7336fc97d5283c30b3b9799380cc9ad0`.
Each continuation retains actual source identity; none retroactively qualifies
the subsequent runtime correction.

## Capacity results and retained negative evidence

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

The a07 experiment predeclared baseline arrivals at six seconds, retaining the
failed three-second source38 cohort separately. Strict 1/64 completion and drain
on that same source/host remained prerequisites for both long phases. Simultaneous
bursts and acceptance gates were unchanged; its positive result qualifies only
the measured lower-rate profile, and nominal 2x input alone does not prove saturation.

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

### Exact a07 capacity series

The [a07 run](https://github.com/777genius/review-router-ai/actions/runs/47271379372)
finished on 2026-12-04 at 07:31:48 UTC with **16 selected cases passed / 3 failed**.
It produced all 26 expected JSONs: 19 case reports, six phase receipts and the
matrix summary. The artifact is [15819368827](https://github.com/777genius/review-router-ai/actions/runs/47271379372/artifacts/15819368827),
769,139 ZIP bytes, SHA256
`9ba867b1a49955e7826c0395d133d0ca39dc6a45ef145e66da9ce276bba728af`.
Every extracted byte matches the ZIP; all 1,425 comparisons of 25 runtime source
digests across three snapshots in each report match immutable a07 Git blobs.
The same sequential matrix job used four AMD EPYC 9V74 CPUs, 15.61 GiB RAM,
Node24.21.0 / PG17.10, node-direct and an actual heap limit of 738,197,504 bytes.
A shared job proves the same-run host boundary; reports do not independently
fingerprint each host.

| Phase                 | Case result         | Interpretation                                                |
| --------------------- | ------------------- | ------------------------------------------------------------- |
| Ordinary 1/6/16/32/64 | 4 passed / 1 failed | Case64 retained an early worker recovery failure              |
| Parallel 1/6/16/32/64 | 4 passed / 1 failed | Case64 retained an early worker recovery failure              |
| Slow 1/6/16/32/64     | 5 passed            | Accounting only; case64 had 12 completed / 52 unknown         |
| Strict baseline 1/64  | 2 passed            | Both complete and drained, healthy worker, six-second cadence |
| Real-hour steady      | 1 passed            | 463/463 measured originals; laboratory qualification only     |
| Overload / recovery   | 1 failed            | 170/170 completed; one recovery offer was 1.033358 ms early   |

Accounting PASS does not mean zero-loss. Ordinary32 and slow32 each retained
11 completed, one failed-known and 20 unknown originals; parallel6 retained
five completed and one unknown. Both failed-known rows are persisted terminal
partial outcomes with a successful partial publication (`partial_coverage_published`):
ordinary original12 has seven Native entries; slow original27 has one. Each has
one publication and a fully drained preparation. Both record exit1 and one retained
500 `ambiguous_outcome` followed by retained 503 `not_dispatched` refusals.
The 16-entry HTTP cap is not a full history, and exact Action failure cause was
not retained. These are correctly counted incomplete reviews, not successful
cohorts; an additional production defect is not established by those records.
Every original remains in the raw reports.
The two burst64 failures each contain one returned `review_v2.recovery`
Error with a cause before the first observed authorize. Their original message
was not retained, so its historical cause is unknown; nearby later SQL
serialization logs do not establish it.

The single baseline completed in 20.707 s with seven model entries.
Baseline64 completed all 64 originals, 64 publications and 448 model entries
in 398.648 s, yielding μ = 0.1605426439255561 reviews/s.
Both were healthy and fully drained with observed peak sessions/inFlight of
1/1 and 3/3 respectively. The raw single/64 hashes are
`98dccbfb95072a7e04b6a36174bef7c5c3902b6df0b141eced2b34c8fa5709f0` and
`c365976e8f304f86fb04271ec51a78e54f8f06dadca630b20e30d9708e54be23`;
both long-phase references match those exact bytes.

Steady offered **463 measured originals over a full 3,600,000 ms hour**, after
eight separate warm-ups, at 0.8μ = 7.706047 reviews/min.
All 463 completed with 463 publications and 3,241 measured model entries;
wall time including drain was 3,617,387.893 ms (06:09:45.644–07:10:03.032 UTC).
Actual completion rate was 0.127992909/s against a floor of 0.127571873/s.
First-model-to-publication p95 was 16.230 s against 23.711 s; Action-launch-to-
publication p95 was 20.897 s against 30.076 s. Every offer was inside the hour,
scheduling lag p95 was 0.586 ms against 400 ms, and worker, HTTP, protocol and
relay-refusal failures were zero. Physical currents and Native residue were zero.
This establishes `laboratorySustainedRateQualified: true`, while the unmeasured
App-first metrics remain null and `planSteadyQualified`/`sustainedRateQualified`
remain false.

Overload/recovery completed all **97 + 73 measured originals**, 170 publications
and 1,190 measured model entries, with eight warm-ups separate.
Worker health, model accounting, latencies, scheduling-lag gates and physical
drain passed. Backlog at recovery was eight and drained in 22,845.736 ms against
149,892.991 ms allowance. Only `recoveryOffersWithinPhase` failed:
original105 was offered at monotonic 378336.031955 ms, before its scheduled
phase boundary 378337.065313 ms. The 1.033358 ms early wake-up of the one-shot
fractional timer is retained as a failure, never changed to a historical PASS.

### Continuation corrections and their source boundary

The generator now waits for the same absolute monotonic target, rounding each
positive timer wait upward and rechecking after waking. It uses that helper for
arrivals, warm-up end and measured end. Rates, original counts, strict phase
bounds, deadlines and drain/accounting remain unchanged; no tolerance was added.

The workload fixture previously returned without awaiting its first maintenance
pass. It now awaits exactly one observed pass before starting the background
interval and returning the fixture, checking the original case deadline before
and after settlement. Returned and thrown failures remain visible; the error
latch is not cleared. There is no retry, renewed timeout or promise race.
This is a verified readiness gap, not proof of the historical burst64 cause or
a claim that every connection in the pool has been warmed. The exact pinned
pg-pool connection-timeout message receives a finite diagnostic code, without
exporting messages or adding a production retry predicate.

The combined continuation passed **46 unique focused tests**: 11 scheduling,
nine CLI/environment, ten fixture and 16 diagnostic cases. Lint and formatting
passed. After replacing a new test-only ES2024 Promise API with an ordinary
Promise, the same ten fixture cases passed again; they are not ten additional
unique cases. The first four TS2550 errors remain recorded. The following
inherited strict check of all eight changed files, their transitive imports and
the actual Next ambient declaration passed on the unchanged ES2022 floor
(2026-12-04 08:16:30–08:16:47 UTC). This is scoped static evidence, not the full
owning-project compiler or a new load execution.

The a07 main CI had 11 successful jobs, one expected skip and three failures:
Source/Certification, Static Checks and the final Quality Gates all failed the
same seven missing-`NODE_ENV` errors. Identity actual-host stopped at that
tooling prerequisite before runtime; its native/evidence shards passed.
The dedicated PG17 contract and all selected main runtime jobs passed.
The `Partial<NodeJS.ProcessEnv>` correction above addresses the exact type
contract. The timer and readiness changes additionally alter measured runtime
inputs, so the earlier type-only input-equivalence receipt cannot qualify this
combined patch. The current-source results below establish the completed
functional/static/custody checks separately from the failed capacity sequence.
Full capacity acceptance remains **unqualified**; all raw results are retained
and the remaining failures require a measured correction and fresh qualification.

### Historical 77f9734 functional, static and Native evidence

Clean `77f9734a336ac7df9deca3e1d62c60d2ac313c93` passed the local actual-Vitest
ordinary 1/6 adapter on Node24.21.0 / PG17.12: two selected cases, seven completed
originals/publications, 49 model entries and seven close ACKs. All 25 source
digests matched immutable Git blobs, every physical residue was zero, and worker,
HTTP and protocol failures were absent. PostgreSQL stopped normally. This used
50 ms turns and 1000 ms arrivals and is functional evidence only.

[Hosted smoke 47300967452](https://github.com/777genius/review-router-ai/actions/runs/47300967452)
passed 444/444 regression cases in 18 files and both ordinary 1/6 cases on
Node24.21.0 / PG17.10. Its actual source is synthetic merge
`6f7605afbbc59fca92119238e366bb8311ca997d`; official Git Data confirms that its
whole Git tree equals 77f9734 without renaming the checkout. Six source snapshots
match all 25 immutable input digests. All seven originals completed with seven
publications, 49 model entries and seven close ACKs; failure counters and physical
residues were zero. Artifact 15827391021 is 15,548 ZIP bytes, SHA256
`c38ba73884c532ef987087e5de984c5e60e5b899d965168a24e22c329cf3cb7a`.

The [main CI](https://github.com/777genius/review-router-ai/actions/runs/47300967462)
has passed complete Static Checks, Source/Certification, DB Contract/Migration,
the required dedicated PG17 contract, self-hosted E2E, hosted OCI build without
publishing, and all three managed PG17 migration jobs. The former missing
`NODE_ENV` prerequisite has passed the complete owning compiler; earlier local
SIGKILLs retain their original unsuccessful status. Final Quality Gates passed
at 11:49:09 UTC. All nine workflows are terminal: eight successful and one failed
capacity workflow; 33 successful jobs, one failed capacity job and one expected
PG16→17 rehearsal skip. Both required contexts passed on exact head 77f9734.

Source/Certification also produced **four fresh joined Gateway/Native custody
executions** on actual checkout 6f7605a: private/public ingress on each
Node24.21.0 and Node26.11.1, two selected passes and seven unselected cases per
runtime. Action/Gateway/Native pins are a24b2a25/c0bd71fb/8397de16. The pinned and
actually pulled PostgreSQL image is 17.10; these JSONs contain no separate SQL
`version()` readback. Every execution records three spent dispatches, two
completed provider turns, one original Gateway grant and one publication.
Held ACK denies a successor; permitted recovery creates one identical successor
for the attested unpaid request and preserves the original paid turn. All four
canonical Go fixture executions
passed with no skip. Passed owning cleanup and per-runtime PostgreSQL container
removal precede artifact upload; these six JSONs are not a separate process census.

Artifact 15833657595 is 12,944 ZIP bytes, SHA256
`e6b98a3ed73e7a36581c0cafdfbb8ba4dbf3b438dc13941ed267cd9fedc39d6b`.
Its six raw JSONs are byte-equal to their ZIP members. The independent audit binds
source through the actual checkout log, immutable workflow/owning test and the
official whole-tree equivalence receipt; it does not invent a per-report consumer
SHA. Native proof completion was 11:07:41 UTC on Node24 and 11:08:09 UTC on Node26.
Historical f675 executions remain separate. This is current joined custody
evidence, not capacity or production-provider qualification.

[Identity actual-host](https://github.com/777genius/review-router-ai/actions/runs/47300967444)
separately passed full owning tooling, Web and worker strict checks before and
after runtime. Its independently audited artifact has 27/27 actual-host
observations including seven worker cases, 15/15 ordinary PostgreSQL lifecycle
cases and three SSO modes with 6/6 cases each. All 94 captured phases exited zero
with complete capture and drained process groups. App/browser/authority cleanup
and disposal of owned test databases/release role passed. Its full consumer
source census matches 77f9734; runtime materialization has exactly two declared
TEST construction substitutions. Identity Native is distinct from the
Gateway/Native proofs above. All ten workflow jobs, including eight evidence shards, passed;
external social providers, production activation and a new visual review are not
claimed. The 12,329,227-byte artifact 15832282980 has SHA256
`5fafc0f7b1d38aa8b64fa95630322363c1731473085c9c33738ee17e6dedae42`.

### Historical 77f9734 capacity result

The full [capacity run](https://github.com/777genius/review-router-ai/actions/runs/47300967452)
finished at 11:35:18 UTC with **16 selected PASS / 3 FAIL**, no pending cases.
Artifact 15834769658 is 830,197 ZIP bytes, SHA256
`dffceeb6bbca4ff891d6ff202fdb92da4aebff77bc929328d06e4a37b38a827b`.
Its 26 unchanged JSON reports/receipts contain 19 complete source inventories;
all 1,425 digest comparisons match immutable 77 and all snapshots are clean.

Ordinary bursts passed all five accounting checks; negative original outcomes
remain recorded. Parallel64 and slow64 failed worker health after one new
PostgreSQL connection timed out in recovery approximately six seconds after
offers. Both failures precede first authorize/relay/model ingress. Bracketing CPU
samples are 95–100%, with memory available and awaited readiness confirmed.
The exact finite diagnostic identifies pg-pool's new-connection timeout, not a
wait for an existing pool slot. Pool occupancy and connect lifecycle were not
recorded, so this is not proof of the underlying cause or a production retry case.

Strict single/64 baselines passed with full completion and drain. Baseline64
completed in 398,675.307 ms at 9.631898 reviews/min. The real hour offered and
completed **463/463** originals over 3,600,000 scheduled ms, with 3,618,345.155 ms
wall time including drain. Launch→publication p95 was 21,343.685 ms against
30,375.146 ms; first-model→publication p95 was 16,777.930 ms against 23,764.342 ms.
All offers were inside the hour, worker health and drain passed. One HTTP500
`ambiguous_outcome` on original34 ultimately completed with seven entries and
one publication; a zero-HTTP-error claim would be false. This establishes only
the source-bound laboratory sustained-rate result.

Overload/recovery completed **154/170** originals: 12 confirmed predispatch
rejections, three failed-known and one unknown remain. All 73 recovery originals
completed; all 16 negative outcomes belong to the overload phase. All 97+73
offers are inside their original windows, none early; the first recovery offer
was 2.423 ms after its boundary. Worker health and physical drain passed, but
the incomplete cohort leaves overload drain qualification false and resource
costs/drain estimates null. The 168 measured publication events include partial
outcomes and must not replace the 154 completed originals.

Fully contained overload intervals record weighted host CPU 97.05%, compared
with 26.89% in recovery. Parent-process CPU is 0.472 logical core of 3.882 whole-host
cores; the remaining CPU is unattributed to Action, PostgreSQL or other processes.
CPU first exceeds 90% before the first retained 503 but after the first observed
inFlight peak of six. This does not isolate the first limiter. Memory available
stays at least 8.829 GB in those overload intervals.

A single bounded bootstrap diagnostic compared the unchanged compiled Action
under old80/semi1/optimize-for-size and old128/semi4 without optimize-for-size.
Each profile had a separate cold-cache warm-up, followed by measured A/B/B/A:
six valid processes total, each reaching one authorize and the expected exit1
after a controlled 403/never. No PG/model/publication operation was admitted.
Mean CPU to authorize fell from 3,447.450 to 2,206.190 ms (36.0%); observed GC
duration fell from 434.431 to 218.717 ms (49.7%). Mean peak RSS to authorize grew
from 136.033 to 154.436 MiB. CPU includes all process threads; GC event duration
is not direct GC CPU time. Local host conditions differ from hosted CI.

Only the fixed Action generator profile changes to 128/4; the synthetic agent,
priority, bundle, arrival schedule, timeouts and gates remain unchanged. This
measured tradeoff motivates the candidate but does not establish the cause or
resolution of 64-way failure. Existing baseline/hour results are not reused for
the changed profile. Result SHA256:
`a3955177984296de2403be370f8e5b8f50f34ae980b30db436491ea75851cf63`.
Full changed-source qualification is required.

### Completed 21340fd series and observer correction

The [213 capacity run](https://github.com/777genius/review-router-ai/actions/runs/47334288213)
ended at 14:24:16 UTC with **16 selected PASS / 3 FAIL**. Artifact 15851025517
contains 773,733 ZIP bytes, SHA256
`c9c5af7ab07d0e4d1c230389467acbcbb759317c051821a65283fee5a50f6533`.
All 26 raw JSON files and 1,425 runtime-source digest comparisons were checked.
Ordinary/parallel/slow burst64 each recorded one recovery new-connection timeout
before authorize/model ingress; completed/unknown counts are 12/52, 12/52 and
11/53. Each retained its failed worker-health result despite physical drain.
Bracketing host CPU was 90–100% with 8.6–10.2 GiB available memory. Neither those
samples nor the exact pg-pool timeout identify the delayed connection stage.

Strict baselines passed, including 64/64 in 398.869 seconds at 9.62723 reviews/min.
The hour completed 463/463 at 0.8 of that measured rate, after eight separate warm-up
originals. Offers stayed inside the hour; launch-to-publication p95 was 20.291 s
against 30.640 s. Worker health, rate/latency gates and physical drain passed,
with zero HTTP/protocol failures. Overload/recovery completed all 170 originals
(97+73), with phase containment/lag and worker health passing; backlog eight
drained in 22.991 s against 149.976 s. It retained 110 HTTP503 attempts: 32 ingress
and 78 inFlight, 39 before publication and 71 after. These are attempt counts,
not 110 rejected originals. Mean inFlight occupancy was 5.375/6; mean host CPU
was 83.715% in overload and 20.698% in recovery. Earlier hosts differed, so no
causal improvement is attributed to the changed Action memory profile.

Main CI and all six auxiliary workflows passed; smoke passed 444 regressions and
two actual compiled-Action cases. Four fresh private/public Native custody proofs
passed on Node24/26. Identity actual-host failed worker cleanup after all 27 host
cases; exact old exit/signal is unavailable. The three-file correction uses direct
Node ownership and safely serializes owned stop facts, retaining strict failure
for generic exit143, prior exits, forced kill or incomplete group drain. Its 13
focused tests passed on the candidate combined with main ee68af14.

Code inspection found the SQL sampler borrowing the API/worker pool every 100 ms.
The c756 correction gives those observations one separate fixture-owned connection,
completes its first query before offers, and includes it in partial-setup cleanup.
The production pool remains max12; query/cadence, generator profiles, simultaneous
bursts, deadlines and health gates are unchanged. This fixes observer coupling;
the fresh series above records no burst64 worker failures, without establishing
the cause of the historical failures. Integrated main changes the Prisma/schema
and Identity inputs, so neither old213 capacity nor its 27 host cases qualify the
combined source. The new series used the capacity label and all 30 current
Identity host cases; their distinct source boundary is retained above.

The [continuation evidence](evidence/2026-12-04-review-relay-scalability-continuation.json)
retains original bytes, terminal receipts and independent audits. This historical
213 matrix remains 16/19 with three failures; the current matrix passes 19/19.
Full plan/production capacity remains unqualified, and both Stage B decision
flags remain false.

## Conditional B decision and retained failures

Current c756 evidence supports Stage A closure under plan step 5 with the explicit
unpassed criteria above. It does not establish either B decision flag. Historical
series below retain their own observations and are not substitutes for the current
source qualification. The exact38 CI baseline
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

The a07 overload provides finer observations but still does not isolate the
trigger. Its 71 HTTP 503s comprise 66 inFlight and five ingress refusals, with no
session or close-authority refusal. They recur from t=44.536 s to t=309.084 s;
44 of 50 fully contained pressure intervals contain refusals, with mean inFlight
5.534/6 (92.23%). Nine successive samples at six span 40.221 s between endpoints;
sampling is not continuous-saturation proof. CPU reached 90.30% before the first
503 but after the first peak at six, so neither relay-first nor host-first
causality is established. Launch-to-first-Native delay had grown before the first
503; DB pool wait is unmeasured. Small generator scheduling lag and sampled SQL
lock-waiters do not establish absence of child execution or pool contention.
Native p95 remained 2,001.958 ms and close ACK write p95 0.120 ms.

All 97 overload originals completed across the four workspaces (25/24/24/24);
backlog stayed at eight or nine and recovery drained it. Only eight HTTP failures
preceded publication, affecting seven originals which all completed; the other
63 followed already-successful publication. Endpoint was not retained, so no
close/status attribution is inferred. Neither starvation nor absence of a need
for B is proven. The audit keeps both `stageBTriggerEstablished` and
`stageBUnnecessaryEstablished` false. Plan step5 permits completing A with
explicit passed/unpassed criteria when the conditional trigger is not established;
it does not authorize weakening qualification or ignoring a demonstrated trigger.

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

Only after the existing release process authorizes the release, reconcile the
environment's actual installed build and rollout state; `pending` means no
verified completion is recorded and does not prove that the target build is
absent or present. If the target build is already installed, verify it and do
not redeploy. If it is not installed, deploy the reviewed server build coherently
to API/worker owners of authorization, execution finalization and publication,
and to Web for Skills-readiness diagnostics. For production on Hetzner, follow
[the production release steps](../../deploy/hetzner/README.md#steps-in-order): its normal
cohort is Web, API, worker and Skills scan, and its verification checks all four
roles at the requested revision. API/worker-only is not a selector supported by
that release CLI. Use the existing procedure rather than a task-specific deploy
command.

Before a staging rollout, record its authorized host, database/configuration,
readiness URL and applicable release procedure under the existing
[environment separation](../operations/07-environments-and-release-management.md#environments).
The linked Hetzner helper defaults `RR_HOST` and `RR_API_READY` to production
and uses production-specific paths/database settings; changing only `RR_HOST`
does not establish a staging procedure. Use the procedure for the recorded
staging target, and retain `pending` until its prerequisites and checks pass.

No migration is introduced by this task. Reconcile all other applicable task
records and migration prerequisites between the actual installed baseline and
the selected release; that ordinary release check is still required. Preserve
admission settings, relay limits, Action pin and transport contracts. Disposable
database repair and load fixtures are laboratory tooling, not production
migrations/configuration. This handoff does not itself authorize deployment.

Use the existing controlled App-first canary and normal publication/cleanup checks.
Observe bounded retry/fence outcomes, worker progress and relay occupancy/refusal/
cleanup snapshots, and verify the Web Skills response retains its normal/fallback
behavior. Confirm that rolled-back retries preserve one original
identity and unknown model effects remain unknown. HTTP close ACK is distinct
from physical Native custody. Complete the existing
[post-release verification](../operations/07-environments-and-release-management.md#post-release-verification)
and record the actual revision/image, environment, timestamp and durable results
before changing either environment status.

If regressions appear on Hetzner production, use the canonical
[production rollback](../../deploy/hetzner/README.md#rollback) to the previous
compatible cohort with existing drain/recovery and configuration custody.
For staging, use the rollback procedure for its explicitly recorded target. Apply the existing
[API rollback protocol preflight](../operations/07-environments-and-release-management.md#api-rollback-protocol-preflight)
before replacing API. This task has no schema rollback; the normal release path
does not undo database migrations. Retain durable work, unresolved capabilities
and unknown effects; rollback
must not discard retained sessions or replay paid work to make a check pass.

## Related records

- [Scalability plan and conditional B criteria](../plans/2026-12-03-review-relay-scalability.md).
- [Quality gates](../operations/03-quality-gates.md).

## Deployment execution log

| Environment | Execution in this task | Actual version / image | Evidence                                                     | Next action                                              |
| ----------- | ---------------------- | ---------------------- | ------------------------------------------------------------ | -------------------------------------------------------- |
| Staging     | Not executed           | Not verified           | Local/CI qualification is separate from deployment evidence. | Record the exact authorized release and rollout results. |
| Production  | Not executed           | Not verified           | Local/CI qualification is separate from deployment evidence. | Reconcile fleet state before an authorized rollout.      |

## Production rollout, 2026-12-10

Production Web, API, worker and Skills scanner run main `37600df683e4c5b9632c2a20928057a2625a99f6` (image `sha256:b4354b753994`), built on the host and installed through `deploy/hetzner/release.sh` (swap and verify). Main CI for that commit succeeded ([run 48396289777](https://github.com/777genius/review-router-ai/actions/runs/48396289777)). Verification: one running container per role without restarts, runtime privilege checks passed, API `/ready` and `/health` 200. No migration; capacity beyond the recorded laboratory limits remains NOT QUALIFIED. Staging was not exercised. Rollback and the preceding `ccefc78f` rollout are recorded in the [paired Action 247 record](2026-12-07-paired-action-247.md).
