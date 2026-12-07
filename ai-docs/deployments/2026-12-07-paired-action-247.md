# Paired Action 247 rollout

- Task ID: `2026-12-07-paired-action-247`.
- Scope: pair public Action `v1.0.247` with the current ReviewRouter control plane and complete the coordinated runtime rollout.
- Expected public Action commit: `d6f83b2b5e0bc6f2ed2ca74e52b66b1098ddcd06`.
- Dependencies: public release run [47719490358](https://github.com/777genius/review-router/actions/runs/47719490358), exact resulting-main qualification, the release process and all applicable existing deployment records.

| Environment | Status | Actual version | Next step |
| --- | --- | --- | --- |
| Staging | `pending` | Not verified | Confirm the public release and paired source qualification; reconcile migrations and test the coordinated image. |
| Production | `pending` | Not verified for this task | Deploy the qualified coordinated cohort, reconcile producer registration and channel only as applicable, and verify App-authored review and close. |

The public release has been dispatched; dispatch is not publication or deployment. Preserve the previous approved producer and follow the release runbook for migration, rollback and channel compatibility. Do not infer Identity activation from code deployment.
