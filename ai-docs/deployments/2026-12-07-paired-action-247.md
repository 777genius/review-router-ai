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

| Environment | Status    | Actual version             | Next step                                                                                                      |
| ----------- | --------- | -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Staging     | `pending` | Not verified               | Qualify the selected paired cohort, reconcile applicable migrations and verify the authorized staging rollout. |
| Production  | `pending` | Not verified for this task | After release and staging gates, deploy the qualified cohort and verify App-authored review and close.         |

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
