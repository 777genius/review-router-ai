# Paired Action 250: deployment

- Task ID: `2026-12-25-paired-action-250`
- Goal: reviews show findings grouped by severity with a fix-all prompt, and incomplete or unknown provider results are described accurately. GitLab findings stay on their lines, and a GitLab review whose publication stopped before the write is retried.
- Affected targets: public Action, producer registry, API/worker/Web environment, GitLab runtime image, `workflow-v1`.
- Implementation: public [#419](https://github.com/777genius/review-router/pull/419), [#420](https://github.com/777genius/review-router/pull/420), [#421](https://github.com/777genius/review-router/pull/421), [#423](https://github.com/777genius/review-router/pull/423), version bump [#424](https://github.com/777genius/review-router/pull/424); control plane [#1145](https://github.com/777genius/review-router-ai/pull/1145).
- Implementation reference: public Action `0fd13aeef368fa553a6e41150424435e0d1a9500` (`v1.0.250`). It supersedes `v1.0.249`, which was published and pinned in CI but never activated.
- Dependencies: the [release process](../operations/07-environments-and-release-management.md) and other applicable [deployment tasks](README.md).
- Last updated: `2026-12-25`.

## Environment status

| Environment / target | Status        | Actual deployed version / image  | Last verified (UTC) | Evidence / next step                                                                                                                                                                        |
| -------------------- | ------------- | -------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending`     | Not verified                     | Not verified        | Reconcile actual state before rollout.                                                                                                                                                      |
| production           | `in_progress` | RR `f8b25265`, Action `v1.0.250` | 2026-12-25          | Steps 1, 2, 4 and 5 are done; step 3 is done except the GitLab runtime image. Left: select the published image and append its binding row on API, worker and Web, then run both E2E checks. |

## Applicability and prerequisites

The pairing moves the CI producer pin and the GitLab engine pin,
`deploy/gitlab/review-engine.commit`, to the same released commit. It adds no
migration. Other tasks in the selected release keep their own migrations and
prerequisites.

Compared with Action 247, the current channel producer, these files are
byte-identical: `dist/context-gateway.js`, the seed and reseed installers, the
review-action-v2 contract manifest and `reviewrouter-runtime.yml`.
`dist/index.js` has SHA-256
`4c03ef812294dedc3e4f28795fa9ffb3476629a106cf47b5514a0d8bf84ca6ae`.

## Ordered rollout

1. Confirm that public `v1.0.250` resolves to the implementation reference, CI
   on the selected private commit passed, and the `GitLab Runtime Image`
   workflow published and attested an image from that commit.
2. Append the 250 producer row to the registry on every role that uses it. Copy
   the 247 row and change only the commit, producer id and `dist/index.js`
   digest. Keep every old row.
3. Deploy the fleet with the 250 row already trusted by every API instance
   before Web uses 250. The fleet tools stop all old containers before starting
   new ones; with any rolling method, deploy the trusted overlap first. In the
   same change:
   - set `REVIEW_ROUTER_CODEX_ROTATING_ACTION_REF` and
     `REVIEW_ROUTER_ACCOUNT_GATEWAY_ACTION_REF` to 250;
   - append 247 to `REVIEW_ROUTER_CODEX_ROTATING_ALLOWED_ACTION_REFS`;
   - set `REVIEW_ROUTER_CODEX_ROTATING_INSTALLER_VERSION` and
     `REVIEW_ROUTER_CODEX_ROTATING_INSTALLER_URL` to 250 (the installer SHA-256
     is unchanged);
   - set `REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE` to the attested image digest and
     append its row to `REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON` on
     API, worker and Web. Keep the old row while old jobs can still run or any
     managed branch still uses the old image.
4. Register the producer through the trusted materializer and read it back.
   Stop if the read-back does not show the 250 commit as registered.
5. Only then promote `workflow-v1` to `v1.0.250` with the
   `promote-workflow-channel.yml` workflow in the public repository. Its
   expected current SHA is `18486cd6788f1127dc2c5f9d0bf426c84049bd3f`.

## Verification and completion

On a disposable repository, run a review through `workflow-v1` and check that
its producer is 250, the summary groups findings by severity, and the comments
are authored by the App bot. On a disposable GitLab project, check that the
review uses the new image, publishes its summary and places findings on their
lines.

## Retry, partial completion, and rollback

Read the registry, the fleet environment and the channel SHA before resuming.
Moving the channel back does not change what new setups select, so a rollback of
Action 250 restores all of these:

1. Promote `workflow-v1` back to `v1.0.247` with the same workflow.
2. Set `REVIEW_ROUTER_CODEX_ROTATING_ACTION_REF`,
   `REVIEW_ROUTER_ACCOUNT_GATEWAY_ACTION_REF` and the installer version and URL
   back to 247 in one change. Keep 250 in
   `REVIEW_ROUTER_CODEX_ROTATING_ALLOWED_ACTION_REFS` while its runs or
   namespaces exist.
3. Set `REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE` back to the previous digest. Keep
   both binding rows while jobs from either image can still run.

Keep every producer row and never move an immutable tag. For anything else,
follow the [rollback procedure](../operations/07-environments-and-release-management.md#rollback).

## Execution log

| Time (UTC)       | Environment   | Actual version / image                                                    | Step and observed result                                                                                                                | Next action               |
| ---------------- | ------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| 2026-12-25 12:16 | production    | RR `f8b25265`, Action 250                                                 | The 250 row is in the registry file of API, worker and Web, the Action refs and the installer select 250, and 247 stays allowed.        | Register the producer.    |
| 2026-12-25 12:16 | production    | RR `f8b25265`, Action 250                                                 | The materializer returned `registered_and_read_back` for `0fd13aee` with 77 configured rows; the old producer is unchanged.             | Publish the GitLab image. |
| 2026-12-25 12:27 | production    | RR `f8b25265`, Action 250                                                 | Read-back: the GitLab runtime image is still `sha256:a8a717eb` (Action 248 engine), and `workflow-v1` is still `18486cd6` (247).        | Finish steps 1, 3 and 5.  |
| 2026-12-25 13:10 | public Action | `workflow-v1` at `0fd13aee`                                               | [Promotion run](https://github.com/777genius/review-router/actions/runs/51788260723) succeeded; the tag now resolves to `v1.0.250`.     | Run the GitHub E2E.       |
| 2026-12-25 14:04 | GitLab image  | `sha256:5f59967faf55bc230a22c6b0211f0342abd8e10a945d38e79bcb7158e73e294b` | [Publish run](https://github.com/777genius/review-router-ai/actions/runs/51795881431) published and attested the image from `f8b25265`. | Select it on production.  |
| 2026-12-25 14:07 | production    | RR `f8b25265`, Action 250                                                 | Read-back: API, worker and Web still select the previous image `sha256:a8a717eb`.                                                       | Finish step 3.            |
