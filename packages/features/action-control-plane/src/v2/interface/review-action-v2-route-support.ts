import type { FastifyInstance } from "fastify";
import {
  reviewActionV2SchemaSlot,
  reviewActionV2SupportedContracts,
  createReviewActionV2ErrorResponse,
  createReviewActionV2ResultResponse,
  parseReviewActionV2Request,
  reviewActionV2Operations,
  ReviewActionV2OperationId,
  ReviewActionV2ProtocolErrorCode,
  type ReviewActionV2RequestMap,
  type ReviewActionV2ResultMap,
} from "@reviewrouter/protocol-review-action-v2";
import {
  ReviewActionV2RouteFailure,
  toSafeReviewActionV2RouteFailure,
} from "./review-action-v2-route-failure.js";

export type ReviewActionV2RouteRuntimeDependencies = {
  readonly readServerTime: () => Promise<Date>;
  readonly createRequestId: () => string;
  readonly assertAuthorizationSchema?: (
    token: string,
    schemaDigest: string,
  ) => Promise<void>;
  readonly recordProtocolRejection?: (input: {
    readonly operationId: ReviewActionV2OperationId;
    readonly protocolErrorCode: ReviewActionV2ProtocolErrorCode;
    readonly protocolIssues: readonly string[];
    readonly requestId: string;
    readonly statusCode: number;
    readonly internalFailureClass?: string;
    readonly internalFailureCode?: string;
    readonly internalFailureCauseCode?: string;
    readonly internalFailureStage?: ReviewActionV2InternalFailureStage;
    /** Safe issues of a typed failure the operation contract cannot carry. */
    readonly internalFailureIssues?: readonly string[];
  }) => void;
};

export enum ReviewActionV2InternalFailureStage {
  InvestigationTurnCommitObservation = "investigation_turn_commit_observation",
  InvestigationTurnCommitRestore = "investigation_turn_commit_restore",
  InvestigationTurnCommitAggregate = "investigation_turn_commit_aggregate",
  InvestigationTurnCommitMutation = "investigation_turn_commit_mutation",
  ExecutionStartWorkSlots = "execution_start_work_slots",
  ExecutionStartAdmission = "execution_start_admission",
}

const internalFailureStages = new WeakMap<
  Error,
  ReviewActionV2InternalFailureStage
>();

const safeInternalFailureClasses = new Set([
  "AggregateError",
  "Error",
  "PrismaClientInitializationError",
  "PrismaClientKnownRequestError",
  "PrismaClientRustPanicError",
  "PrismaClientUnknownRequestError",
  "PrismaClientValidationError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
]);

const safeProtocolErrorCodes: ReadonlySet<string> = new Set(
  Object.values(ReviewActionV2ProtocolErrorCode),
);

