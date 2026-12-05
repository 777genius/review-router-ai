# Investigation: progress comment looks frozen on a one-file review

Status: investigation and proposed scope only. No fix or deployment is included.

## Evidence from the reported review

- [agent-runtime PR 282 comment](https://github.com/agent-teams-ai/agent-runtime/pull/282#issuecomment-7436799248) was created at 10:55:15 UTC and reused for a subsequent review. Its source marker identifies run `47517086977`, attempt `1`; this is not sufficient to attribute the prior comment contents to that run.
- On 2026-12-05 the comment showed `Reviewing`, `Files fully reviewed: 0 of 1`, started `11:58:01`, last update `11:58:08`. GitHub's own `updated_at` was `11:59:12`: a GitHub comment modification time and the snapshot's progress timestamp are different clocks/events, and do not prove a progress heartbeat at that later time.
- At 12:07:54 GitHub `updated_at`, the **same comment and run marker** changed to `Files fully reviewed: 1 of 1`, snapshot `Last update: 12:07:50`, while still `Reviewing`. Thus this observed run did publish a later snapshot, roughly ten minutes after starting. It is incorrect to claim the comment never changes or to equate this earlier snapshot with the separate prior incomplete summary.
- [The GitHub Actions run](https://github.com/agent-teams-ai/agent-runtime/actions/runs/47517086977) subsequently finished successfully at 12:08:53 UTC. The same progress comment reached `Complete`, snapshot `12:08:42`, GitHub edit `12:08:44`. The reason the single part took roughly ten minutes remains unproven. A completed file count alone does not prove the entire review, verification, publication, and cleanup are complete.

## What the code establishes

- [`github-progress-comment.ts:64`](https://github.com/777genius/review-router-ai/blob/ca7833e0e2ca3797d81c6ec14403f66d3691219c/packages/features/review-progress/src/formatters/github-progress-comment.ts#L64) deliberately displays a percentage only when at least two parts exist. A single part therefore has no intermediate percentage. The displayed file count moves as accepted parts cover files; it is not a measure of elapsed time or model token generation. [`review-progress.ts:137`](https://github.com/777genius/review-router-ai/blob/ca7833e0e2ca3797d81c6ec14403f66d3691219c/packages/features/review-progress/src/domain/review-progress.ts#L137) counts accepted work slots.
- [`prisma-review-progress-projection.ts:22`](https://github.com/777genius/review-router-ai/blob/ca7833e0e2ca3797d81c6ec14403f66d3691219c/packages/features/review-progress/src/infrastructure/prisma/prisma-review-progress-projection.ts#L22) builds a snapshot from execution state, timestamps it with `execution.updatedAt`, and schedules publication. [`github-progress-comment.ts:112`](https://github.com/777genius/review-router-ai/blob/ca7833e0e2ca3797d81c6ec14403f66d3691219c/packages/features/review-progress/src/formatters/github-progress-comment.ts#L112) renders that snapshot timestamp, not the GitHub edit time. Publisher claims and GitHub effects are separately bounded/best-effort: [`review-progress-publisher.ts:85`](https://github.com/777genius/review-router-ai/blob/ca7833e0e2ca3797d81c6ec14403f66d3691219c/apps/worker/src/review-progress-publisher.ts#L85).
- This gives a code-backed explanation for a stationary `0/1` and old-looking timestamp while one indivisible part is running. It does **not** establish that the review process was healthy during the gap, nor rule out a delayed projection, GitHub publication, worker, provider, or terminal-promotion failure. The user-visible ambiguity is real even if the part is working normally.

## Deployment boundary

The last recorded production baseline in the [paired release task](../deployments/2026-12-01-paired-action-246.md) is ReviewRouter `d524c09d`, Gateway `0cd89a48`, Native `8f47de2c` on 2026-12-02. Its checked-in formatter has the same single-part and timestamp behavior as the inspected main source `ca7833e0`; the production comment also contains the matching explanation. This registry entry is historical evidence, **not a fresh fleet-version attestation**. No evidence currently proves that an undeployed fix would explain this instance. Check actual API/worker image digests, deployed source SHAs, runtime producer pin and relevant later merged progress fixes before making a deployment claim.

## Proposed narrowly scoped follow-up

1. Correlate this exact run and attempt with persisted execution/slot state, snapshot version and timestamp, publication desired/published version, due time, retry/suppression code, source workflow and terminal/close outcomes. Collect bounded non-secret logs and current fleet versions; distinguish model work from delayed publication and unknown outcomes. Do not replay a provider call to obtain evidence.
2. Make the one-part experience honestly indicate active work and distinguish **last observed progress** from publication/heartbeat. Do not invent percentages, claim activity from a timer alone, mark complete from file count, publish partial model output, or hide failed/unverified review results. Define stale/unknown and terminal behavior before implementation, including cancellation, retries, lost publication, concurrent newer runs and exactly-once comment ownership.
3. Verify with deterministic one-part long-running, multi-part, lost/late update, stalled worker, stale/new-run race and complete/incomplete terminal tests; inspect actual GitHub App comment in a disposable review. Check mutation cadence, GitHub limits and privacy. Qualify and deploy under the existing release process; this document does not authorize a deployment or implement a fix.

## Open questions

The 64-second difference between GitHub edit time and snapshot time does not identify the actor or cause. Production version at the incident instant, detailed provider/worker timing and final outcome are not yet verified. No incident cause or not-deployed fix should be asserted without those receipts.
