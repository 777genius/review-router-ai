# Paired Action 247 rollout

- Task ID: `2026-12-07-paired-action-247`.
- Scope: pair public Action `v1.0.247` with the current ReviewRouter control plane and complete the coordinated runtime rollout.
- Expected public Action commit: `18486cd6788f1127dc2c5f9d0bf426c84049bd3f`.
- Dependencies: [public release run 47727622822](https://github.com/777genius/review-router/actions/runs/47727622822), exact resulting-main qualification, the release process and all applicable existing deployment records. The earlier [release run 47719490358](https://github.com/777genius/review-router/actions/runs/47719490358) failed its artifact check and published no tag; public [PR 416](https://github.com/777genius/review-router/pull/416) corrects the embedded versions.

| Environment | Status    | Actual version             | Next step                                                                                                                                          |
| ----------- | --------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Staging     | `pending` | Not verified               | Confirm the public release and paired source qualification; reconcile migrations and test the coordinated image.                                   |
| Production  | `pending` | Not verified for this task | Deploy the qualified coordinated cohort, reconcile producer registration and channel only as applicable, and verify App-authored review and close. |

Public [release run 47727622822](https://github.com/777genius/review-router/actions/runs/47727622822) succeeded on the expected commit, and the immutable `v1.0.247` and moving `v1` refs were read back at that commit. This does not establish staging or production deployment. Preserve the previous approved producer and follow the release runbook for migration, rollback and channel compatibility. Do not infer Identity activation from code deployment.