const safeInternalFailureCodes = new Map<string, string>([
  ["P2000", "prisma_value_too_long"],
  ["P2002", "prisma_unique_constraint"],
  ["P2003", "prisma_foreign_key_constraint"],
  ["P2011", "prisma_null_constraint"],
  ["P2012", "prisma_required_value_missing"],
  ["P2021", "prisma_table_missing"],
  ["P2022", "prisma_column_missing"],
  ["P2024", "prisma_connection_pool_timeout"],
  ["P2025", "prisma_record_missing"],
  ["P2028", "prisma_transaction_failed"],
  ["P2034", "prisma_transaction_conflict"],
  [
    "investigation_command_restore_invalid",
    "investigation_command_restore_invalid",
  ],
  ["investigation_concurrency_conflict", "investigation_concurrency_conflict"],
  ["investigation_idempotency_conflict", "investigation_idempotency_conflict"],
  ["investigation_lease_fencing_stale", "investigation_lease_fencing_stale"],
  ["store_snapshot_missing", "investigation_store_snapshot_missing"],
  ...[
    "investigation_conclusion_persistence_invalid",
    "investigation_finding_evidence_binding_corrupt",
    "investigation_finding_evidence_invalid",
    "investigation_finding_evidence_line_invalid",
    "investigation_finding_evidence_path_invalid",
    "investigation_inventory_closure_invalid",
    "investigation_inventory_seed_mismatch",
    "investigation_lease_attempt_stale",
    "investigation_commit_snapshot_missing",
    "investigation_command_snapshot_missing",
    "investigation_coverage_profile_unsupported",
    "investigation_immutable_identity_changed",
    "investigation_obligation_missing",
    "investigation_obligation_deletion_forbidden",
    "investigation_obligation_identity_changed",
    "investigation_obligation_receipt_missing",
    "investigation_obligation_proposal_path_hash_mismatch",
    "investigation_obligation_proposal_requirement_invalid",
    "investigation_operation_backed_discovery_evidence_invalid",
    "investigation_operation_backed_discovery_receipt_reused",
    "investigation_operation_receipt_collision",
    "investigation_operation_receipt_missing",
    "investigation_private_material_algorithm_corrupt",
    "investigation_private_material_binding_invalid",
    "investigation_private_material_conflict",
    "investigation_private_material_invalid",
    "investigation_private_material_obligation_invalid",
    "investigation_private_material_parent_missing",
    "investigation_private_material_query_mismatch",
    "investigation_private_material_required",
    "investigation_private_material_transition_invalid",
    "investigation_private_material_unavailable",
    "investigation_persisted_search_query_forbidden",
    "investigation_receipt_attestation_transition_mismatch",
    "investigation_receipt_mutation_forbidden",
    "investigation_text_search_requirement_digest_mismatch",
    "investigation_turn_attestation_invalid",
    "investigation_turn_observation_binding_invalid",
    "investigation_turn_observation_hash_mismatch",
    "investigation_turn_result_current",
    "investigation_turn_result_missing",
    "investigation_turn_result_revoked",
    "investigation_turn_result_stale",
    "investigation_turn_terminal_transition_invalid",
    "investigation_unresolvable_claim_invalid",
    "private_material_unique_conflict_missing",
  ].map((code) => [code, code] as const),
  ...[
    "invocation_flight_acquire_replay_not_restored",
    "invocation_flight_acquired_aggregate_missing",
    "invocation_flight_acquired_identity_mismatch",
    "invocation_flight_acquired_lease_missing",
    "invocation_flight_owner_aggregate_mismatch",
    "invocation_flight_owner_execution_missing",
    "invocation_flight_owner_lease_not_active",
    "invocation_flight_owner_slot_missing",
    "invocation_flight_provider_lane_mismatch",
    "invocation_flight_requires_provider_execution",
    "projection_envelope_json_invalid",
    "projection_occurrence_authority_mismatch",
    "projection_occurrences_invalid",
    "review_assignment_manifest_assignment_count_invalid",
    "review_assignment_manifest_assignment_not_eligible",
    "review_assignment_manifest_bytes_out_of_bounds",
    "review_assignment_manifest_eligible_unaccounted",
    "review_assignment_manifest_excluded_eligible_overlap",
    "review_assignment_manifest_fields_incomplete",
    "review_assignment_manifest_not_object",
    "review_assignment_manifest_path_count_out_of_bounds",
    "review_assignment_manifest_path_invalid",
    "review_assignment_manifest_paths_invalid",
    "review_assignment_manifest_shape_invalid",
    "review_assignment_manifest_uncovered_assigned_overlap",
    "review_assignment_manifest_uncovered_not_eligible",
    "review_assignment_manifest_work_slot_invalid",
    "review_execution_active_lease_aggregate_mismatch",
    "review_execution_active_lease_reference_corrupted",
    "review_execution_active_pointer_corrupted",
    "review_execution_active_scope_corrupted",
    "review_execution_admission_retry_unreachable",
    "review_execution_artifact_binding_corrupted",
    "review_execution_artifact_byte_count_corrupted",
    "review_execution_artifact_envelope_corrupted",
    "review_execution_artifact_index_corrupted",
    "review_execution_artifact_scope_corrupted",
    "review_execution_attachment_retry_exhausted",
    "review_execution_attempt_budget_out_of_bounds",
    "review_execution_database_clock_invalid",
    "review_execution_database_time_invalid",
    "review_execution_database_time_missing",
    "review_execution_duplicate_work_slot_id",
    "review_execution_duplicate_work_slot_semantics",
    "review_execution_fence_unavailable",
    "review_execution_finalization_retry_exhausted",
    "review_execution_finalized_outbox_corrupted",
    "review_execution_finding_count_out_of_bounds",
    "review_execution_invalid_active_lease_set",
    "review_execution_invalid_deadline_order",
    "review_execution_invalid_finalization_window",
    "review_execution_invalid_lease_deadlines",
    "review_execution_invalid_lease_purpose_fields",
    "review_execution_invalid_lease_retention",
    "review_execution_invalid_mutation_epoch",
    "review_execution_invalid_observation_byte_count",
    "review_execution_invalid_observation_finding_count",
    "review_execution_lease_acquire_retry_unreachable",
    "review_execution_lease_aggregate_mismatch",
    "review_execution_lease_identity_reused",
    "review_execution_lease_unique_invariant_violated",
    "review_execution_observation_slot_not_in_aggregate",
    "review_execution_prepare_retry_unreachable",
    "review_execution_prepared_manifest_invalid",
    "review_execution_prepared_reference_corrupted",
    "review_execution_prepared_row_missing",
    "review_execution_prior_active_missing",
    "review_execution_projection_byte_count_mismatch",
    "review_execution_projection_envelope_invalid_json",
    "review_execution_projection_envelope_not_object",
    "review_execution_projection_too_large",
    "review_execution_provider_lane_identity_mismatch",
    "review_execution_prune_limit_invalid",
    "review_execution_recovery_limit_invalid",
    "review_execution_result_window_shorter_than_lease",
    "review_execution_snapshot_missing",
    "review_execution_stream_missing",
    "review_execution_stream_revision_corrupted",
    "review_execution_task_kind_not_supported",
    "review_execution_work_slot_count_out_of_bounds",
    "review_execution_work_slot_missing",
    "review_lease_acquire_decision_unhandled",
    "review_lifecycle_assignment_bounds_invalid",
    "review_provider_lane_invariant_violated",
    "review_provider_scope_concurrency_control_missing",
    "review_request_admission_max_changed_lines_invalid",
    "review_request_admission_verdict_invalid",
    "review_request_ingress_command_invalid",
    "review_request_ingress_commit_sha_invalid",
    "review_request_ingress_duration_invalid",
    "review_request_ingress_installation_invalid",
    "review_request_ingress_payload_invalid",
    "review_request_ingress_repository_invalid",
    "review_request_ingress_trigger_invalid",
    "review_requested_claim_not_allowed",
    "review_requested_claim_term_missing",
    "review_requested_delivery_index_corrupted",
    "review_requested_dispatch_attempt_invalid",
    "review_requested_dispatch_limit_invalid",
    "review_requested_dispatch_retry_unreachable",
    "review_requested_fence_unavailable",
    "review_requested_intent_already_admitted",
    "review_requested_intent_not_pre_admission",
    "review_requested_invalid_claim_deadline",
    "review_requested_invalid_fencing_token",
    "review_requested_invalid_limit",
    "review_requested_invalid_retention",
    "review_requested_invalid_trigger_kind",
    "review_requested_not_before_precedes_creation",
    "review_requested_owner_hash_invalid",
    "review_requested_persisted_admission_incomplete",
    "review_requested_persisted_claim_incomplete",
    "review_requested_preparation_timeout",
    "review_requested_preparation_wait_invalid",
    "review_requested_recovery_attempt_budget_invalid",
    "review_requested_recovery_limit_invalid",
    "review_requested_recovery_observation_unavailable",
    "review_requested_recovery_replacement_invalid",
    "review_requested_recovery_retention_invalid",
    "review_requested_recovery_retry_unreachable",
    "review_requested_recovery_successor_invalid",
    "review_requested_recovery_successor_missing",
    "review_requested_request_index_corrupted",
    "review_requested_rerun_future_attempt_conflict",
    "review_requested_rerun_policy_invalid",
    "review_requested_rerun_resolution_window_invalid",
    "review_requested_rerun_source_identity_corrupted",
    "review_requested_rerun_source_index_corrupted",
    "review_requested_resolution_policy_invalid",
    "review_requested_resolution_window_invalid",
    "review_requested_scope_index_corrupted",
    "review_requested_source_run_attempt_invalid",
    "review_requested_source_run_identity_corrupted",
    "review_requested_terminal_deadline_not_reached",
    "review_requested_terminal_reason_invalid",
    "review_requested_terminal_version_conflict",
    "review_requested_transition_retry_unreachable",
  ].map((code) => [code, code] as const),
]);

