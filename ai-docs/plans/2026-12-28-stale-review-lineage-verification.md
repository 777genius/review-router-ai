# R01: candidate post-discovery pair verification

Status: design only. No runtime, admission or cost effects. This does not close R01.

## Proposed v1 boundary

Add a new opt-in capability and task kind `finding_pair_verification`, not a new meaning for the existing `lifecycle_revalidation` packet. The runtime snapshot must freeze the verifier provider/model, response schema, prompt and policy digests, output token and byte limits, deadline and one attempt. Reserve at most one optional slot as part of the admitted assignment manifest, subject to maxWorkSlots and the configured aggregate cost/token budget; without spare capacity or capability, do not create this slot and preserve separate findings. A single slot may batch a small bounded number of pairs. No secret or full prompt is stored in the plan.

The static plan freezes an allowlist of eligible prior target witnesses (ID, fingerprint, thread/live-state hash, inventory hash), revision/head, matching policy, and candidate-selection rules. It deliberately does not claim to know future findings. A newer protocol/capability must be separately negotiated; old producer and in-flight runs retain their original semantics.

## Dynamic commitment and admission

After all discovery slots settle, create an immutable canonical pair commitment once per `(executionId, workSlotId)`, under the same transaction/current-execution fence as admission. Candidate records identify `{observationId, payloadHash, findingIndex, findingHash, targetId, fingerprint, targetStateHash}`; hash the whole bounded sorted list together with version, reviewRevisionHash, headSha, inventoryHash and static-plan hash. Validate:

- Every observation is attached to this exact execution using `ReviewExecutionObservationRefV2`, has matching payload hash, is an accepted discovery task, and its `sourceHeadSha`/scope/revision are correct. Load the exact normalized finding by index from `ReviewEvidenceObservation.payloadJson`, recompute the canonical hash, and reject fabricated/foreign entries.
- Every target belongs to the frozen witness inventory and remains actionable under the same lifecycle/live-state gates. Require one-to-one candidate-to-target mapping and an explicit cap; ambiguity is ineligible. Derive actual finding content server-side or validate every byte against immutable evidence. `sourceFindingId` alone is insufficient. Current engine ID derives from `observationId` and array index in `production-review-projection.ts:731`; projection's later selected/merged aggregate must carry a validated set of these source IDs.
- Prepared manifest must bind the commitment hash, strict output-schema digest, route/capability hash, execution/head and request envelope. Existing lease fencing, plan limits, no-replay attempt count and deadline still apply. Extend companion role and its limits explicitly; do not reinterpret old role or loosen existing packet equality check.

Persist the committed pair set and request hash, plus completed semantic verdict observation and existing dispatch receipt. A migration/table or a versioned durable payload with a uniqueness constraint is required; do not rely on ephemeral `Map` or snapshot process memory. `same_issue` must name both IDs and provide bounded rationale plus literal source-backed evidence; the response must have exactly one result for every committed pair, valid hashes and known enum `{same_issue,different_issue,uncertain}`. A model assertion remains probabilistic, so this cannot provide mathematical proof of sameness; policy must accept this safety tradeoff. Malformed output, disagreement, ambiguous links, stale/human-changed thread, missing evidence, model error, budget exhausted, timeout or unknown dispatch all preserve the new finding and never authorize resolution.

On restore, use only persisted commitment and accepted verifier observation/receipt. Reject changed head, payload, witness or aggregate selection; never construct a fresh candidate set after an unknown effect or retry a possibly dispatched model call. Reuse the existing terminal dispatch state reconciliation. Keep the original static admitted plan immutable.

## Integration points

Control plane:

1. `packages/shared/src/review-action-companion-contracts.ts` and `packages/protocol-review-action-v2` generated contract: versioned capability, immutable plan/commitment schema, strict result contract, limits and compatibility tests.
2. `packages/features/review-executions/src/domain/review-execution.ts`, `packages/features/review-evidence/src/domain/review-evidence-primitives.ts`, Prisma `ReviewTaskKindV2`, evidence observation version/normalizer, schemas and migrations: new task/result and durable pair commitment. Avoid breaking old payloads and generated consumers.
3. `apps/api/src/review-lifecycle-verification.ts`, `apps/api/src/review-action-v2-execution-evidence-observation-validation.ts`, `packages/features/review-run-control/src/infrastructure/prisma/prisma-review-run-companion-dispatch-repository.ts`: validate frozen capability, pending-free discovery, current fence, exact commitment, individual accepted observation provenance, persisted claims, response and strict one-attempt role dispatch. Existing role gating at repository lines 201 and 348–361 shows where distinct handling belongs. Extend source-evidence/readback paths without weakening lifecycle checks.
4. `packages/features/review-run-control/src/domain/review-run-runtime-snapshot.ts`, authorization snapshot and producer-capability registration: opt-in capability, aggregate budget, mixed-version rejection/rollout and migration. The currently enabled stable runtime must not unexpectedly start a paid request.

Engine:

