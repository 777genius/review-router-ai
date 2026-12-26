# Merged setup webhooks and repeated GitLab reviews

- Task ID: `2026-12-26-webhook-lock-gitlab-rereview`
- Goal: merged pull request webhooks finish, one GitLab gateway error no longer loses a review, and a repeated GitLab review stays on the threads it already opened.
- Affected targets: API and worker code; producer registry, `REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE` and `REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON` on Web, API and worker.
- Implementation: [#1168](https://github.com/777genius/review-router-ai/pull/1168), [#1169](https://github.com/777genius/review-router-ai/pull/1169); engine [#425](https://github.com/777genius/review-router/pull/425), [#426](https://github.com/777genius/review-router/pull/426).
- Implementation reference: `f7b5b7b5ed9de823074f39dc7c572459c512e8a4`, engine `f079ae41bd5bd96c7a51d8c4b51fe31ce13111d7`; previous release `5609be72`.
- Dependencies: none. The GitHub Action channel stays on 250.
- Last updated: `2026-12-26`.

## Environment status

| Environment / target | Status      | Actual deployed version / image                                        | Last verified (UTC) | Evidence / next step                                                                                |
| -------------------- | ----------- | ---------------------------------------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------- |
| staging              | `pending`   | Not verified                                                           | Not verified        | Not part of this rollout.                                                                           |
| production           | `installed` | RR `f7b5b7b5`, image `sha256:bc818c0a`, GitLab image `sha256:42ece762` | 2026-12-26 04:31    | All roles run the release, `ready=200`. Left: a second review on a disposable GitLab merge request. |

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

The previous containers are kept as `*-before-ovl-*` on `5609be72`. The registry
file before this change is `producer-release-attestations.json.bak-20261226-gitlab-engine`.

## Execution log

| Time (UTC)       | Environment  | Actual version / image                                                    | Step and observed result                                                 |
| ---------------- | ------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 2026-12-26 04:23 | GitLab image | `sha256:42ece7622811281b07bb7541597acf7a9c4b43879664f26ca502ecc31b91272b` | Published from `f7b5b7b5` after green CI; the provenance check passed.   |
| 2026-12-26 04:23 | production   | registry file                                                             | Row 78 appended for the engine commit, old rows unchanged.               |
| 2026-12-26 04:29 | production   | `f7b5b7b5`                                                                | Full backup `20261226-052904F` without errors; no pending migrations.    |
| 2026-12-26 04:30 | production   | `f7b5b7b5`                                                                | API, worker, scan and Web started; privilege checks passed, `ready=200`. |
| 2026-12-26 04:30 | production   | GitLab projects                                                           | The worker moved both active GitLab.com projects to the new image.       |

## Related links

- [Release process](../operations/07-environments-and-release-management.md).
- [Paired Action 250](2026-12-25-paired-action-250.md).