export function registerReviewActionV2ProtocolInfoRoute(
  app: FastifyInstance,
): void {
  app.get("/api/action/v2/protocol-info", async (_request, reply) =>
    reply.header("Cache-Control", "no-store").send({
      infoVersion: 1,
      contracts: reviewActionV2SupportedContracts(),
    }),
  );
}

export type ReviewActionV2EnabledHandler<
  Operation extends ReviewActionV2OperationId,
> = {
  readonly capabilityEnabled: true;
  readonly execute: (request: ReviewActionV2RequestMap[Operation]) => Promise<{
    readonly statusCode: number;
    readonly result: ReviewActionV2ResultMap[Operation];
  }>;
};

export function registerReviewActionV2Operation<
  Operation extends ReviewActionV2OperationId,
>(
  app: FastifyInstance,
  operationId: Operation,
  dependencies: ReviewActionV2RouteRuntimeDependencies,
  handler?: ReviewActionV2EnabledHandler<Operation>,
): void {
  const descriptor = reviewActionV2Operations.find(
    (candidate) => candidate.operationId === operationId,
  );
  if (!descriptor) {
    throw new Error(`review_action_v2_route_descriptor_missing:${operationId}`);
  }

  app.post(
    descriptor.path,
    { bodyLimit: descriptor.bodyLimitBytes },
    async (request, reply) => {
      const body = request.body as { schemaDigest?: unknown } | null;
      const slot = reviewActionV2SchemaSlot(body?.schemaDigest);
      // Historical schema slots cannot name newly negotiated operations.
      // Refuse them before invoking their strict parser (which throws for an
      // unknown operation), and do not invoke the handler or read private data.
      if (
        slot &&
        !slot.reviewActionV2Operations.some(
          (item) => item.operationId === operationId,
        )
      ) {
        return reply.code(403).send(
          createReviewActionV2ErrorResponse({
            operationId,
            requestId: dependencies.createRequestId(),
            serverTime: (await dependencies.readServerTime()).toISOString(),
            errorCode: ReviewActionV2ProtocolErrorCode.CapabilityDisabled,
            issues: ["capability_disabled"],
          }),
        );
      }
      const parse =
        slot?.parseReviewActionV2Request ?? parseReviewActionV2Request;
      const errorResponse =
        slot?.createReviewActionV2ErrorResponse ??
        createReviewActionV2ErrorResponse;
      const resultResponse =
        slot?.createReviewActionV2ResultResponse ??
        createReviewActionV2ResultResponse;
      const parsed = parse(operationId, request.body);
      const serverTime = (await dependencies.readServerTime()).toISOString();
      const requestId = parsed.ok
        ? parsed.value.requestId
        : (parsed.requestId ?? dependencies.createRequestId());

      if (!parsed.ok) {
        return reply.code(400).send(
          errorResponse({
            operationId,
            requestId,
            serverTime,
            errorCode: ReviewActionV2ProtocolErrorCode.InvalidRequest,
            issues: parsed.issues,
          }),
        );
      }

      if (!handler || handler.capabilityEnabled !== true) {
        return reply.code(403).send(
          errorResponse({
            operationId,
            requestId,
            serverTime,
            errorCode: ReviewActionV2ProtocolErrorCode.CapabilityDisabled,
            issues: ["capability_disabled"],
          }),
        );
      }

      try {
        if (
          "authorizationToken" in parsed.value &&
          dependencies.assertAuthorizationSchema
        ) {
          await dependencies.assertAuthorizationSchema(
            parsed.value.authorizationToken,
            parsed.value.schemaDigest,
          );
        }
        const outcome = await handler.execute(parsed.value);
        if (!descriptor.successStatuses.includes(outcome.statusCode as never)) {
          throw new Error(
            `review_action_v2_success_status_invalid:${operationId}:${outcome.statusCode}`,
          );
        }
        return reply.code(outcome.statusCode).send(
          resultResponse({
            operationId,
            requestId,
            serverTime,
            result: outcome.result,
          }),
        );
      } catch (error) {
        const failure = toSafeReviewActionV2RouteFailure(error, operationId);
        const diagnostic = {
          operationId,
          protocolErrorCode: failure.errorCode,
          protocolIssues: failure.issues,
          requestId,
          statusCode: failure.statusCode,
          // A typed failure outside this operation's contract is replaced by
          // the generic fallback; keep its original safe code for operators.
          ...(failure === error ? {} : internalFailureDiagnostic(error)),
        };
        try {
          if (dependencies.recordProtocolRejection) {
            dependencies.recordProtocolRejection(diagnostic);
          } else {
            request.log.warn(diagnostic, "Review Action v2 request rejected");
          }
        } catch {
          // Diagnostics must never replace the safe protocol failure response.
        }
        return reply.code(failure.statusCode).send(
          errorResponse({
            operationId,
            requestId,
            serverTime,
            errorCode: failure.errorCode,
            issues: failure.issues,
          }),
        );
      }
    },
  );
}

