# Review merge-risk score: deployment

- Task ID: `2026-12-19-review-merge-risk-score`.
- Goal: review summaries show "Review score N/5 · <level> merge risk" with 1-3 reasons, and the review banner image shows the score in its right corner over a softer, larger logo.
- Affected services/targets: Web (`/review-banner/v1.svg` and `/v2.svg` accept the optional `risk` parameter); publishers in `@reviewrouter/features-review-publishing` (`reviewrouter-publish-review` GitHub/GitLab CLI and the GitLab managed review), which now add the score line and send `risk` in the banner URL.
- Implementation PR/issue: Draft PR on branch `feat/review-merge-risk-score`.
- Implementation reference: branch `feat/review-merge-risk-score`; not proof of merge or release.
- Dependencies: none. The App-first GitHub summary body is produced by the public Action (`777genius/review-router`) and is not changed here; that needs a separate Action change.
- Last updated: `2026-12-19`.

## Environment status

| Environment / target | Status      | Actual deployed version / image             | Last verified (UTC) | Evidence / next step / blocker                                                                                                                                                                                         |
| -------------------- | ----------- | ------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending`   | Not verified                                | Not verified        | Ship Web before any publisher that sends `risk`.                                                                                                                                                                       |
| production           | `installed` | RR `a4b71f34` (image `sha256:edf8a91b8967`) | 2026-12-20          | The Web and API parts are installed. The external publishers (CLI consumers and the GitLab runtime image) are not verified. See the [batch record](2026-12-20-batch-a4b71f34.md). Feature acceptance not yet verified. |

`pending` means no verified completion is recorded, not that deployment was
observed to be absent. Use the [status contract](README.md#status-contract).
Record steps separately for each environment; do not share completion checkmarks.

## Applicability and prerequisites

Ordinary code rollout. No migration, configuration or feature flag. The banner
route rejects unknown query keys, so a publisher that sends `risk` before the
new Web is live gets a broken banner image (HTTP 400). Bundle it with the next
Web release.

## Ordered rollout

1. Merge through the normal PR process.
2. Deploy Web ([release process](../operations/07-environments-and-release-management.md)) and check that `/review-banner/v1.svg?state=complete&variant=first&risk=3` returns `200` with `Review score 3/5`.
3. Only then ship anything that runs the updated publishers (CLI package consumers, GitLab managed review image).

## Verification and completion

- Banner URLs without `risk` still render byte-identical SVGs (pinned digests in `modern-banner.test.ts`).
- A summary published by the updated GitHub or GitLab publisher contains `**Review score: N/5 · ...**` and a `Why this score:` line; the GitHub banner URL contains `risk=N`.
- Failure signals: banner `Invalid banner parameters` (HTTP 400 for unknown keys). If the GitHub file-list read fails, the summary still publishes, the score uses findings only (no size or paths), and the CLI writes `warning:github_pull_request_files_unavailable:<code>` to stderr.

## Retry, partial completion, and rollback

Redeploying is idempotent. Rollback: deploy the previous Web image only after
the publishers that send `risk` are rolled back too. No data to repair.

## Related links

- Scoring policy: `packages/shared/src/review-merge-risk.ts` (`merge-risk.v1`).
- [Banner plan](../architecture/60-review-banner-action-and-update-plan.md)
- [Release process](../operations/07-environments-and-release-management.md)

## Execution log

| Time (UTC)   | Environment          | Operator   | Actual version / image | Step and observed result | Evidence | Next action      |
| ------------ | -------------------- | ---------- | ---------------------- | ------------------------ | -------- | ---------------- |
| Not executed | staging / production | Unassigned | Not verified           | Not deployed.            | None     | Deploy with Web. |
