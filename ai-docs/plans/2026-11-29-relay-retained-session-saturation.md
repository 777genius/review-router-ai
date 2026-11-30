# Relay retained-session saturation — incident and recovery plan

Date: 2026-11-29. Severity: high availability incident (9/10). Scope: ReviewRouter API relay cleanup; preserve existing authority and Native/Gateway contracts.

## Evidence and limits

The operator's read-only production investigation reports the following API observation at 2026-11-29 20:21:52.430 UTC, immediately before the failed review of [#1002](https://github.com/777genius/review-router-ai/pull/1002):

| Field                          | Observed value                                                 |
| ------------------------------ | -------------------------------------------------------------- |
| reason                         | sessions                                                       |
| retainedSessions / maxSessions | 16 / 16                                                        |
| inFlight / maxInFlight         | 2 / 6                                                          |
| cleanupInFlight                | 0                                                              |
| closeAuthorityInFlight         | 0                                                              |
| pressure batch                 | six visited, six close attempts, six exceptions, zero releases |

The operator reports saturation observations from 12:37:43 UTC and 2,150 entries with reason sessions through 20:29:39 UTC. These are log entries, not distinct reviews or sessions. The six exceptions were reduced to closeFailedCauseUnknown; their underlying stage/class is not available in the retained report. Neither a lost ACK nor a specific database, transport or lease defect is proven.

