# Plain-language progress comment: deployment

- Task ID: `2026-12-19-progress-comment-plain-language`.
- Goal: the GitHub progress comment shows a step bar in plain words while the review runs, ends as one short line when the review is complete, and explains unusual endings simply; no counts, UTC times or measurement notes are visible.
- Affected services/targets: worker (live progress and start notices). The API ships the same package but does not render the comment.
- Implementation PR/issue: [PR #1119](https://github.com/777genius/review-router-ai/pull/1119) (Draft).
- Implementation reference: `ea041461d1397ebbd5b440042d401c118c34fd07` on branch `feat/progress-comment-plain-language` ([PR #1119](https://github.com/777genius/review-router-ai/pull/1119)); not proof of merge or release.
- Dependencies: none. Plan: [2026-12-19-progress-comment-plain-language](../plans/2026-12-19-progress-comment-plain-language.md).
- Last updated: `2026-12-19`.

## Environment status

| Environment / target | Status      | Actual deployed version / image             | Last verified (UTC) | Evidence / next step / blocker                                                                                      |
| -------------------- | ----------- | ------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending`   | Not verified                                | Not verified        | Ship with the next worker release batch.                                                                            |
| production           | `installed` | RR `a4b71f34` (image `sha256:edf8a91b8967`) | 2026-12-20          | The worker is installed. See the [batch record](2026-12-20-batch-a4b71f34.md). Feature acceptance not yet verified. |

`pending` means no verified completion is recorded, not that deployment was
observed to be absent. Use the [status contract](README.md#status-contract).
Record steps separately for each environment; do not share completion checkmarks.

## Applicability and prerequisites

Ordinary worker code rollout. No migration, configuration, feature flag, Gateway, native or runtime change. Bundle it with the next worker release; it does not justify a separate rollout.

## Ordered rollout

1. Merge through the normal PR process.
2. Include it in the next worker release ([release process](../operations/07-environments-and-release-management.md)).
3. Run one review on a disposable PR and check the comment as described below.

## Verification and completion

- One comment with `<!-- review-router-live-progress -->`, edited in place: running text with the step bar, then the one line "Review finished. See the review summary and any comments on the code." No new comment and no deletion.
- The hidden `<!-- review-router-live-progress-state ... -->` line is present and ends with `terminal=complete` or `terminal=complete_with_gaps`, matching the summary verdict.
- Run the hosted progress canary only after the new worker is deployed: an older worker writes no state line, and the canary fails with `hosted_progress_canary_comment_metric_missing`. The canary (`scripts/run-hosted-live-progress-canary.mjs`) tolerates an old-format comment that is already on the PR when it starts, but every update it records must carry the state line.
- Failure signals: `review_progress_snapshot_invalid` in `lastErrorCode`, duplicate progress comments, `ReviewRouter worker phases failed` for `review_v2.progress_*`.

## Retry, partial completion, and rollback

Redeploying is idempotent. Rollback: deploy the previous worker image; comments return to the old text on their next update. No data to repair.

## Related links

- [Plan](../plans/2026-12-19-progress-comment-plain-language.md)
- [Live progress rollout runbook](../../docs/operations/live-review-progress-rollout.md)
- [Release process](../operations/07-environments-and-release-management.md)