function internalFailureDiagnostic(error: unknown): Readonly<{
  internalFailureClass: string;
  internalFailureCode: string;
  internalFailureCauseCode?: string;
  internalFailureStage?: ReviewActionV2InternalFailureStage;
  internalFailureIssues?: readonly string[];
}> {
  if (error instanceof ReviewActionV2RouteFailure) {
    // Issues are already normalized to bounded safe slugs by the constructor.
    return Object.freeze({
      internalFailureClass: "ReviewActionV2RouteFailure",
      internalFailureCode: safeProtocolErrorCodes.has(error.errorCode)
        ? error.errorCode
        : "unclassified_internal_error",
      internalFailureIssues: error.issues,
    });
  }
  if (error instanceof Error) {
    const causeCode = safeInternalFailureCauseCode(error);
    const stage = safeInternalFailureStage(error);
    return Object.freeze({
      internalFailureClass: safeInternalFailureClass(error.name),
      internalFailureCode: safeInternalFailureCode(error),
      ...(causeCode === null ? {} : { internalFailureCauseCode: causeCode }),
      ...(stage === null ? {} : { internalFailureStage: stage }),
    });
  }
  return Object.freeze({
    internalFailureClass: "non_error_throwable",
    internalFailureCode: "unclassified_internal_error",
  });
}

