# Relay close exception diagnostics: deployment

- Task ID: `2026-11-29-relay-retained-session-saturation`
- Goal: expose the exact safe cause of retained-session close exceptions; then
  repair and verify the root availability defect without discarding custody.
- Affected target: ReviewRouter API, existing Gateway and Native boundaries.
- Implementation: [plan and incident evidence](../plans/2026-11-29-relay-retained-session-saturation.md).
- Implementation PR: [#1042](https://github.com/777genius/review-router-ai/pull/1042).
- Related: [#1002](https://github.com/777genius/review-router-ai/pull/1002),
  [#1028](https://github.com/777genius/review-router-ai/pull/1028),
  [#1041](https://github.com/777genius/review-router-ai/pull/1041).
- Last updated: 2026-11-30.

## Environment status

| Environment / target | Status  | Actual deployed version / image                                  | Last verified (UTC) | Evidence / next step                                                                     |
| -------------------- | ------- | ---------------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------- |
| staging              | pending | Not verified                                                     | Not verified        | Qualify exact release and repeat pressure/recovery.                                      |
| production           | pending | Operator reported RR 909b7470, Gateway a3dafad6, Native 9fc45a44 | 2026-11-29 20:29    | 16/16 retained slots, six close exceptions, zero releases; underlying exception unknown. |

No deployment, migration, capacity adjustment or production replay was performed
by this task. The production observation is historical and supplied by the
operator; confirm current state before rollout.

## Applicability and prerequisites

Use the ordinary [release process](../operations/07-environments-and-release-management.md)
and exact qualified sources. The diagnostic stage introduces no migration,
configuration, flags, timeout, capacity or admission policy changes. Reconcile applicable
Gateway/Native and ReviewRouter release dependencies; do not assume main is
installed. Preserve active capabilities and rollback.

## Ordered rollout and verification

1. Obtain ordinary CI and independent review for the diagnostics; preserve
   existing aggregate counters, exact closure identity and fail-closed release.
2. In an authorized isolated environment, qualify 16 retained sessions / six
   exceptional closes, no model replay, no release on uncertainty and successful
   ordinary cleanup after a restored dependency. Qualify the local retry fix
   separately: a validated applied close followed by a failed binding write
   must retry only that write even after the original bearer expires. A closed
   slot remains retained until the write and parent fence succeed.
3. Through the existing approved rollout procedure, install the qualified API.
   Record actual version and verify health without assuming review success.
4. Collect `review_run_gateway_close_failure` and matching existing
   `review_run_gateway_relay_reclaim_batch` events. Correlate by UTC and
   authorization/session hashes from internal IDs; retain only sanitized
   evidence. Distinguish authority, transport and durable binding phases.
5. Reproduce the captured exception, apply the minimal root fix in the owning
   component, qualify the corresponding real PostgreSQL and joined E2E, and
   verify safe reclamation and successful ordinary review cycles. Do not mark
   this incident resolved merely because new logs exist or CI is green.

## Applied close acknowledgement recovery

The source candidate retains a validated remote `applied` close acknowledgement while the exact durable allocation cleanup write is retried. Qualification must prove that a failed local write followed by a successful idempotent retry does not issue a second Native close, re-read or re-prepare the remote operation, renew the original bearer, or dispatch inference. The PostgreSQL adapter check must show that a foreign binding cannot mark cleanup complete and that repeated exact writes preserve the original timestamp. This is source/test evidence only; staging and production remain pending.

## Retry and rollback

Follow the release runbook; preserve exact source and immutable close operation
identities, active work, backups and all original retry bounds. Never force-delete
unknown retained slots, raise limits, restart services or replay customer work
to hide saturation. If no exact historical cause is recovered, record that gap
and capture new evidence through the authorized path before a behavioral fix.


## Source delivery qualification — 2026-11-30

PR [#1042](https://github.com/777genius/review-router-ai/pull/1042) is merged into `main` at [`7ac412b8c46f16f287f42bffa414372b536ca24b`](https://github.com/777genius/review-router-ai/commit/7ac412b8c46f16f287f42bffa414372b536ca24b).

The exact PR-head CI [46400841101](https://github.com/777genius/review-router-ai/actions/runs/46400841101) completed 14 successful jobs and one intentional PR-only private PG16-to-PG17 skip. The final Quality Gates, Quality Checks, Source and Certification, Static Checks, Dedicated Release Authority PG17, managed migration checks, DB Contract, Self-hosted E2E, OCI and installer-lock jobs succeeded. The pinned PostgreSQL 17 allocation-cleanup regression executed 4/4 passed with zero skips; SDK authority/outbox PostgreSQL contracts executed 145/145 with zero skips. OCR, Memory, P115 and Skills specialist workflows also succeeded.

The post-merge `main` push CI [46422916553](https://github.com/777genius/review-router-ai/actions/runs/46422916553) was queued at the time of this update, including the push-only private PG16-to-PG17 rehearsal. Its result is not inferred from the PR-only checks; resulting-main qualification remains pending until the push run succeeds.

**Environment state is unchanged:** staging and production remain pending and no deployment, migration, capacity adjustment, service restart or customer replay was performed. The previously recorded production versions and 16/16 retained-session observation are historical read-only evidence, not a current environment readback. The six historical close exceptions remain unattributed. The merged code adds bounded diagnostics and preserves a validated applied-close acknowledgement across a failed local cleanup write; it does not prove the historical production cause has been fixed.

After post-merge main CI, use the ordinary authorized release process and record the exact deployed source/image. Before rollout, confirm the live migration ledger, role grants, backup, rollback and exact fleet versions. Capture new sanitized phase diagnostics through the authorized rollout, then reproduce any observed close exception at its owning boundary. Do not increase capacity, evict uncertain custody, restart production or replay customer reviews to manufacture a passing result.
