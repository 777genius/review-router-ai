# Progress comment removal: deployment

- Task ID: `2026-12-20-progress-comment-removal`.
- Goal: when a review ends (complete, complete_with_gaps, failed, cancelled, superseded) the live progress comment is deleted, so the pull request keeps only the review results. A failed or cancelled review, which has no summary, gets a separate outcome notice (`<!-- review-router-review-outcome -->`) with what happened and how to re-run; a later review removes an earlier notice.
- Affected services/targets: worker (`review-progress-publisher`, `review-progress-github-gateway`). GitHub only: GitLab has no live progress comment.
- Implementation PR/issue: [PR #1128](https://github.com/777genius/review-router-ai/pull/1128) (Draft).
- Dependencies: builds on [plain-language progress comment](2026-12-19-progress-comment-plain-language.md); ship in the same or a later worker batch.
- Last updated: `2026-12-20`.

## Environment status

| Environment / target | Status      | Actual deployed version / image             | Last verified (UTC) | Evidence / next step / blocker                                                                                                                                                                  |
| -------------------- | ----------- | ------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending`   | Not verified                                | Not verified        | Ship with the next worker release batch.                                                                                                                                                        |
| production           | `installed` | RR `2372422a` (image `sha256:8eaf609a61d6`) | 2026-12-20 08:42    | API/worker/web/scan on revision 2372422a, no restarts, ready=200, runtime ACL pass. No migration. Later releases up to `f8b25265` (2026-12-25) contain it. Feature acceptance not yet verified. |

`pending` means no verified completion is recorded. Use the [status contract](README.md#status-contract).

## Applicability and prerequisites

Ordinary worker code rollout. No migration, configuration or feature flag. After removal the publication row keeps `commentId = NULL` and `publishedBodyHash = NULL`.

## Ordered rollout

1. Merge through the normal PR process.
2. Include it in the next worker release ([release process](../operations/07-environments-and-release-management.md)).
3. On a disposable PR: run one successful review and one failed or cancelled review, and check the comments below.

## Verification and completion

- Successful or incomplete review: the progress comment disappears after the summary is posted; no comment with `<!-- review-router-live-progress -->` remains.
- Failed or cancelled review: the progress comment disappears and one bot comment starting with `## Review failed` or `## Review cancelled` remains. A following successful review removes it.
- When the App may not delete (unthrottled 403), the progress comment stays with its short final text instead of a running bar.
- The hosted progress canary accepts the comment disappearing after full coverage and reports `terminal: "retired"`.
- Failure signals: progress comments left in a running state after the run finished, repeated `review_progress_*` retries in `lastErrorCode`.

## Retry, partial completion, and rollback

Removal never creates a comment, so retries and repairs are idempotent. Rollback: deploy the previous worker image; later reviews create and keep their comment again. Comments deleted meanwhile are not restored.

## Related links

- [Plain-language progress comment](2026-12-19-progress-comment-plain-language.md)
- [Live progress rollout runbook](../../docs/operations/live-review-progress-rollout.md)