function safeInternalFailureClass(value: string): string {
  const normalized = value.trim();
  return safeInternalFailureClasses.has(normalized) ? normalized : "Error";
}

function safeInternalFailureCode(error: Error): string {
  const rawCode = (error as Error & { code?: unknown }).code;
  const candidates = [
    typeof rawCode === "string" ? rawCode : null,
    error.message,
  ];
  for (const candidate of candidates) {
    if (candidate === null) continue;
    const safeCode = safeInternalFailureCodes.get(candidate);
    if (safeCode !== undefined) return safeCode;
  }
  return "unclassified_internal_error";
}

function safeInternalFailureCauseCode(error: Error): string | null {
  const seen = new Set<unknown>([error]);
  let cause: unknown = error.cause;
  for (let depth = 0; depth < 4 && cause instanceof Error; depth += 1) {
    if (seen.has(cause)) return null;
    seen.add(cause);
    const code = safeInternalFailureCode(cause);
    if (code !== "unclassified_internal_error") return code;
    cause = cause.cause;
  }
  return null;
}

function safeInternalFailureStage(
  error: Error,
): ReviewActionV2InternalFailureStage | null {
  return internalFailureStages.get(error) ?? null;
}

export function annotateReviewActionV2InternalFailure(
  error: unknown,
  stage: ReviewActionV2InternalFailureStage,
): unknown {
  if (!(error instanceof Error) || safeInternalFailureStage(error) !== null) {
    return error;
  }
  internalFailureStages.set(error, stage);
  return error;
}
