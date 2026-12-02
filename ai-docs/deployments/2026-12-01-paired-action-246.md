# Coordinated Action 1.0.246: deployment

- Task ID: `2026-12-01-paired-action-246`.
- Goal: ship the current coordinated ReviewRouter changes with the exact qualified public Action producer.
- Affected targets: public Action, ReviewRouter Web/API/worker and PostgreSQL; Gateway and Native dependencies are tracked separately.
- Implementation: public Action [PR #412](https://github.com/777genius/review-router/pull/412), merged `d3808001bb73cbe83769c235317e052465bbffdb`; the private pin change is qualified by this branch's CI, not by the previous commit's CI.
- Handoff correction: public Action [PR #413](https://github.com/777genius/review-router/pull/413), merged `a24b2a25d36334a66e6d0a3db6e8cb5a4ff2eef3`. The prior pin failed [main CI](https://github.com/777genius/review-router-ai/actions/runs/46706796670) because the exported expected Action base was not an ancestor of the squash-merged Action. The corrected export uses `d3808001bb73cbe83769c235317e052465bbffdb` as its base and SaaS source `01405fdb92fad53b472eac2a4b1fc1a5632f692d`; cross-repository release-manifest generation and verification passed locally for the corrected pair. Exact resulting-main CI and release gates are still required.
- Dependencies: [incident diagnostics](2026-11-29-production-incident-diagnostics.md), [webhook fence](2026-11-27-webhook-effect-fence.md), [runtime ACL repair](2026-11-29-review-runtime-acl-repair.md), [review failure recovery](2026-11-27-production-review-failure-fixes.md), [identity rollout](2026-11-28-identity-r2-persistence.md), and their recorded qualification, staging and production prerequisites.
- Last updated: 2026-12-01.

## Environment status

| Environment | Status  | Actual version            | Evidence / next step                                                             |
| ----------- | ------- | ------------------------- | -------------------------------------------------------------------------------- |
| staging     | pending | Not verified              | Exact paired source checks, dependency qualification and staging rollout remain. |
| production  | pending | Not deployed by this task | Reconcile fleet and complete the ordered prerequisites before release.           |

`pending` does not imply older related code is absent. A merge or green CI is not deployment.

## Rollout, verification and rollback

Follow the [release process](../operations/07-environments-and-release-management.md). Qualify the exact paired sources and required real PostgreSQL/compiled-consumer gates; release the exact public Action through its normal workflow, then require exact resulting-main CI and release evidence for this pin. Reconcile every applicable deployment task, upgrade Gateway before Native where specified, stage schema and software before production, and drain webhook writers before their migrations. Register the exact approved producer before promoting `workflow-v1`; preserve existing approved producer identities. Verify migration/ACL state, exact installed images and GitHub App-authored disposable-repository review; record actual outcomes and any unresolved steps after an attempt. Retain backups and prior compatible readers; assess migration and channel rollback under the linked tasks rather than replaying deliveries or downgrading across incompatible schema.

## Execution log

| Time (UTC)   | Environment          | Actual version | Result                | Next action                              |
| ------------ | -------------------- | -------------- | --------------------- | ---------------------------------------- |
| Not executed | staging / production | Not verified   | No rollout attempted. | Qualify and execute the ordered release. |