1. `src/review-orchestration/domain/stable-review-work-plan.ts`, `src/review-orchestration/infrastructure/lifecycle-verification-planning.ts` and `lifecycle-verification-invocation.ts`: reserve optional static slot and freeze target policy before dispatch. Do not insert future findings into the old lifecycle packet.
2. `src/review-orchestration/application/run-t0-review-orchestration.ts`: exclude pair slot from reviewer lanes, await all discovery lanes and existing lifecycle evidence, build/persist/validate the commitment once, then execute or terminalize it before projection. Handle fallback reviewers, quota exhaustion, cancellation, provider ownership, deadline and restore explicitly. Current projection receives accepted evidence only at lines ~1269–1280.
3. `src/review-orchestration/infrastructure/production-review-projection.ts` and `src/review-projection/application/build-current-review-projection.ts`: carry the validated selected-finding source IDs and only accept pair decisions whose complete commitment and persisted evidence match; preserve existing one-to-one and human-state checks. Decisions cannot resolve threads; lifecycle verification remains independent.
4. Runtime support for all negotiated supported provider routes, generated bundle update and compatibility checks; capability-off fallback remains unchanged.

## Necessary checks

Unit: identical and differently worded same issue; similar text with different permissions/operators/code; unknown/malformed/incomplete model response; target/finding ambiguity; double-link; stale head, inventory change, human reply and missing anchor. The distinct finding and no-resolution cases must remain visible.

PG17: prove foreign/unattached observation/index/hash/scope and invented witnesses rejected; concurrent commitment creates one immutable result; changed commitment conflicts; no paid call without reserved slot or with discovery pending; role limits, current lease/fence, one dispatch, deadline, effect-unknown restore and no repeat; mixed-version producer/runtime behavior.

Orchestration: multiple parallel reviewers, ordered fallback, no spare slots, optional verifier failure, interrupted-after-dispatch recovery, selected aggregate source binding, projection/publication authority. E2E: three revisions of same MR on GitLab.com and self-managed with attested runtime; record exact source/image, inputs, costs and thread IDs.

## Feasibility and scope

This is feasible only as a coordinated new extension across two repositories; no currently supported mechanism binds an admitted yet unknown dynamic finding set or stores this pair commitment. Engine-only or reuse of `lifecycle_revalidation` violates existing manifest/packet contracts. A complete safe vertical slice needs schema migration and mixed-version rollout, including acceptance on hosted and account gateway transports; an in-memory or capability-disabled stub would not establish the requested E2E behavior. Earlier estimate 900–1800 changed production/test lines is tentative; actual migration, generated fixtures and integration tests may exceed it. No code was changed.

## Follow-up: visible repeat replies

A conservative candidate policy is to publish the complete repeated finding
as a reply to the verified existing discussion, without granting resolution
rights; uncertain or invalid pairs stay separate. This requires its own
publication type and marker: the current thread reply renderer and lifecycle
witness readers recognise only the fixed verified-fix reply. A stale or
human-changed thread, or an unknown publication effect, needs explicit
reconciliation and must not trigger a second write. The exact publication
and admission contracts remain to be designed and verified; this policy is
not implemented or proven.

The selected finding can differ from an accepted discovery observation even
for a singleton source. The platform must validate all relevant bytes or
provide another authoritative aggregate, rather than trusting source IDs
alone. A preliminary follow-up estimate for server and publication work is
2,000–4,000 lines including tests and migrations, plus engine changes. This
is an estimate, not an implementation or a claim of security.

## Implemented, not activated

Platform commit `71afe9538` adds the fenced, persisted pair commitment and
its source-evidence verification. Its PostgreSQL fixture exercises concurrent
create/restore, conflict, stale fencing, revoked authorization and invalid
source provenance on PostgreSQL 17. The fixture directly constructs the pair
slot and uses a controlled selection callback; it does not establish real
admission or a model call. The runtime writer is trusted: direct SQL that
deletes a parent slot can cascade-delete a commitment. Retention follows the
existing terminal-execution prune, not a separately guaranteed deadline.

Platform commit `4cd3bcb10` and local engine commits `0aa7fe64` and
`01733594` add a shared generated structural v3 contract with v1/v2 golden
compatibility tests. The engine and server golden hashes match. The server
explicitly refuses starting v3 executions. Authentication capability,
server-owned budget reservation, production scheduling, dispatch, restart
reconciliation and thread-reply publication are still unimplemented;
no model operation has been enabled by this work.

A further disabled V3-only hold prototype serializes reservation against the
existing companion-dispatch budget. PostgreSQL 17 tests covered concurrent
hold versus dispatch, exhausted limits and revocation; the existing dispatch
also passed with the hold gate off and the new table absent. This is not an
activation guarantee: before enabling it, all writers require a real rollout
fence and the hold table needs an authority/ACL model. V4 Gateway reservation,
consumption, signed checkout and publication remain open.

Migration 000211 stages a database fence for companion-ledger writers,
including an older writer with its application gate disabled. A PG17 test
using an INSERT-only runtime role without SELECT on the new tables confirmed
an ordinary insert without a hold and the expected budget denial with a
hold. The SECURITY DEFINER function's owner must retain its required table
rights at rollout. This fence does not prove that Gateway execution cannot
bypass the ledger, or protect the parent authorization from trusted-runtime
SQL. It must remain disabled as a product capability until those boundaries,
reservation consumption and mixed-version rollout are qualified.

An isolated V6 authorization foundation adds a versioned snapshot and
storage CHECK while leaving the public authorize path disabled before any
write or bearer issuance. Existing runtime/checkout paths reject V6. Local
unit tests and PG17 repository fixtures cover snapshot roundtrip, immutable
owner restoration, and the old relay refusal. The PG tests use controlled
admission fixtures and do not prove a production Gateway call. Delivery of
the capability, a per-allocation ledger for every V6 relay request, the
reserved pair request, and safe publication/reconciliation are still open.
