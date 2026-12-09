# Progress budget clock precision

- Task ID: `2026-12-07-progress-budget-clock-precision`.
- Scope: the worker's initial progress-comment and start-notice mutation budget.
- Affected target: Worker, delivered with the coordinated release cohort.
- Implementation: [PR #1072](https://github.com/777genius/review-router-ai/pull/1072), initially implemented in [commit `003ce309`](https://github.com/777genius/review-router-ai/commit/003ce309ef8c1fc657d962603138e87e231228ce).
- Dependencies: [PR #1072](https://github.com/777genius/review-router-ai/pull/1072), implementation commit [003ce309](https://github.com/777genius/review-router-ai/commit/003ce309ef8c1fc657d962603138e87e231228ce), exact-source qualification, and the [deployment registry](README.md).
- Implementation references identify the correction; the selected release and actual deployed version must be recorded separately.
- No task-specific migration, configuration, activation command or new feature flag.

## Behavior and evidence

A newly created installation budget must be immediately available on the
PostgreSQL clock. Its `nextMutationAt` column has millisecond precision.
Rounding a fractional database timestamp into that column can put the initial
value ahead of a later database timestamp decoded as a JavaScript `Date`.

The correction truncates only the initial `nextMutationAt` to milliseconds.
The database remains the clock authority. Existing budgets, rate-limit
cooldowns, mutation intervals, row locking and publication fencing retain their
existing behavior. The shared initialization serves both progress publication
and the start notice; it does not change the public workflow or Action contract.

The separate [single-part progress investigation #1064](https://github.com/777genius/review-router-ai/issues/1064)
remains open with its own activity-reporting and live-comment acceptance.

The [historical self-hosted CI failure](https://github.com/777genius/review-router-ai/actions/runs/47701674234/job/146311703172)
on `8b97e778d8b1e76c5eed073d46e5f4c172d9f8f8` is retained:
the reset scenario reported two claims, one publication and one deferral,
instead of one claim, one publication and no deferral. The preceding reset
assertions passed. That run did not preserve the microsecond timestamps or
per-claim reservation trace, so the precision boundary is not asserted to be
the proven cause of that particular execution.

The initial [self-hosted qualification run](https://github.com/777genius/review-router-ai/actions/runs/47745705493/job/146417584735)
on `003ce309ef8c1fc657d962603138e87e231228ce` passed on 2026-12-07 at
06:09:17 UTC, attempt 1: all 21 owning scenarios and both same-release checks.
The original log explicitly includes the lower-half and upper-half precision
cases and the unchanged strict reset scenario. This is qualification of that
execution; the full CI for the selected shipping revision remains required.

Qualification must include the deterministic PostgreSQL/Prisma precision
regression, existing budget and fencing tests, the unchanged strict reset E2E
expectation, and the ordinary required CI for the exact shipping revision.
A later successful retry alone does not explain the historical failure.
Source qualification does not verify a deployed environment.

## Environment status

| Environment | Status    | Actual version | Next step                                                                                       |
| ----------- | --------- | -------------- | ----------------------------------------------------------------------------------------------- |
| Staging     | `pending` | Not verified   | Deploy the qualified cohort; verify progress and start-notice publication and retained budgets. |
| Production  | `pending` | Not verified   | After staging and release gates, deploy the qualified cohort and verify normal review progress. |

## Rollout and rollback

Follow the [release order](../operations/07-environments-and-release-management.md#release-order)
for the selected qualified revision and environment. Reconcile all applicable
deployment tasks before rollout; this correction requires only the ordinary
code rollout. Keep staging's application, database and credentials separate as
described in [Environments](../operations/07-environments-and-release-management.md#environments).

Verify the rollout with observable outcomes and retain the exact
installation ID, database readback, GitHub request IDs and deployed revision:

1. **First mutation:** use an installation with no existing budget row. The
   first progress/start-notice mutation must be admitted and produce exactly
   one GitHub comment write. After commit, read back the budget row and verify
   `cooldownUntil IS NULL` and
   `nextMutationAt = lockedAt + max(1,000 ms, configured mutation interval)`.
2. **Immediate repeat:** attempt another mutation before that deadline. It
   must be denied with `retryAt = nextMutationAt`; the GitHub write count must
   remain unchanged. At or after the deadline, one new mutation may be admitted.
3. **Rate-limit cooldown:** after a real rate-limit response, verify the stored
   `cooldownUntil` is at least the provider's Retry-After deadline. An attempt
   before `max(nextMutationAt, cooldownUntil)` must be denied and must not
   issue a GitHub write; retain the returned retry deadline and the post-commit
   row readback.

Do not clear or rewrite existing budgets to make verification pass. Record
actual timestamps and request IDs, the deployed commit/image, environment-
specific evidence and remaining work in the table above.

If rollback is required, use the previous compatible image and coordinated
cohort through the existing
[rollback procedure](../operations/07-environments-and-release-management.md#rollback).
No reverse database migration is required. Preserve durable progress state and
budget rows, and record the actual rollback version and verification outcome.
