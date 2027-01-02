import {
  relatedTargetContextHashV1,
  parseRelatedTargetContextV1,
} from "./review-action-v2-related-target-context.js";
import { validatePreparedManifest } from "./review-action-v2-execution-evidence-authority.js";
import { assertLifecycleVerificationPreparedPlan } from "./review-lifecycle-verification.js";
import { isUnattachedAcceptedRestoreSlot } from "./review-execution-publication-restore.js";
import {
  ReviewExecutionState,
  ReviewObservationAttachmentKind,
  ReviewWorkSlotState,
  type ReviewInvocationLease,
} from "@reviewrouter/features-review-executions";
import {
  AcceptReviewObservationStatus,
  LookupReviewEvidenceStatus,
  ProviderResultCompletionStatus,
  ReviewObservationQualityFlag,
  prepareReviewObservationPayload,
  reviewReuseEligibilityPolicyVersion,
  type ReviewObservation,
} from "@reviewrouter/features-review-evidence";
import {
  ReviewActionV2OperationId,
  ReviewActionV2ProtocolErrorCode,
  ReviewEvidenceLookupResultStatus,
  RelatedTargetEvidenceReadbackStatus,
  reviewActionV2PublishedSchemaDigest,
  type ReviewEvidenceCommitRequest,
  type ReviewEvidenceLookupRequest,
  type ReviewRelatedTargetEvidenceReadbackV1Request,
} from "@reviewrouter/protocol-review-action-v2";
import {
  canonicalPayload,
  mapLookup,
  mapCommit,
} from "./review-action-v2-execution-result-mappers.js";
import { assertNotPrDescriptionEvidence } from "./review-pr-description.js";
import { type ReviewActionV2EvidenceHandlerDependencies } from "./review-action-v2-execution-evidence-dependencies.js";
import {
  requireAuthorization,
  requireExecution,
  authorizedVote,
  authorizationScopeHash,
  evidenceTrustDomain,
  toEvidenceScope,
  toEvidenceRevision,
  requireProtocolLimits,
  assertBodyHash,
  verifyLease,
  assertLeaseAuthorization,
  requireLeaseRequest,
  requireLease,
} from "./review-action-v2-execution-evidence-authority.js";
import {
  requireEqual,
  failure,
  parseManifest,
  assertCapturedReviewerManifest,
  required,
  minDate,
  add,
  decimal,
  parsePayload,
  assertRelatedTargetMatrixMatchesPayload,
  enumValue,
} from "./review-action-v2-execution-evidence-validation.js";
import {
  assertLifecycleObservationSource,
  isAdoptionLookupSourceValid,
  reuseAttachmentKind,
  assertLifecycleLeaseEvidence,
} from "./review-action-v2-execution-evidence-observation-validation.js";

// Evidence lookup and commitment with retained authorization and source validation.