Independently read the [failed retry job](https://github.com/777genius/review-router-ai/actions/runs/46291964223/job/141464671358): at 20:21:52.495 UTC the transport returned HTTP 503, at 20:21:53 the managed OCR attempt reported relay_saturated / not_dispatched, then required_work_exhausted with attemptBudget=1. At 20:22:19 Gateway close was unknown. The selected model was NVIDIA Nemotron, but this failure happened before model dispatch. The first failed [attempt](https://github.com/777genius/review-router-ai/actions/runs/46291964223/job/141437353582) had the same refusal. A later terminal authorization for the failed review does not prove cleanup of other sessions.

Installed versions reported by the production operator:

- [ReviewRouter 909b7470](https://github.com/777genius/review-router-ai/commit/909b747082812d8854e74ad9c9aeb5bc569cb591).
- [Gateway a3dafad6](https://github.com/agent-teams-ai/account-gateway/commit/a3dafad640689bf08c614a0e0eea3b4cff605bb8), installed bundle/entry point matched the release record.
- [Native 9fc45a44](https://github.com/agent-teams-ai/sub2api-standalone/commit/9fc45a440eefcad815e16775200407b839419313), binary digest reported as 5a3e6b93…a3c17b8; full digest was not supplied. Native uses a separate configured executable path.

Current source at planning: 56a8b27c7f2abc1e9ffbf7b9956131a773bad664; #1002 and #1028 are merged. Production is not assumed to contain main. The operator reported Gateway and Native main ahead by nine and eight commits respectively; that is a historical observation, not current runtime attestation.

## Source diagnosis

- [Production session admission and pressure cleanup](https://github.com/777genius/review-router-ai/blob/909b747082812d8854e74ad9c9aeb5bc569cb591/apps/api/src/review-run-gateway-relay.ts#L770-L779) returns 503 when the existing bounded pressure batch cannot reclaim a slot.
- [Production exception accounting](https://github.com/777genius/review-router-ai/blob/909b747082812d8854e74ad9c9aeb5bc569cb591/apps/api/src/review-run-gateway-relay.ts#L675-L692) drops the close exception cause.
- [Production cleanup release rules](https://github.com/777genius/review-router-ai/blob/909b747082812d8854e74ad9c9aeb5bc569cb591/apps/api/src/review-run-gateway-relay.ts#L1080-L1124) retain uncertain custody. Do not weaken them.

The directly established code defect is the diagnostic blind spot. In main, parent authorization lookup/write/readback, restored allocation creation, cleanup capacity/deadline, Gateway close and durable binding cleanup can each fail. Existing preparation diagnostics are useful but do not correlate the outer exception with the retained session. Existing #793, #962, #965 and #1014 address earlier reclamation and lost-ACK paths; [#1041](https://github.com/777genius/review-router-ai/pull/1041) adds ingress diagnostics and shared database classification work, not the close-stage gap. Reuse these components rather than duplicating retry/recovery logic.

## Independently confirmed local-cleanup acknowledgement defect

A separate source-level failure mode was identified in the same custody path. The Native/Gateway close can return a validated `applied` acknowledgement, then the durable allocation binding cleanup write can throw. The prior implementation propagated that write failure without retaining the exact applied receipt. A subsequent cleanup could need the old remote capability again; after its bearer deadline, recovery may remain unknown even though the remote close already applied. This is a confirmed code-path defect, but **not proven to be the historical cause of the six production exceptions**.

The implementation retains the exact validated `applied` operation and immutable binding canonical bytes in the existing preparation instance until the existing idempotent `completeCleanup` write succeeds. A retry compares both immutable values and repeats only that local write. It does not re-issue Native close, read/re-prepare the operation, renew authority, or dispatch inference. Parent termination and all unknown-custody release fences remain unchanged.

The loopback regression injects one binding cleanup failure after a real fixture close acknowledgement, advances beyond the original bearer deadline, then admits a new run. It proves the exact cleanup input is retried, with one Native close, no operation read, and no additional preparation for the original run. The PostgreSQL allocation-adapter regression additionally proves a foreign binding cannot mark cleanup complete and repeated exact cleanup preserves the original completion timestamp.

## Implementation and qualification

1. Add a bounded close-failure event using the existing safe shared error classification and best-effort diagnostic boundary. Use closed phase values for pressure lookup/source/confirmation/close, close authority reads, termination writes/readback, allocation restoration, cleanup admission/deadline/release, and existing preparation phases. Retain the existing aggregate counters and existing preparation events for compatibility. Correlate exact authorization and allocation/session using domain-separated hashes of internal identifiers. No raw identifiers, error prose, stack, URLs, tokens, requests, bindings or arbitrary properties. Allowlist only stable codes/status values; failing diagnostics cannot change custody, retry or admission.
2. Preserve current runtime semantics: exact owner and deadline, deny-first close, parent revocation and publication fences, native close operation identity, bounded pressure and retry budget, and remote/empty-handle proof before slot release. No new scheduler, flags, migrations, provider retries, limits, or forced eviction. Do not convert unknown to applied.
3. Extend existing loopback fixture: 16 retained sessions and a pressure budget of six. Inject six close exceptions, require 503/not_dispatched, six distinct safe correlated failures, six attempted closes, no release or new inference/prepare, unchanged close identity. Then remove the injected dependency fault, require ordinary pressure recovery to free confirmed custody and admit exactly one new request. Also inject parent termination failure and binding cleanup failure; prove precise phases, original failure identity and fail-closed behavior. Exercise hostile error getters, secret-bearing fields and a throwing diagnostic sink. Retain existing tests for unknown, expired, multi-allocation, held ACK and retry caps.
4. Run owning tests, native TypeScript/lint/format, full existing CI and source self-review; fix findings and merge only qualified source via ordinary protected flow. No separate manual reviewer login is required for this task; repository protection remains mandatory. Do not call a synthetic exception the historical production cause.
5. In an authorized staging/production rollout, reconcile actual versions, observe the new structured events at the corresponding batch and correlate with bounded read-only database/Gateway/Native evidence. Reproduce the exact newly captured failure at the owning port, including the full 16/6 pressure scenario. Implement the minimal root correction (in RR, Gateway or Native according to evidence), test before/after on the same fixture with real PostgreSQL and applicable real compiled producer, and verify repeated natural successful review/cleanup cycles. Only declare the incident resolved after observed safe recovery and no recurring unexplained retention. If the historical exception remains unavailable, explicitly retain the root-cause gap.
6. Follow the existing release process. Do not change production settings, replay customer reviews, restart services, increase limits or discard unknown custody to manufacture a passing review. No real-model credentials in test fixtures. A source merge is not an installed release.

## Independently identified local cleanup retry defect

The preparation close implementation returned the authenticated applied operation
only after the existing durable binding cleanup completed. If that write threw,
the applied ACK was discarded and the next pressure attempt repeated a remote
close using the retained capability. Expiry or a refused bearer could then prevent
retrying a purely local write even though the exact native close had already
been acknowledged.

The implementation merged in #1042 retains the exact validated applied operation and immutable
canonical binding in the same closed preparation until the existing idempotent
cleanup write succeeds. A later close retries only that write. It must not use
an unconfirmed result, a different owner/binding, a restored process's missing
proof, or any expired capability for a new operation. The existing parent
termination and slot release fences remain required.

A focused loopback regression forces the first binding write to fail, confirms
the remote execution closed, advances the clock past the original deadline,
makes any subsequent remote close fail with 401, and requires successful
admission only after the same binding cleanup succeeds, without repeating the
old remote close, Prepare or inference. The original expired-unknown test
remains unchanged. This is a separate source-level correction; the historical
production exception is not attributed to it without new evidence.

The shared classifier now recognizes the same Prisma 7 adapter SQLSTATE path
as the existing #1041 diagnostic work and the Gateway HTTP status fields.
There is one shared implementation, not a parallel classifier.

## Review checkpoints and estimates

- Correctness: distinguish failure of the close operation from a successful native close followed by failed durable binding/parent cleanup; neither proves slot release.
- Privacy: project only finite known fields and opaque IDs; safe on exceptions and logger failure.
- Concurrency: instrument without extra reads/writes, timers, retries, locks or authority changes.
- Scope: leave #1041-owned ingress change, SQL migrations and public Action producer untouched; reconcile overlapping edits normally if main advances.

The diagnostic implementation and independently identified applied-ACK recovery correction remain in one scoped PR. The full native and compiled E2E gates are still required. Complexity 5/10; expected diagnostic reliability 9/10; confidence in the missing diagnostic 10/10. Confidence in any specific production root cause is insufficient until evidence is captured. The incident is not resolved by logging alone.
