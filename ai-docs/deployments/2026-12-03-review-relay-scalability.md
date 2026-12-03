# Shared review relay capacity qualification

Status: implementation and qualification in [Draft PR #1056](https://github.com/777genius/review-router-ai/pull/1056).
Staging and production are pending; this record does not initiate rollout.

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

## Environment evidence

- Baseline source: `e44b4c6293b66024ad805fc7681c5c59553b954b`.
- Compiled Action: `a24b2a25d36334a66e6d0a3db6e8cb5a4ff2eef3`;
  bundle SHA256 `4d447abdb67af3631da69ef35eaadcbf11bbd4a0a92dd6af0af2a37daf74ac78`.
- Initial telemetry qualification: 237 tests passed (228 relay ownership and
  fault cases, five close-diagnostic cases, four accumulator cases); targeted
  ESLint and formatting passed. Final source-bound results belong to the PR
  checks and the final qualification record, not this document's own SHA.
- Local disposable database: PostgreSQL 17.12, migrations through
  `000173_review_scheduling_pause`; CI retains its pinned PostgreSQL 17.10.
- Shared-relay load, soak and joined Native qualification: in progress.
- Staging: pending.
- Production: pending.