export async function lookupEvidence(
  request: ReviewEvidenceLookupRequest,
  d: ReviewActionV2EvidenceHandlerDependencies,
) {
  const authorization = await requireAuthorization(
    request.authorizationToken,
    d,
  );
  const snapshot = await requireExecution(
    request.executionId,
    authorization,
    d.executionQueries,
  );

  assertNotPrDescriptionEvidence(snapshot.execution, request.workSlotId);
  requireEqual(
    snapshot.execution.planHash,
    request.planHash,
    "plan_hash_mismatch",
  );
  const slot = snapshot.execution.workSlots.find(
    (item) => item.workSlotId === request.workSlotId,
  );
  if (!slot)
    throw failure(
      404,
      ReviewActionV2ProtocolErrorCode.NotFound,
      "work_slot_missing",
    );
  requireEqual(
    slot.providerVoteIdentityHash,
    request.providerVoteIdentityHash,
    "provider_vote_slot_mismatch",
  );
  authorizedVote(authorization, request.providerVoteIdentityHash);
  const manifest = parseManifest(
    request.manifestCanonicalJson,
    d.relatedTargetAcceptedReadback !== undefined,
  );
  assertCapturedReviewerManifest(authorization, slot, manifest);
  const scopeHash = await authorizationScopeHash(authorization, d.digest);
  requireEqual(manifest.scopeHash, scopeHash, "manifest_scope_mismatch");
  requireEqual(
    manifest.producerReleaseId,
    authorization.producerReleaseId,
    "manifest_release_mismatch",
  );
  requireEqual(
    manifest.selectedProtocolVersion,
    authorization.selectedProtocolVersion,
    "manifest_protocol_mismatch",
  );
  assertLifecycleVerificationPreparedPlan(
    authorization,
    snapshot.execution.assignmentManifestCanonicalJson
      ? JSON.parse(snapshot.execution.assignmentManifestCanonicalJson)
      : null,
    slot,
    manifest,
  );
  if (manifest.manifestVersion === 2 || manifest.manifestVersion === 3) {
    // A MISS can start a model call. Never return one after any attempt,
    // attachment, or loss of the active execution, even if evidence lookup
    // cannot yet see the result of the earlier attempt.
    if (
      snapshot.execution.state !== ReviewExecutionState.Running ||
      authorization.schemaDigest !== reviewActionV2PublishedSchemaDigest ||
      snapshot.stream.activeExecutionId !== request.executionId ||
      slot.state !== ReviewWorkSlotState.Pending ||
      slot.nextAttemptOrdinal !== 1 ||
      slot.activeLeaseId !== null ||
      slot.acceptedObservationRefId !== null ||
      snapshot.observationRefs.some(
        (ref) => ref.workSlotId === slot.workSlotId,
      ) ||
      snapshot.activeLeases.some(
        (lease) => lease.workSlotId === slot.workSlotId,
      )
    )
      throw failure(
        412,
        ReviewActionV2ProtocolErrorCode.StalePrecondition,
        "related_target_lookup_not_fresh",
      );
    await validatePreparedManifest(
      request,
      authorization,
      slot,
      d,
      snapshot.execution.assignmentManifestCanonicalJson,
      true,
    );
    const context = parseRelatedTargetContextV1(
      manifest.relatedTargetContextCanonicalJson!,
    );
    if (
      context.reviewedHeadSha !== authorization.headSha ||
      context.reviewRevisionHash !== authorization.reviewRevisionHash
    )
      throw failure(
        403,
        ReviewActionV2ProtocolErrorCode.Forbidden,
        "related_target_context_mismatch",
      );
    return {
      statusCode: 200 as const,
      result: {
        status: ReviewEvidenceLookupResultStatus.Miss,
        denialReasons: [],
      },
    };
  }
  const trustDomain = evidenceTrustDomain(authorization.trustDomain);
  const result = await d.evidence.lookupReviewEvidence.execute({
    scope: toEvidenceScope(authorization, scopeHash),
    revision: toEvidenceRevision(authorization),
    planHash: request.planHash,
    executionId: request.executionId,
    ...(isUnattachedAcceptedRestoreSlot(snapshot, slot)
      ? { sourceWorkSlotId: slot.workSlotId }
      : {}),
    manifest,
    manifestKey: request.manifestKey,
    providerInvocationKey: request.providerInvocationKey,
    providerVoteIdentityHash: request.providerVoteIdentityHash,
    trustDomain,
  });
  const selected = result.selected;
  const profile = await requireProtocolLimits(authorization, d);
  if (
    !selected ||
    selected.observation.byteCount > profile.maxObservationBytes ||
    selected.observation.findingCount > profile.maxObservationFindings
  ) {
    return {
      statusCode: 200 as const,
      result: {
        status: ReviewEvidenceLookupResultStatus.Miss,
        denialReasons: selected
          ? [...result.denialReasons, "payload_limit_exceeded"]
          : result.denialReasons,
      },
    };
  }
  const observation = selected.observation;
  if (
    result.status === LookupReviewEvidenceStatus.Shadow &&
    observation.sourceExecutionId !== request.executionId
  ) {
    const replay = await d.contextReplay.prepareReplay({
      authorization,
      snapshot,
      workSlotId: request.workSlotId,
      manifest,
      manifestKey: request.manifestKey,
      providerInvocationKey: request.providerInvocationKey,
      providerVoteIdentityHash: request.providerVoteIdentityHash,
      trustDomain,
      observation,
    });
    if (replay) {
      return {
        statusCode: 200 as const,
        result: {
          status: ReviewEvidenceLookupResultStatus.ReplayRequired,
          ...lookupObservationFields(observation),
          reuseSafetyDecisionHash: selected.reuseSafetyDecisionHash,
          eligibilityPolicyVersion: reviewReuseEligibilityPolicyVersion,
          ...replay,
          denialReasons: result.denialReasons,
        },
      };
    }
  }
  await assertLifecycleObservationSource(
    authorization,
    snapshot,
    request.workSlotId,
    manifest,
    observation,
    d,
  );
  let adoptionSourceLease: ReviewInvocationLease | null = null;
  if (observation.sourceExecutionId === request.executionId) {
    adoptionSourceLease = await d.executionQueries.findLease(
      observation.sourceLeaseId,
    );
    if (
      adoptionSourceLease === null ||
      !(await isAdoptionLookupSourceValid({
        request,
        authorization,
        snapshot,
        observation,
        sourceLease: adoptionSourceLease,
        scopeHash,
        now: d.now(),
        digest: d.digest,
      }))
    ) {
      return {
        statusCode: 200 as const,
        result: {
          status: ReviewEvidenceLookupResultStatus.Miss,
          denialReasons: [
            ...result.denialReasons,
            "adoption_source_facts_unavailable",
          ],
        },
      };
    }
  }
  let attachmentCapability: string | null = null;
  let attachmentKind: ReviewObservationAttachmentKind | null = null;
  if (
    result.status === LookupReviewEvidenceStatus.Hit &&
    selected.canAttach &&
    observation.sourceExecutionId !== request.executionId
  ) {
    attachmentKind = reuseAttachmentKind(selected.eligibility, selected.tier);
    const now = d.now();
    attachmentCapability = await d.capabilities.issueReusableAttachment(
      {
        authorizationId: authorization.authorizationId,
        mutationEpoch: authorization.mutationEpoch,
        scopeHash,
        targetExecutionId: request.executionId,
        targetWorkSlotId: request.workSlotId,
        targetReviewRevisionHash: authorization.reviewRevisionHash,
        targetPlanHash: request.planHash,
        observationId: observation.observationId,
        sourceExecutionId: observation.sourceExecutionId,
        manifest,
        manifestKey: request.manifestKey,
        providerInvocationKey: request.providerInvocationKey,
        providerVoteIdentityHash: request.providerVoteIdentityHash,
        payloadHash: observation.payloadHash,
        byteCount: observation.byteCount,
        findingCount: observation.findingCount,
        attachmentKind,
        reuseSafetyDecisionHash: required(
          selected.reuseSafetyDecisionHash,
          "reuse_safety_decision_missing",
        ),
        eligibilityPolicyVersion: reviewReuseEligibilityPolicyVersion,
        trustDomain,
        expiresAt: minDate(
          add(now, d.timing.attachmentCapabilityDurationMs),
          new Date(observation.reuseExpiresAtMs),
          authorization.expiresAt,
        ),
      },
      now,
    );
  }
  return {
    statusCode: 200 as const,
    result: {
      status: mapLookup(result.status),
      ...lookupObservationFields(observation),
      attachmentCapability,
      attachmentKind,
      reuseSafetyDecisionHash: selected.reuseSafetyDecisionHash,
      eligibilityPolicyVersion: reviewReuseEligibilityPolicyVersion,
      sourceLeaseId: adoptionSourceLease?.leaseId ?? null,
      sourceFencingToken:
        adoptionSourceLease?.fencingToken.toString(10) ?? null,
      sourceOwnerIdHash: adoptionSourceLease?.ownerIdHash ?? null,
      denialReasons: result.denialReasons,
    },
  };
}

