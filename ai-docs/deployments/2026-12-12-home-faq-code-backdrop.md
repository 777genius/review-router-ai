# Home FAQ code backdrop: deployment

- Task ID: `2026-12-12-home-faq-code-backdrop`.
- Goal: the FAQ block of the home page is full width and tall, with the
  LetterGlitch code animation behind it, like the hero effects.
- Affected services/targets: Web only. No migration, no configuration.
- Implementation PR: [ReviewRouter #1103](https://github.com/777genius/review-router-ai/pull/1103).
- Implementation reference: shipped from branch commit `6566d34c108058687aadc20eab0a66277bb61f7c` before merge (reported local checks; see the release document).
- Dependencies: none. Released together with
  [Account settings sections](2026-12-12-account-settings-sections.md).
- Last updated: `2026-12-12`.

## Environment status

| Environment / target | Status      | Actual deployed version / image | Last verified (UTC) | Evidence / next step / blocker                                                                                                                                                                                                                                                                                                                              |
| -------------------- | ----------- | ------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending`   | Not verified                    | Not verified        | No staging stand is used for this task.                                                                                                                                                                                                                                                                                                                     |
| production           | `installed` | RR `6566d34c`                   | 2026-12-12          | Released together with the account settings (`6566d34c`); on the home page the FAQ block spans the full width (1312 x 559 px at a 1312 px viewport), the code animation canvas is mounted and the questions are listed. Durable rollout receipt, verification time, animation and open/close checks remain unrecorded; verify them before marking deployed. |

`pending` means no verified completion is recorded. A merge or green CI alone is
not `deployed`.

## Applicability and prerequisites

The backdrop mounts only when the visitor allows motion and the block is
near the viewport. This release adds upstream LetterGlitch TSX and CSS with local context recovery and resource cleanup; `NOTICE`
lists it next to AcidSquares.

## Ordered rollout

1. Release the merged commit with `deploy/hetzner/release.sh all <sha> --apply`.
2. Open the home page in a WebGL2 desktop browser with motion enabled, a fine
   pointer, at least 640 px viewport width and more than two hardware threads
   and 2 GB of reported device memory. Scroll to the FAQ and verify: the FAQ block spans the full width, shows
   the animated code behind the questions, and the questions still open and close.

## Retry, partial completion, and rollback

Follow the [Hetzner fleet rollback](../../deploy/hetzner/README.md#rollback)
to restore the previous containers. Verify their compatibility with the retained
database schema before switching back.

## Related links

- [Release process](../operations/07-environments-and-release-management.md).

## Execution log

| Time (UTC) | Environment | Operator | Actual version / image | Step and observed result | Evidence | Next action |
| ---------- | ----------- | -------- | ---------------------- | ------------------------ | -------- | ----------- |
