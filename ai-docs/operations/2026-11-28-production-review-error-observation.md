# Production review failures: investigation and observation, 2026-11-28

All timestamps are UTC. This document records observations, not a claim that the causes have been fixed. Counts from different tables describe different stages of processing and must not be added together as unique failed reviews. Snapshot counts can change as retries finish and the observation window moves.

## Context and scope

Production was switched at approximately 19:21 to application commit `909b747082812d8854e74ad9c9aeb5bc569cb591`. The web, API, worker and scan containers were running and API readiness returned HTTP 200 shortly after the switch. Earlier failures below are identified separately from evidence collected after the switch. Availability of the containers alone does not establish that reviews are working.

A real review did succeed after the switch: [social-monitor workflow run](https://github.com/777genius/social-monitor/actions/runs/46180747099), started at approximately 19:24, completed successfully in 29m34s. Its persisted review execution was `completed`, terminal outcome was `complete`, and coverage was 13/13 eligible items with none uncovered. The [progress](https://github.com/777genius/social-monitor/pull/804#issuecomment-7244517358) and [summary](https://github.com/777genius/social-monitor/pull/804#issuecomment-7244874528) comments were published by `review-router-ai[bot]`. This proves one end-to-end path worked, not that all requests or providers were healthy. The workflow reported that the AI PR description was omitted due to a bounded input limit; the evidence does not establish that this guard is a defect.

## 1. Review requests retry and enter the dead-letter queue when repository projection is missing

**Status: observed continuing after the production switch.** An incoming GitHub pull-request review request can fail at the ingress stage with `review_request_repository_projection_unavailable`. The event is retried, and if the condition persists it can exhaust retries and become `dead_letter`. This can prevent the affected request from reaching review dispatch; it is distinct from an AI execution that starts and later fails.

At an approximately 19:43 snapshot, the preceding 24 hours included the following per-repository ingress records: `agent-teams-ai/sync-foundation`: 35 dead-letter and 4 retry-wait; `agent-teams-ai/application-primitives`: 27 dead-letter; `777genius/pr-monitor`: 7 dead-letter and 3 retry-wait. These are point-in-time event counts, not necessarily distinct pull requests. Some dead-letter transitions occurred after the 19:21 switch. The actual totals continue to change; see the observation section below.

For sampled affected events, joining the payload's GitHub repository ID to `RepositoryConnection.githubRepositoryId` found no matching repository projection. The related installation records had status `active` and `repositorySelection = all`. Those database fields do not independently prove current GitHub App permissions or explain why the projection is absent. Missing or stale inventory, event ordering, and access changes are hypotheses, not established causes.

The ingress handler in `apps/worker/src/review-v2-github-request-ingress-handler.ts` calls `findSelectedRepositoryByGithubId` and turns an absent projection into a retryable ingress error. Investigate projection synchronization and installation/repository selection state for affected events, identify whether each event should be processed or intentionally ignored, and test ordering/recovery in a disposable fixture. Preserve existing dead-letter events until a safe reconciliation policy is established; this investigation did not replay them.

**Expected:** an eligible repository has a usable projection and its review request is dispatched, or an ineligible request receives an explicit, correctly classified terminal result. **Observed:** requests can repeatedly wait for a projection and eventually enter dead-letter.

## 2. Provider invocation / relay failures leave reviews incomplete

**Status: confirmed before the 19:21 switch; recurrence after it is not established by these two examples.** Two real workflow runs failed with `relay_saturated` and `provider_invocation_failed` in their failure logs:

- [review-router-ai run 46176167201](https://github.com/777genius/review-router-ai/actions/runs/46176167201), PR #1033, approximately 19:12.
- [engineering-foundation run 46180317586](https://github.com/agent-teams-ai/engineering-foundation/actions/runs/46180317586), PR #494, approximately 19:17.

Both had workflow conclusion `failure` and persisted review execution state `partial`. These ran on the preceding production version, which already contained the earlier stale-close and relay recovery changes. The observed codes alone do not prove the mechanism behind saturation or that either earlier fix failed in a particular way.

At an approximately 19:28 snapshot for the previous 24 hours, execution states included 49 `partial`, 25 `failed` and 18 `completed`; there were also 25 `superseded` and 2 `running`. All 49 partial executions had an exhausted required `finding_discovery` work slot; 23 of the 25 failed executions also did, while two did not. This aggregate does **not** establish that every incomplete execution had `relay_saturated`, and superseded or running executions should not be counted as failures simply from their state.

**Expected:** required discovery completes and the resulting review is published, or a precise actionable failure is surfaced. **Observed:** in the two linked examples, provider invocation failed and the workflow ended without a complete review. Compare execution and relay lifecycle evidence for individual failures, including the exact production version, before changing retry or capacity policy. Reproduce with isolated provider fixtures rather than sending real review requests merely to test this incident.

## 3. Installation sync database-permission dead letters make release verification fail

**Status: historical events still present; no evidence here that the current database grant remains missing.** Release verification returned nonzero because it found five `installation.sync_requested` dead-letter events with `db_permission_denied` in its seven-day lookback. The most recent was 2026-11-28 15:19:12.921, before the 19:21 production switch. Runtime database privilege checks were also inspected, and the worker repository-sync grant was included in the migration. The retained error summaries do not identify the exact denied privilege, so the underlying cause cannot be reconstructed from this evidence alone.

See `scripts/check-runtime-db-privileges.mjs` for the verification logic. A clean current privilege check does not erase historical failed sync events, and the historical events alone do not establish an active current permission denial. Investigate what syncs were affected, whether their intended state was later reconciled, and an evidence-backed disposition for those records. Do not delete or replay them solely to make verification green.

**Expected:** authorized installation synchronization completes and release verification accurately reflects unresolved operational state. **Observed:** historical sync failures remain in the lookback and prevent a clean verification result.

## 4. Investigation retention maintenance encounters invalid legacy dossier digests

**Status: seen before and after the switch.** Logs from the preceding worker included two `ReviewRouter review investigation retention maintenance failed` entries with `dossier_digest_invalid` in the preceding 24 hours, alongside successful maintenance runs. The replacement worker also logged the same failure shortly after startup. Prior operational records describe 42 historical failed investigation recoveries (`review_investigation_active_turn_recovery_failed`), dating back to October; these are legacy recovery records and are not evidence that 42 new incidents were created after deployment.

**Expected:** maintenance safely verifies and processes eligible investigation records. **Observed:** at least some maintenance attempts encounter invalid dossier digests. The precise number of currently affected records and whether this condition blocks unrelated maintenance are not established; successful runs show the maintenance process has also completed at other times. Examine digest generation and verification for the affected legacy records, preserve the underlying evidence, and test any repair using isolated copies. Related background: `ai-docs/deployments/2026-11-19-progress-comments-enabled.md` and `ai-docs/deployments/2026-11-20-bundle2-action-242.md`.

## 5. Review intents can terminate before dispatch

An approximately 19:28 snapshot for the preceding 24 hours contained 27 review intents with terminal reason `authorization_deadline_exceeded` and 10 with `dispatch_attempts_exhausted`, in addition to dispatched and superseded intents. These are intent-level counts, not execution failures and not necessarily unique incidents. The snapshot does not establish which were expected cancellations, which customers were affected, or the individual root causes. Inspect authorization availability, dispatch attempts, timing and event history per intent before classifying or repairing them.

**Expected:** an eligible request is authorized and dispatched within its allowed window, with clear terminal information if it cannot be. **Observed:** some intents reached the stated terminal reasons without dispatch. This warrants investigation; the counts alone do not prove one shared bug.

## Continued observation

Sixteen read-only samples were collected from 20:01:55 through 20:17:55 UTC, approximately one minute apart. Each sample queried dead-letter transitions after 19:21:10, current retry-wait error codes, and execution states for reviews created after 19:21:10. These are cumulative or point-in-time queries, not counts of new failures during the observation interval.

- All 16 samples showed six ingress events dead-lettered since the switch with `review_request_repository_projection_unavailable`, and three events currently waiting to retry with that code. The aggregate did not increase during this interval; it does not prove that retries succeeded or that the three retry-wait records remained the same events.
- At the final sample, six executions created after the switch were present: three `completed` and three `running`. No `partial` or `failed` state was returned for this cohort at the sampling times. This does not establish their future outcomes or cover requests that failed before execution creation.
- A separate scan of the new worker's logs since the switch found one retention-maintenance failure containing `dossier_digest_invalid`; it found no occurrences of `relay_saturated` or `provider_invocation_failed` in that worker log. This is a limited log search, not proof that those errors could not occur in another component or later.

The observation process exited successfully. No review requests, retries, deployments, or production data modifications were initiated by this observation.

## Follow-up snapshot, 2026-11-28 20:52 UTC

**Newly observed: conflict-review detection events entering dead-letter.** Between 20:17:55 and the 20:52 snapshot, 17 `conflict_review.detection_requested` events entered `dead_letter`, all with `lastErrorCode = handler_error` and sanitized summary `outbox_handler_failure`. The first was at 20:39:43.323 and the latest at 20:52:56.660. At 20:51, two further events of this type were in `retry_wait`. These are outbox events, not necessarily distinct repositories or reviews. The sanitized error does not expose the underlying exception, so the cause is unknown. The affected conflict-detection requests may not finish; the evidence does not establish that all ordinary AI reviews fail. Investigate the handler and safe structured error evidence for individual events, then establish whether failed detections need reconciliation. Do not replay or delete the events merely to clear the queue.

**Existing ingress issue continues:** three more `github.pull_request.review_request_ingress` events entered dead-letter with `review_request_repository_projection_unavailable` after 20:17:55, between 20:18:48.849 and 20:48:43.398. One event with that code was in retry-wait at 20:51. This is further post-deployment evidence; aggregate counts do not prove whether the retrying event was previously observed.

**Comparison with the preceding version:** for executions created in the 90-minute window 17:51:10–19:21:10, the snapshot had 15 `partial` and 3 `superseded`. For the equal 90-minute window 19:21:10–20:51:10, it had 4 `completed`, 1 `partial`, and 7 `running`. These small cohorts are not necessarily comparable by repository, workload or provider, and running reviews have not yet reached a terminal outcome. The data is encouraging for executions that completed, but cannot establish a stable success rate or prove that the deployment caused the difference. The new dead-letter events also mean ingress and conflict detection remain unhealthy. No real review was triggered for this investigation.
