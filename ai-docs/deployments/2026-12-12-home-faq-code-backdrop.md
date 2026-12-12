# Home FAQ code backdrop: deployment

- Task ID: `2026-12-12-home-faq-code-backdrop`.
- Goal: the FAQ block of the home page is full width and tall, with the
  LetterGlitch code animation behind it, like the hero effects.
- Affected services/targets: Web only. No migration, no configuration.
- Implementation PR: [ReviewRouter #1103](https://github.com/777genius/review-router-ai/pull/1103).
- Implementation reference: pending merge.
- Dependencies: none. Released together with
  [Account settings sections](2026-12-12-account-settings-sections.md).
- Last updated: `2026-12-12`.

## Environment status

| Environment / target | Status    | Actual deployed version / image | Last verified (UTC) | Evidence / next step / blocker                 |
| -------------------- | --------- | ------------------------------- | ------------------- | ---------------------------------------------- |
| staging              | `pending` | Not verified                    | Not verified        | No staging stand is used for this task.        |
| production           | `pending` | Not verified                    | Not verified        | Merge, release with `release.sh`, then verify. |

`pending` means no verified completion is recorded. A merge or green CI alone is
not `deployed`.

## Applicability and prerequisites

The backdrop mounts only when the visitor allows motion and the block is on
screen. The vendored component is unchanged apart from its header; `NOTICE`
lists it next to AcidSquares.

## Ordered rollout

1. Release the merged commit with `deploy/hetzner/release.sh all <sha> --apply`.
2. Open the home page on production: the FAQ block spans the full width, shows
   the animated code behind the questions, and the questions still open and close.

## Retry, partial completion, and rollback

Web-only change: roll back by deploying the previous release.

## Related links

- [Release process](../operations/07-environments-and-release-management.md).

## Execution log

| Time (UTC) | Environment | Operator | Actual version / image | Step and observed result | Evidence | Next action |
| ---------- | ----------- | -------- | ---------------------- | ------------------------ | -------- | ----------- |