/** Read only the observation already attached to this exact slot. */
export async function readRelatedTargetEvidence(
  request: ReviewRelatedTargetEvidenceReadbackV1Request,
  d: ReviewActionV2EvidenceHandlerDependencies,
) {
  if (!d.relatedTargetAcceptedReadback)
    throw failure(
      503,
      ReviewActionV2ProtocolErrorCode.CapabilityDisabled,
      "related_target_readback_disabled",
    );
  const authorization = await requireAuthorization(
    request.authorizationToken,
    d,
  );
  const snapshot = await requireExecution(
    request.executionId,
    authorization,
    d.executionQueries,
  );
  assertNotPrDescriptionEvidence(snapshot.execution, request.workSlotId);
  requireEqual(
    snapshot.execution.planHash,
    request.planHash,
    "plan_hash_mismatch",
  );
  const slot = snapshot.execution.workSlots.find(
    (row) => row.workSlotId === request.workSlotId,
  );
  if (
    !slot ||
    slot.state !== ReviewWorkSlotState.Satisfied ||
    !slot.acceptedObservationRefId
  )
    throw failure(
      412,
      ReviewActionV2ProtocolErrorCode.StalePrecondition,
      "related_target_readback_unavailable",
    );
  const refs = snapshot.observationRefs.filter(
    (ref) => ref.workSlotId === slot.workSlotId,
  );
  const ref = refs[0];
  if (
    refs.length !== 1 ||
    !ref ||
    ref.observationRefId !== slot.acceptedObservationRefId ||
    ref.executionId !== request.executionId ||
    ref.sourceExecutionId !== request.executionId ||
    ref.attachmentKind !== ReviewObservationAttachmentKind.FreshLease ||
    ref.sourceLeaseId === null ||
    ref.sourceFencingToken === null ||
    ref.providerInvocationKey !== request.providerInvocationKey ||
    ref.providerVoteIdentityHash !== request.providerVoteIdentityHash
  )
    throw failure(
      412,
      ReviewActionV2ProtocolErrorCode.StalePrecondition,
      "related_target_readback_unavailable",
    );
  const lease = await d.executionQueries.findLease(ref.sourceLeaseId);
  if (
    !lease ||
    lease.fencingToken !== ref.sourceFencingToken ||
    lease.preparedManifestCanonicalJson !== request.manifestCanonicalJson ||
    lease.preparedManifestKey !== request.manifestKey ||
    lease.providerInvocationKey !== request.providerInvocationKey
  )
    throw failure(
      412,
      ReviewActionV2ProtocolErrorCode.StalePrecondition,
      "related_target_readback_unavailable",
    );
  const prepared = await validatePreparedManifest(
    request,
    authorization,
    slot,
    d,
    snapshot.execution.assignmentManifestCanonicalJson,
    true,
  );
  if (
    prepared.manifest.manifestVersion !== 2 &&
    prepared.manifest.manifestVersion !== 3
  )
    throw failure(
      412,
      ReviewActionV2ProtocolErrorCode.StalePrecondition,
      "related_target_readback_unavailable",
    );
  const accepted = await d.relatedTargetAcceptedReadback({
    authorization,
    snapshot,
    lease,
    observationRefId: ref.observationRefId,
    request: {
      ...request,
      leaseCapability: "",
      idempotencyKey: "readback",
      requestBodyHash: request.manifestKey,
      observationId: ref.observationId,
      payloadHash: ref.payloadHash,
      byteCount: ref.byteCount,
      findingCount: ref.findingCount,
      eligibilityPolicyVersion: ref.eligibilityPolicyVersion,
    },
  });
  const limits = await requireProtocolLimits(authorization, d);
  if (
    accepted.observation.byteCount > limits.maxObservationBytes ||
    accepted.observation.findingCount > limits.maxObservationFindings
  )
    throw failure(
      412,
      ReviewActionV2ProtocolErrorCode.LimitExceeded,
      "related_target_payload_limit_exceeded",
    );
  return {
    statusCode: 200 as const,
    result: {
      status: RelatedTargetEvidenceReadbackStatus.Accepted,
      observationRefId: ref.observationRefId,
      ...lookupObservationFields(accepted.observation),
      eligibilityPolicyVersion: ref.eligibilityPolicyVersion,
      contextHash: accepted.contextHash,
      canonicalContext: accepted.canonicalContext,
    },
  };
}

