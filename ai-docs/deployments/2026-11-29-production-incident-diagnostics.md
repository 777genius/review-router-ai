# Production incident diagnostics: deployment

- Task ID: `2026-11-29-production-incident-diagnostics`.
- Goal: identify the failed worker operation and correlate native provider
  failures while preserving dispatch, retry and effect authority.
- Affected targets: ReviewRouter worker and release privilege verifier;
  Account Gateway diagnostic reader; Sub2API native diagnostic emitter.
- Investigation: [#1037](https://github.com/777genius/review-router-ai/pull/1037).
- Separate dependency: [#1040](https://github.com/777genius/review-router-ai/pull/1040),
  owned and delivered by another agent.
- Plan: [production incident repair](../plans/2026-11-29-production-incident-repair.md),
  published on main at `3eb4b06774cc5a64c71a543bb69e7d2bb651a281`.
- Implementation reference: work branches under qualification; exact accepted
  commits and CI evidence must be recorded before rollout.
- Last updated: `2026-11-29`.

## Environment status

Staging: `pending`. Production: `pending`. No installation or feature-specific
verification was performed by this task. No actual deployed image is asserted.
Pending means unverified, not an observation that code is absent.

## Applicability and prerequisites

Use [the release process](../operations/07-environments-and-release-management.md)
and inspect other applicable unfinished deployment tasks. Select exact verified
source/images and reconcile the installed fleet before changing it.

The diagnostics add no database migration, new logging service, credential or
configuration flag. The privilege verifier requires the separate #1040 helper
migrations and intended ACL contract. Do not publish or run new required helper
checks against a release that has not adopted that contract.

Native and Gateway form an ordered reader/emitter update: the old closed Gateway
reader rejects records containing the new optional field.

## Ordered rollout

1. Accept exact-source independent review and required CI for each repository.
   Require actual strict TypeScript, PostgreSQL and native HTTP/subprocess results.
   Source publication and queued/skipped checks do not satisfy this step.
2. Deliver the Account Gateway reader through its existing release path. Verify
   its installed source and acceptance of both old records and valid
   `request_ref`; malformed and extra fields remain rejected.
3. Deliver native through its existing release path. Verify both Responses and
   legacy/chat failure records carry only the validated transport request reference.
   A controlled fixture with concurrent requests must preserve distinct references,
   one upstream invocation per request, and unchanged effect/closure facts.
4. Deliver the ReviewRouter worker through the ordinary verified fleet release.
   Verify safe stage/category/event correlation and that logging failures cannot
   turn completed conflict dispatch into a retry.
5. Complete #1040's own migration/ACL order through its owner and deployment task.
   Then run this task's verifier against each actual API/worker/shared role as
   applicable. Require helper capability and intended direct-write denials;
   assess historical failures separately.
6. Record installed identities, UTC time, actual diagnostic/privilege evidence and
   any outstanding historical records for each environment. Do not relabel
   historical events as repaired from a successful deployment.

## Verification and completion

Follow [the diagnostics runbook](../operations/2026-11-29-production-failure-diagnostics.md).
Worker records must exclude raw error text/payload/SQL/credentials and retain the
trusted outbox ID. A pre-settlement failure is not evidence of a committed retry
or dead letter. No false settlement may be emitted after a storage failure.

Gateway/native records must preserve old-record compatibility, validation bounds
and per-request identity under overlap. Logger/sink failures cannot interrupt
normal draining or introduce another provider call.

The verifier must preserve self-contained stdin transport and distinguish current
privileges from unresolved historical errors. Actual historical inventory
reconciliation is separately recorded operational work. No record repair/replay
was performed by these source changes.

Set `deployed` only after the corresponding environment's actual source/image and
all applicable feature checks have durable evidence.

## Retry, partial completion, and rollback

Reconcile versions before resuming a partial rollout; do not blindly repeat
dispatches, provider calls or historical webhook work. Preserve all durable
unknown-effect and integrity-failure facts.

For correlation rollback, stop or roll back the new native emitter before rolling
back the Gateway reader. Rolling back the reader first can drop entire new-format
diagnostics. The application request/effect contracts themselves are unchanged.

The worker diagnostics can roll back through the ordinary release path. #1040
schema/ACL rollback remains owned by its separate migration runbook; do not revoke
helpers still required by installed consumers. Historical invalid dossier bytes
and stored digests are preserved.

## Implementation and execution record

- Plan review: two independent critique rounds approved; no GitHub approval is
  implied by this internal agent review.
- Source preparation: ReviewRouter integration branch
  `fix/rr1037-production-diagnostics-20261129`; native and Gateway branches
  `fix/rr1037-native-diagnostic-correlation`.
- Local executor disconnected after plan publication. No implementation compiler,
  PostgreSQL or native test PASS is claimed from the disconnected environment.
- Exact-source CI, final independent review and implementation publication:
  pending; update this section with actual results.
- Staging and production: not executed by this task.
