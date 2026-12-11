# Paired Action 247 rollout

- Task ID: `2026-12-07-paired-action-247`.
- Scope: pair public Action `v1.0.247` with a qualified ReviewRouter release cohort.
- Affected targets: the public Action and the coordinated API/worker/Web rollout.
- Dependencies: exact-source paired qualification, the [release process](../operations/07-environments-and-release-management.md), and all applicable [deployment tasks](README.md).

## Implementation and public publication

[Control-plane pairing #1071](https://github.com/777genius/review-router-ai/pull/1071)
merged on 2026-12-07 at 04:38:31 UTC as
`e3e82c6df7220d0f1e164610565f55ea6931c3f9`.
It changes the CI producer pin to
`18486cd6788f1127dc2c5f9d0bf426c84049bd3f` and adds this handoff.
That PR introduces no SaaS runtime code, schema migration or activation command.
Migrations and rollout requirements from other tasks in the selected cohort
still apply.

Public [release run 47727622822](https://github.com/777genius/review-router/actions/runs/47727622822)
completed successfully on that Action commit. The immutable `v1.0.247` and
moving `v1` refs both resolved to it in the 2026-12-07 04:48 UTC checkpoint.
This establishes public publication, not staging or production deployment.
The earlier [release run 47719490358](https://github.com/777genius/review-router/actions/runs/47719490358)
failed its artifact check and published no tag;
public [PR #416](https://github.com/777genius/review-router/pull/416)
corrects the embedded versions. Preserve that failed attempt separately.

The [natural CI for the pairing merge](https://github.com/777genius/review-router-ai/actions/runs/47750704330)
subsequently exposed deployment-record formatting and stale landing-provider
assertion failures. The existing repairs merged through
[#1073](https://github.com/777genius/review-router-ai/pull/1073) and
[#1074](https://github.com/777genius/review-router-ai/pull/1074). Retain that
execution's actual result and qualify the chosen shipping revision separately.
Earlier runs using Action
`a24b2a25d36334a66e6d0a3db6e8cb5a4ff2eef3` do not qualify the new producer pin.
Successful publication alone does not qualify the paired runtime cohort.

## Environment status

| Environment | Status     | Actual version                                                                                                                      | Next step                                                                                         |
| ----------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Staging     | `pending`  | Not verified                                                                                                                        | Not exercised; the owner rolled production directly.                                              |
| Production  | `deployed` | Private `ccefc78f3553dbc3f375e992c84c1ab31e23ce26` (image `03143e2a4cb9`); public Action `18486cd6788f1127dc2c5f9d0bf426c84049bd3f` | Runtime, producer registration, channel promotion and App-authored review verified on 2026-12-10. |

The [paired Action 246 record](2026-12-01-paired-action-246.md) retains the
previous production receipts and unresolved acceptance with their original
versions. They are not relabeled as Action 247 deployment evidence.

## Rollout, verification and rollback

Follow the [release order](../operations/07-environments-and-release-management.md#release-order)
for a qualified, approved cohort containing the selected public Action and
compatible API/worker/Web images. Reconcile every applicable task's migration,
configuration and verification requirements. Keep staging's application,
database and credentials separate as described in
[Environments](../operations/07-environments-and-release-management.md#environments).

Use the existing procedure for producer registration and channel promotion
only when applicable. Preserve the previous approved producer and compatible
rollback cohort. Verify an App-authored review and its close on the actual
environment, and record the deployed commit/image, selected Action, evidence
and remaining work in the table above. Code deployment does not establish
Identity activation; retain the separate
[Identity adoption gates](2026-12-04-shared-identity-adoption.md).

If rollback is needed, follow the
[rollback procedure](../operations/07-environments-and-release-management.md#rollback)
and its migration/channel compatibility requirements. This pairing change
does not introduce a reverse migration. Record the actual rollback versions
and environment verification; do not replace historical receipts.

## Production rollout, 2026-12-10

- Source `ccefc78f` (resulting main of the 247 pin). Image built on the host from `git archive` through `deploy/hetzner/release.sh`; label revision verified.
- Full pgBackRest backup `20261210-185159F` before migration. `prisma migrate deploy` applied `000173_review_scheduling_pause` and `000174_central_owner_adoption` (ledger 188 rows, 0 unfinished); canonical runtime ACL and worker repository sync grant applied.
- Fleet swap (web, API, worker, skills scan) from `d524c09d` to `ccefc78f`. `release.sh verify`: one running container per role with no restarts, API and worker privilege checks passed, `/ready` 200. Previous containers are kept as `*-before-ovl-*` for rollback.
- Producer 247 registered: file registry grew from 74 to 75 rows (sha256 `30d935987524ab75919adc45c213a652e511af2b4c1aa8b95019f30e26934175`, the old row set unchanged, old file kept as `producer-release-attestations.246.bak`), then registered through the trusted materializer with read-back. The 247 row differs from the 246 row only in commit, producer id and `dist/index.js` digest (`9675dcb1...`). `dist/context-gateway.js`, the installer script and the contract digests are identical to 246.
- Fleet overlay set `REVIEW_ROUTER_CODEX_ROTATING_ACTION_REF`, `REVIEW_ROUTER_ACCOUNT_GATEWAY_ACTION_REF` and the installer version/URL to 247, and appended 246 to the allowed refs. The installer SHA-256 is unchanged.
- `workflow-v1` promoted from `a24b2a25` to `18486cd6` by [promotion run 48616485034](https://github.com/777genius/review-router/actions/runs/48616485034), compare-and-swap on the previous SHA.
- Production E2E on the disposable `rr-codex-rotating-e2e` PR 149: [run 48610415345](https://github.com/777genius/rr-codex-rotating-e2e/actions/runs/48610415345) (new backend, Action 246) and [run 48618549849](https://github.com/777genius/rr-codex-rotating-e2e/actions/runs/48618549849) (`workflow-v1` at `18486cd6`) both succeeded; progress and summary comments are authored by the App bot, not `github-actions[bot]`. Both runs reported no findings on the intentional payment-status defect, so this verifies the delivery path, not review quality. The canary PR is closed.
- Not verified: Identity activation (separate gates), staging, the 247 quality fix on a case with a known finding. GitHub-hosted jobs waited about 20 minutes in queue each time.
- Rollback: stop the new containers, rename the `*-before-ovl-*` set back and restore the canonical env files from the custody `snapshot.json`; migrations 173/174 are additive. To undo the channel, promote `workflow-v1` back to `a24b2a25` with the same workflow.
