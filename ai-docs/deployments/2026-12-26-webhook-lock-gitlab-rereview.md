# Merged setup webhooks and repeated GitLab reviews

- Task ID: `2026-12-26-webhook-lock-gitlab-rereview`
- Goal: merged pull request webhooks finish, one GitLab gateway error no longer loses a review, and a repeated GitLab review stays on the threads it already opened.
- Affected targets: API and worker code; producer registry, `REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE` and `REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON` on Web, API and worker.
- Implementation: [public Action #425](https://github.com/777genius/review-router/pull/425) and the private pull request that adds this record.
- Implementation reference: engine commit in `deploy/gitlab/review-engine.commit`.
- Dependencies: none. The GitHub Action channel stays on 250.
- Last updated: `2026-12-26`.

## Environment status

| Environment / target | Status    | Actual deployed version / image | Last verified (UTC) | Evidence / next step                   |
| -------------------- | --------- | ------------------------------- | ------------------- | -------------------------------------- |
| staging              | `pending` | Not verified                    | Not verified        | Not part of this rollout.              |
| production           | `pending` | Not verified                    | Not verified        | Publish the GitLab image, then deploy. |

## Applicability and prerequisites

No migration and no new grant. The API role keeps read-only access to
`RepositoryConnection`; the webhook takes its row lock through
`rr_review_run_checkout_repository_lock` (migration 000135), which the canonical
ACL already lets only the API execute.

## Ordered rollout

1. Wait for green `CI` on the merged `main` commit and for `GitLab Runtime Image`
   to publish and attest the image of that commit.
2. Append a producer row for the engine commit to the registry file. Copy the 250
   row and change only the two commits, the producer id and the `dist/index.js`
   digest. Keep every old row.
3. Run `release.sh all <sha> --apply` once, with the image digest and the extended
   bindings in `RR_SWAP_EXTRA_UPDATES`. The new binding row keeps
   `"supportsSelfManaged": true`. Do not edit older rows.

## Verification and completion

- `/ready` returns 200 and all four roles run the release.
- No new `permission denied for table RepositoryConnection` in the PostgreSQL log
  after a merged pull request webhook.
- A second review of the same merge request on a disposable GitLab project adds
  no second thread for a finding whose thread is still open on the diff.

## Retry, partial completion, and rollback

Follow the [fleet rollback](../../deploy/hetzner/README.md#rollback). Set the
image back to the previous digest and keep all binding and producer rows while
jobs from either image can still run.

## Related links

- [Release process](../operations/07-environments-and-release-management.md).
- [Paired Action 250](2026-12-25-paired-action-250.md).
