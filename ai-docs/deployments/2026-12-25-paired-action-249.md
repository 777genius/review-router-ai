# Paired Action 249: deployment

- Task ID: `2026-12-25-paired-action-249`
- Goal: reviews show findings grouped by severity with a fix-all prompt, and incomplete or unknown provider results are described accurately.
- Affected targets: public Action, producer registry, API/worker/Web environment, `workflow-v1`.
- Implementation: public [#419](https://github.com/777genius/review-router/pull/419), [#420](https://github.com/777genius/review-router/pull/420), [#421](https://github.com/777genius/review-router/pull/421), version bump [#422](https://github.com/777genius/review-router/pull/422).
- Implementation reference: public Action `4f9685c75797df2e7d2bb17288af6775f68e4467` (`v1.0.249`).
- Dependencies: the [release process](../operations/07-environments-and-release-management.md) and other applicable [deployment tasks](README.md).
- Last updated: `2026-12-25`.

## Environment status

| Environment / target | Status    | Actual deployed version / image | Last verified (UTC) | Evidence / next step                              |
| -------------------- | --------- | ------------------------------- | ------------------- | ------------------------------------------------- |
| staging              | `pending` | Not verified                    | Not verified        | Reconcile actual state before rollout.            |
| production           | `pending` | Not verified                    | Not verified        | Run the ordered rollout below in one fleet batch. |

## Applicability and prerequisites

The pairing changes only the CI producer pin. It adds no migration. Other tasks
in the selected release keep their own migrations and prerequisites.

Compared with Action 247, the current channel producer, these files are
byte-identical: `dist/context-gateway.js`, the seed and reseed installers, the
review-action-v2 contract manifest and `reviewrouter-runtime.yml`.
`dist/index.js` has SHA-256
`b6f45ba364b43d260da8169e1cd6312fcb77acc34b5a59b4252a14d3900547ba`.

The GitLab runtime keeps its separate engine pin,
`deploy/gitlab/review-engine.commit` at Action 248. This task does not move it.

## Ordered rollout

1. Confirm that public `v1.0.249` resolves to the implementation reference and
   that CI on the selected private commit passed with this pin.
2. Append the 249 producer row to the registry on every role that uses it. Copy
   the 247 row and change only the commit, producer id and `dist/index.js`
   digest. Keep every old row.
3. Deploy the fleet. Set `REVIEW_ROUTER_CODEX_ROTATING_ACTION_REF` and
   `REVIEW_ROUTER_ACCOUNT_GATEWAY_ACTION_REF` to 249, append 247 to
   `REVIEW_ROUTER_CODEX_ROTATING_ALLOWED_ACTION_REFS`, and set the installer
   version and URL to 249. The installer SHA-256 is unchanged.
4. Register the producer through the trusted materializer and read it back.
5. Promote `workflow-v1` to `v1.0.249` with the `promote-workflow-channel.yml`
   workflow in the public repository. Its expected current SHA is
   `18486cd6788f1127dc2c5f9d0bf426c84049bd3f`. Do not promote before step 4.

## Verification and completion

On a disposable repository, run a review through `workflow-v1` and check that
its producer is 249, the summary groups findings by severity, and the comments
are authored by the App bot.

## Retry, partial completion, and rollback

Read the registry and the channel SHA before resuming. To undo the channel,
promote `workflow-v1` back to `v1.0.247` with the same workflow, then follow the
[rollback procedure](../operations/07-environments-and-release-management.md#rollback).
Keep both producer rows. An immutable tag is never moved.

## Execution log

| Time (UTC)   | Environment          | Actual version / image | Step and observed result | Next action              |
| ------------ | -------------------- | ---------------------- | ------------------------ | ------------------------ |
| Not executed | staging / production | Not verified           | No rollout recorded.     | Run the ordered rollout. |