function lookupObservationFields(observation: ReviewObservation) {
  return {
    observationId: observation.observationId,
    payloadHash: observation.payloadHash,
    payloadCanonicalJson: canonicalPayload(observation),
    byteCount: observation.byteCount,
    findingCount: observation.findingCount,
    actualModel: observation.actualModel,
    qualityFlags: observation.qualityFlags,
    transportAttemptCount: observation.transportAttemptCount,
  } as const;
}

export async function commitEvidence(
  request: ReviewEvidenceCommitRequest,
  d: ReviewActionV2EvidenceHandlerDependencies,
) {
  await assertBodyHash(
    ReviewActionV2OperationId.ReviewEvidenceCommit,
    request,
    d.digest,
  );
  const authorization = await requireAuthorization(
    request.authorizationToken,
    d,
  );
  const now = d.now();
  const authority = await verifyLease(request.leaseCapability, now, d);
  await assertLeaseAuthorization(authority, authorization, d);
  requireLeaseRequest(authority, request.sourceLeaseId, request.ownerIdHash);
  requireEqual(
    authority.attemptId,
    request.attemptId,
    "lease_attempt_mismatch",
  );
  const lease = await requireLease(authority, d.executionQueries, false, now);
  requireEqual(
    lease.fencingToken,
    decimal(request.fencingToken),
    "lease_fencing_mismatch",
  );
  assertRelatedTargetMatrixMatchesPayload(
    request.payloadCanonicalJson,
    request.relatedTargetContextHash,
    request.relatedTargetComparisons,
  );
  // Only the private verifier can admit a V2 observation. It remains invisible
  // to legacy readers and grants no attachment or publication authority.
  const stagedVersion =
    d.relatedTargetEvidenceGuard && lease.preparedManifestCanonicalJson
      ? parseManifest(lease.preparedManifestCanonicalJson, true).manifestVersion
      : undefined;
  const staged =
    !!d.relatedTargetEvidenceGuard &&
    (stagedVersion === 2 || stagedVersion === 3);
  const stagedManifest = staged
    ? parseManifest(lease.preparedManifestCanonicalJson!, true)
    : null;
  if (
    !staged &&
    (request.relatedTargetContextHash !== undefined ||
      request.relatedTargetComparisons !== undefined)
  )
    throw failure(
      422,
      ReviewActionV2ProtocolErrorCode.InvariantViolation,
      "related_target_context_not_authorized",
    );
  if (
    staged &&
    (!stagedManifest?.relatedTargetContextCanonicalJson ||
      typeof request.relatedTargetContextHash !== "string" ||
      !Array.isArray(request.relatedTargetComparisons) ||
      relatedTargetContextHashV1(
        stagedManifest.relatedTargetContextCanonicalJson,
      ) !== request.relatedTargetContextHash)
  )
    throw failure(
      422,
      ReviewActionV2ProtocolErrorCode.InvariantViolation,
      "related_target_context_mismatch",
    );
  if (stagedManifest?.relatedTargetContextCanonicalJson) {
    const allowed = new Set(
      parseRelatedTargetContextV1(
        stagedManifest.relatedTargetContextCanonicalJson,
      ).targets.map((target) => target.targetId),
    );
    if (
      request.relatedTargetComparisons?.some(
        (row) => !allowed.has(row.targetId),
      )
    )
      throw failure(
        422,
        ReviewActionV2ProtocolErrorCode.InvariantViolation,
        "related_target_matrix_mismatch",
      );
  }
  const payload = parsePayload(request.payloadCanonicalJson, staged);
  const prepared = prepareReviewObservationPayload(payload);
  requireEqual(
    await d.digest.digest(prepared.canonicalBytes),
    request.payloadHash,
    "payload_hash_mismatch",
  );
  const sourceSnapshot = await requireExecution(
    authority.executionId,
    authorization,
    d.executionQueries,
  );
  await assertLifecycleLeaseEvidence(
    authorization,
    sourceSnapshot,
    lease.workSlotId,
    lease,
    payload,
    request.actualModel,
    d,
  );
  if (
    staged &&
    stagedManifest &&
    lease.preparedManifestCanonicalJson &&
    lease.preparedManifestKey
  ) {
    const slot = sourceSnapshot.execution.workSlots.find(
      (item) => item.workSlotId === lease.workSlotId,
    );
    if (!slot)
      throw failure(
        422,
        ReviewActionV2ProtocolErrorCode.InvariantViolation,
        "work_slot_missing",
      );
    await validatePreparedManifest(
      {
        manifestCanonicalJson: lease.preparedManifestCanonicalJson,
        manifestKey: lease.preparedManifestKey,
        providerInvocationKey: lease.providerInvocationKey,
        providerVoteIdentityHash: lease.providerVoteIdentityHash,
      },
      authorization,
      slot,
      d,
      sourceSnapshot.execution.assignmentManifestCanonicalJson,
      true,
    );
  }
  const command = {
    attemptId: request.attemptId,
    leaseCapabilityId: authority.capabilityId,
    sourceLeaseId: request.sourceLeaseId,
    ownerIdHash: request.ownerIdHash,
    sourceFencingToken: request.fencingToken,
    completionStatus: enumValue(
      ProviderResultCompletionStatus,
      request.completionStatus,
      "completion_status_invalid",
    ),
    schemaValidated: request.schemaValidated,
    fullyConsumed: request.fullyConsumed,
    actualModel: request.actualModel,
    payload,
    qualityFlags: request.qualityFlags.map((flag) =>
      enumValue(ReviewObservationQualityFlag, flag, "quality_flag_invalid"),
    ),
    transportAttemptCount: request.transportAttemptCount,
    contextDependencyAttestationId: request.contextDependencyAttestationId,
    contextDependencyAttestationHash: request.contextDependencyAttestationHash,
    investigationCertificateId: request.investigationCertificateId,
    investigationCertificateHash: request.investigationCertificateHash,
  };
  const result = staged
    ? await d.evidence.acceptReviewObservation.execute(command, {
        verifyRelatedTargetEvidence: (facts) =>
          d.relatedTargetEvidenceGuard!({
            bearer: request.authorizationToken,
            leaseCapability: request.leaseCapability,
            contextHash: request.relatedTargetContextHash!,
            facts,
          }),
      })
    : await d.evidence.acceptReviewObservation.execute(command);
  return {
    statusCode:
      result.status === AcceptReviewObservationStatus.Accepted
        ? (201 as const)
        : (200 as const),
    result: {
      status: mapCommit(result.status),
      observationId: result.observation?.observationId ?? null,
      historicalOnly: result.historicalOnly ?? false,
      eligibilityPolicyVersion: result.eligibilityPolicyVersion ?? null,
      rejectionReason:
        result.status === AcceptReviewObservationStatus.Rejected
          ? result.reason
          : null,
    },
  };
}
