import type { ReviewExecutionInputAdmissionPort } from "./review-execution-input-admission-port";
import { createHash } from "node:crypto";
import {
  Prisma,
  ReviewInvocationLeaseStateV2 as PrismaLeaseState,
  type PrismaClient,
  type ReviewInvocationLeaseV2 as LeaseRecord,
} from "@prisma/client";
import {
  ReviewExecutionAdmissionStatus,
  ReviewExecutionAdmissionVerdict,
  ReviewExecutionFinalizeStatus,
  ReviewExecutionLifecycleTransitionStatus,
  ReviewExecutionPrepareStatus,
  ReviewInvocationLeaseAcquireStatus,
  ReviewInvocationLeaseTransitionStatus,
  ReviewObservationAttachmentStatus,
  type AcquireReviewInvocationLeaseCommand,
  type AdoptAcceptedReviewObservationCommand,
  type AttachReusableReviewObservationCommand,
  type AttachReviewObservationCommand,
  type ConfirmReviewExecutionAdmissionCommand,
  type FailAbandonedPreparedExecutionCommand,
  type FailExpiredRunningExecutionCommand,
  type FinalizeReviewExecutionCommand,
  type PrepareReviewExecutionCommand,
  type ReleaseReviewInvocationLeaseCommand,
  type RenewReviewInvocationLeaseCommand,
  type ReviewExecutionCommandPort,
  type ReviewExecutionPrunerPort,
  type ReviewExecutionQueryPort,
  type ReviewInvocationLeaseAcquireResult,
  type ReviewInvocationLeaseTransitionResult,
  type ReviewObservationAttachmentResult,
  type SupersedeReviewExecutionCommand,
  type TerminalizeReviewWorkSlotCommand,
} from "../../application/ports/review-execution-ports";
import type { InvocationFlightQueryPort } from "../../application/ports/invocation-flight-ports";
import {
  createEmptyReviewExecutionStream,
  reviewRevisionsEqual,
  type ReviewExecution,
  type ReviewExecutionScope,
  type ReviewExecutionSnapshot,
  type ReviewExecutionStream,
  type ReviewInvocationLease,
  ReviewInvocationLeasePurpose,
  ReviewExecutionState,
} from "../../domain/review-execution";
import {
  ExecutionAdmissionDecisionStatus,
  ExecutionAdmissionVerdict,
  ExecutionFinalizationDecisionStatus,
  ExecutionFinalizationReplayDecisionStatus,
  ExecutionLifecycleDecisionStatus,
  ExecutionPreparationReplayDecisionStatus,
  LeaseAcquireDecisionStatus,
  LeaseAcquireReplayDecisionStatus,
  LeaseTransitionDecisionStatus,
  ObservationAttachmentDecisionStatus,
  decideAbandonedPreparationFailure,
  decideExpiredRunningExecutionFailure,
  decideExecutionAdmission,
  decideExecutionFinalization,
  decideExecutionFinalizationReplay,
  decideExecutionPreparation,
  decideExecutionPreparationReplay,
  decideExecutionSupersession,
  decideWorkSlotTerminalization,
  WorkSlotTerminalizationDecisionStatus,
  decideFreshObservationAttachment,
  decideLeaseAcquire,
  decideLeaseAcquireReplay,
  decideLeaseExpiry,
  decideLeaseRelease,
  decideLeaseRenewal,
  decideObservationAdoption,
  decideReusableObservationAttachment,
  type ObservationAttachmentDecision,
  type ObservationFacts,
} from "../../domain/review-execution-transitions";
import {
  restoreInvocationFlight,
  type InvocationFlight,
} from "../../domain/invocation-flight";
import {
  artifactCreateData,
  artifactFromRecord,
  executionCreateData,
  executionUpdateData,
  finalizedOutboxData,
  finalizedOutboxIdentity,
  leaseCreateData,
  observationRefCreateData,
  scopeWhere,
  workSlotUpdateData,
  leasePurposeToPrisma,
  leaseStateToPrisma,
  leaseToDomain,
  providerKindToPrisma,
  streamToDomain,
  taskKindToPrisma,
} from "./prisma-review-execution-mappers";
import {
  loadSnapshot,
  loadExecution,
  loadActiveLeases,
  loadLease,
  loadAttachmentTarget,
  sameScope,
  requiredSnapshot,
  type AttachmentTarget,
} from "./prisma-review-execution-snapshot";
import {
  databaseRelativeDate,
  isRetryableTransactionConflictError,
  isTransactionConflictError,
} from "./prisma-review-execution-utils";
type Transaction = Prisma.TransactionClient;

export type ReviewExecutionProgressCapturePort = (
  transaction: Transaction,
  execution: ReviewExecution,
) => Promise<void>;

export class PrismaReviewExecutionStore
  implements
    ReviewExecutionQueryPort,
    ReviewExecutionCommandPort,
    ReviewExecutionPrunerPort,
    InvocationFlightQueryPort
{
  async listExpiredRunning(input: {
    readonly now: Date;
    readonly limit: number;
  }) {
    assertLimit(input.limit);
    const records = await this.prisma.reviewExecutionV2.findMany({
      where: {
        state: "running",
        executionDeadlineAt: { lte: input.now },
      },
      orderBy: [{ executionDeadlineAt: "asc" }, { executionId: "asc" }],
      take: input.limit,
    });
    const snapshots = await Promise.all(
      records.map((record) => this.findExecution(record.executionId)),
    );
    return snapshots.filter(
      (snapshot): snapshot is ReviewExecutionSnapshot =>
        snapshot !== null &&
        snapshot.stream.activeExecutionId === snapshot.execution.executionId,
    );
  }
  /** Candidates only; exact source terminality and authority are rechecked before mutation. */
  async listRevokedRunning(input: {
    readonly before: Date;
    readonly after: string;
    readonly limit: number;
  }) {
    assertLimit(input.limit);
    const records = await this.prisma.$queryRaw<{ executionId: string }[]>`
      SELECT e."executionId" FROM "ReviewExecutionV2" e
      JOIN "ReviewRunAuthorization" a ON a."authorizationId"=e."authorizationId"
      JOIN "ReviewExecutionStreamV2" s ON s."activeExecutionId"=e."executionId"
      JOIN "ReviewRequestedIntent" i ON i."executionId"=e."executionId"
        AND i."authorizationId"=e."authorizationId" AND i."sourceRunId"=e."sourceRunId"
        AND i."sourceRunAttempt"=e."sourceRunAttempt"
      WHERE e.state='running' AND a.state IN ('revoked','expired')
        AND e."updatedAt"<=${input.before} AND e."executionId">${input.after}
      ORDER BY e."executionId" LIMIT ${input.limit}`;
    const snapshots = await Promise.all(
      records.map((record) => this.findExecution(record.executionId)),
    );
    return snapshots.filter(
      (snapshot): snapshot is ReviewExecutionSnapshot =>
        snapshot !== null &&
        snapshot.stream.activeExecutionId === snapshot.execution.executionId,
    );
  }
  constructor(
    private readonly prisma: PrismaClient,
    private readonly options: Readonly<{
      progressCapture?: ReviewExecutionProgressCapturePort;
      historyCapture?: ReviewExecutionProgressCapturePort;
      inputAdmission?: ReviewExecutionInputAdmissionPort;
    }> = {},
  ) {}

  private async captureProgress(
    transaction: Transaction,
    execution: ReviewExecution,
  ): Promise<void> {
    await this.options.historyCapture?.(transaction, execution);
    await this.options.progressCapture?.(transaction, execution);
  }

  async findStream(
    scope: ReviewExecutionScope,
  ): Promise<ReviewExecutionStream | null> {
    const record = await this.prisma.reviewExecutionStreamV2.findFirst({
      where: scopeWhere(scope),
    });
    return record === null ? null : streamToDomain(record);
  }

  async findExecution(
    executionId: string,
  ): Promise<ReviewExecutionSnapshot | null> {
    return this.prisma.$transaction((transaction) =>
      loadSnapshot(transaction, executionId),
    );
  }

  async findByStartIdentity(input: {
    readonly scope: ReviewExecutionScope;
    readonly authorizationId: string;
    readonly startIdentityHash: string;
  }): Promise<ReviewExecutionSnapshot | null> {
    return this.prisma.$transaction(async (transaction) => {
      const record = await transaction.reviewExecutionV2.findFirst({
        where: {
          ...scopeWhere(input.scope),
          authorizationId: input.authorizationId,
          startIdentityHash: input.startIdentityHash,
        },
      });
      return record === null
        ? null
        : loadSnapshot(transaction, record.executionId);
    });
  }

  async findLease(leaseId: string): Promise<ReviewInvocationLease | null> {
    const record = await this.prisma.reviewInvocationLeaseV2.findUnique({
      where: { leaseId },
    });
    return record === null ? null : leaseToDomain(record);
  }

  async findProviderExecutionLeaseByAttemptId(
    attemptId: string,
  ): Promise<ReviewInvocationLease | null> {
    const record = await this.prisma.reviewInvocationLeaseV2.findUnique({
      where: { attemptId },
    });
    return record === null ? null : leaseToDomain(record);
  }

  /**
   * Legacy repository-owned flight observation remains available to its exact
   * callers during the mixed fleet. It is an observation/join path only; new
   * admission and lease capacity are fenced by the scope-local path below.
   */
  async observeActiveInvocationFlightByLane(input: {
    readonly providerVoteIdentityHash: string;
    readonly requestedAt: Date;
  }): Promise<Readonly<{ flight: InvocationFlight | null; observedAt: Date }>> {
    return this.prisma.$transaction(async (transaction) => {
      const observedAt = await databaseNow(transaction);
      const incumbents = await transaction.reviewInvocationLeaseV2.findMany({
        where: {
          providerVoteIdentityHash: input.providerVoteIdentityHash,
          purpose: leasePurposeToPrisma(
            ReviewInvocationLeasePurpose.ProviderExecution,
          ),
          state: PrismaLeaseState.active,
        },
        orderBy: { leaseId: "asc" },
        take: 2,
      });
      if (incumbents.length > 1) {
        throw new Error("review_provider_lane_invariant_violated");
      }
      const record = incumbents[0];
      if (record === undefined) return { flight: null, observedAt };
      const executionRecord = await transaction.reviewExecutionV2.findUnique({
        where: { executionId: record.executionId },
      });
      if (executionRecord === null) {
        throw new Error("invocation_flight_owner_execution_missing");
      }
      const execution = await loadExecution(transaction, executionRecord);
      const slot = execution.workSlots.find(
        (candidate) => candidate.workSlotId === record.workSlotId,
      );
      if (slot === undefined) {
        throw new Error("invocation_flight_owner_slot_missing");
      }
      return {
        flight: restoreInvocationFlight({
          execution,
          slot,
          lease: leaseToDomain(record),
        }),
        observedAt,
      };
    });
  }

  async observeActiveInvocationFlight(input: {
    readonly scope: ReviewExecutionScope;
    readonly providerInvocationKey: string;
    readonly providerVoteIdentityHash: string;
    readonly requestedAt: Date;
  }): Promise<Readonly<{ flight: InvocationFlight | null; observedAt: Date }>> {
    return this.prisma.$transaction(async (transaction) => {
      const observedAt = await databaseNow(transaction);
      // Shared only: this fences the fleet cutover transaction while the
      // observer chooses its read shape. It is not invocation capacity or an
      // account-wide provider lock.
      await transaction.$queryRaw`
        SELECT pg_advisory_xact_lock_shared(1381126735, 1381192279) IS NULL AS "locked"
      `;
      const controls = await transaction.$queryRaw<
        Array<{ activated: boolean }>
      >`
        SELECT "activated"
        FROM "ReviewProviderScopeConcurrencyControl"
        WHERE "singleton" = true
      `;
      if (controls.length !== 1) {
        throw new Error("review_provider_scope_concurrency_control_missing");
      }
      const activated = controls[0]!.activated;
      const incumbents = await transaction.reviewInvocationLeaseV2.findMany({
        where: {
          ...(activated
            ? {
                ...scopeWhere(input.scope),
                providerInvocationKey: input.providerInvocationKey,
              }
            : {
                providerVoteIdentityHash: input.providerVoteIdentityHash,
              }),
          purpose: leasePurposeToPrisma(
            ReviewInvocationLeasePurpose.ProviderExecution,
          ),
          state: PrismaLeaseState.active,
        },
        orderBy: { leaseId: "asc" },
        take: 2,
      });
      if (incumbents.length > 1) {
        throw new Error(
          activated
            ? "review_provider_invocation_invariant_violated"
            : "review_provider_lane_invariant_violated",
        );
      }
      const record = incumbents[0];
      if (record === undefined) return { flight: null, observedAt };
      const executionRecord = await transaction.reviewExecutionV2.findUnique({
        where: { executionId: record.executionId },
      });
      if (executionRecord === null) {
        throw new Error("invocation_flight_owner_execution_missing");
      }
      const execution = await loadExecution(transaction, executionRecord);
      const slot = execution.workSlots.find(
        (candidate) => candidate.workSlotId === record.workSlotId,
      );
      if (slot === undefined) {
        throw new Error("invocation_flight_owner_slot_missing");
      }
      return {
        flight: restoreInvocationFlight({
          execution,
          slot,
          lease: leaseToDomain(record),
        }),
        observedAt,
      };
    });
  }

  async prepareExecution(command: PrepareReviewExecutionCommand) {
    for (let attempt = 1; attempt <= transactionRetryLimit; attempt += 1) {
      try {
        return await this.prisma.$transaction(
          async (transaction) => {
            await lockScope(transaction, command.scope);
            const existing = await transaction.reviewExecutionV2.findFirst({
              where: {
                ...scopeWhere(command.scope),
                authorizationId: command.authorizationId,
                startIdentityHash: command.startIdentityHash,
              },
            });
            if (existing !== null) {
              const execution = await loadExecution(transaction, existing);
              const replay = decideExecutionPreparationReplay({
                existingByStartIdentity: execution,
                canonicalStartHash: command.canonicalStartHash,
              });
              if (
                replay.status ===
                ExecutionPreparationReplayDecisionStatus.Restored
              ) {
                return {
                  status: ReviewExecutionPrepareStatus.Restored,
                  snapshot: requiredSnapshot(
                    await loadSnapshot(transaction, existing.executionId),
                  ),
                };
              }
              return {
                status: ReviewExecutionPrepareStatus.IdempotencyConflict,
              };
            }

            const now = await databaseNow(transaction);
            await ensureStream(transaction, command.scope, now);
            await lockStream(transaction, command.scope);
            const streamRecord = await requiredStreamRecord(
              transaction,
              command.scope,
            );
            const stream = streamToDomain(streamRecord);
            if (stream.version !== command.expectedStreamVersion) {
              return {
                status: ReviewExecutionPrepareStatus.ConcurrencyConflict,
              };
            }
            if (
              await transaction.reviewExecutionV2.findUnique({
                where: { executionId: command.executionId },
              })
            ) {
              return {
                status: ReviewExecutionPrepareStatus.IdempotencyConflict,
              };
            }
            const priorPreparedRecord =
              stream.preparedExecutionId === null
                ? null
                : await transaction.reviewExecutionV2.findUnique({
                    where: { executionId: stream.preparedExecutionId },
                  });
            const priorPrepared =
              priorPreparedRecord === null
                ? null
                : await loadExecution(transaction, priorPreparedRecord);
            const decision = decideExecutionPreparation({
              stream,
              priorPrepared,
              ...command,
              now,
              admissionDeadlineAt: databaseRelativeDate(
                now,
                command.now,
                command.admissionDeadlineAt,
                "admission_deadline",
              ),
              executionDeadlineAt: databaseRelativeDate(
                now,
                command.now,
                command.executionDeadlineAt,
                "execution_deadline",
              ),
              retainUntil: databaseRelativeDate(
                now,
                command.now,
                command.retainUntil,
                "retention_deadline",
              ),
            });
            if (decision.supersededPrepared !== null) {
              if (priorPrepared === null) {
                throw new Error("review_execution_prepared_row_missing");
              }
              await persistExecutionUpdate(
                transaction,
                priorPrepared,
                decision.supersededPrepared,
              );
              await this.captureProgress(
                transaction,
                decision.supersededPrepared,
              );
            }
            await createExecution(transaction, decision.execution);
            await this.captureProgress(transaction, decision.execution);
            await persistStreamUpdate(transaction, stream, decision.stream);
            return {
              status: ReviewExecutionPrepareStatus.Prepared,
              snapshot: requiredSnapshot(
                await loadSnapshot(transaction, decision.execution.executionId),
              ),
            };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
        );
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          return this.resolvePrepareRace(command);
        }
        if (isRetryableSerializationError(error)) {
          if (attempt < transactionRetryLimit) {
            await pauseBeforeTransactionRetry(command.scope, attempt);
            continue;
          }
          return this.resolvePrepareRace(command);
        }
        throw error;
      }
    }
    throw new Error("review_execution_prepare_retry_unreachable");
  }

  async confirmAdmission(command: ConfirmReviewExecutionAdmissionCommand) {
    for (let attempt = 1; attempt <= transactionRetryLimit; attempt += 1) {
      try {
        return await this.prisma.$transaction(
          async (transaction) => {
            await lockScope(transaction, command.scope);
            await lockStream(transaction, command.scope);
            const streamRecord =
              await transaction.reviewExecutionStreamV2.findFirst({
                where: scopeWhere(command.scope),
              });
            const executionRecord =
              await transaction.reviewExecutionV2.findUnique({
                where: { executionId: command.executionId },
              });
            if (streamRecord === null || executionRecord === null) {
              return { status: ReviewExecutionAdmissionStatus.Missing };
            }
            const stream = streamToDomain(streamRecord);
            const execution = await loadExecution(transaction, executionRecord);
            const priorActiveRecord =
              stream.activeExecutionId !== null &&
              stream.activeExecutionId !== execution.executionId
                ? await transaction.reviewExecutionV2.findUnique({
                    where: { executionId: stream.activeExecutionId },
                  })
                : null;
            if (
              stream.activeExecutionId !== null &&
              stream.activeExecutionId !== execution.executionId &&
              priorActiveRecord === null
            ) {
              throw new Error("review_execution_active_pointer_corrupted");
            }
            const priorActive =
              priorActiveRecord === null
                ? null
                : await loadExecution(transaction, priorActiveRecord);
            if (
              priorActive !== null &&
              !sameScope(priorActive, command.scope)
            ) {
              throw new Error("review_execution_active_scope_corrupted");
            }
            const priorActiveLeases =
              priorActive === null
                ? []
                : await loadActiveLeases(transaction, priorActive.executionId);
            const decision = decideExecutionAdmission({
              stream,
              execution,
              priorActive,
              priorActiveLeases,
              authorizationId: command.authorizationId,
              mutationEpoch: command.mutationEpoch,
              requestedRevision: command.requestedRevision,
              observedRevision: command.observedRevision,
              verdict: admissionVerdict(command.verdict),
              checkedAt: await databaseNow(transaction),
            });
            if (decision.status === ExecutionAdmissionDecisionStatus.Restored) {
              return {
                status: ReviewExecutionAdmissionStatus.Restored,
                snapshot: requiredSnapshot(
                  await loadSnapshot(transaction, execution.executionId),
                ),
              };
            }
            if (
              decision.status === ExecutionAdmissionDecisionStatus.Superseded &&
              decision.stream.version === stream.version
            ) {
              return {
                status: ReviewExecutionAdmissionStatus.Superseded,
                snapshot: requiredSnapshot(
                  await loadSnapshot(transaction, execution.executionId),
                ),
              };
            }
            if (stream.version !== command.expectedStreamVersion) {
              return {
                status: ReviewExecutionAdmissionStatus.ConcurrencyConflict,
              };
            }
            if (
              decision.status === ExecutionAdmissionDecisionStatus.NotPrepared
            ) {
              return { status: ReviewExecutionAdmissionStatus.NotPrepared };
            }
            if (decision.status === ExecutionAdmissionDecisionStatus.Deferred) {
              return {
                status: ReviewExecutionAdmissionStatus.Deferred,
                snapshot: requiredSnapshot(
                  await loadSnapshot(transaction, execution.executionId),
                ),
              };
            }
            await persistExecutionUpdate(
              transaction,
              execution,
              decision.execution,
            );
            await this.captureProgress(transaction, decision.execution);
            if (decision.supersededPriorActive !== null) {
              if (priorActive === null) {
                throw new Error("review_execution_prior_active_missing");
              }
              await persistExecutionUpdate(
                transaction,
                priorActive,
                decision.supersededPriorActive,
              );
              await this.captureProgress(
                transaction,
                decision.supersededPriorActive,
              );
            }
            await persistLeaseStates(transaction, decision.revokedPriorLeases);
            await persistStreamUpdate(transaction, stream, decision.stream);
            return {
              status:
                decision.status === ExecutionAdmissionDecisionStatus.Admitted
                  ? ReviewExecutionAdmissionStatus.Admitted
                  : ReviewExecutionAdmissionStatus.Superseded,
              snapshot: requiredSnapshot(
                await loadSnapshot(transaction, execution.executionId),
              ),
            };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
        );
      } catch (error) {
        if (isRetryableSerializationError(error)) {
          if (attempt < transactionRetryLimit) {
            await pauseBeforeTransactionRetry(command.scope, attempt);
            continue;
          }
          return this.resolveAdmissionSerializationExhaustion(command);
        }
        throw error;
      }
    }
    throw new Error("review_execution_admission_retry_unreachable");
  }

  async acquireLease(
    command: AcquireReviewInvocationLeaseCommand,
    internal?: import("../../application/ports/review-execution-ports").ReviewExecutionLeaseInternalContext,
  ): Promise<ReviewInvocationLeaseAcquireResult> {
    if (
      internal &&
      this.options.inputAdmission &&
      this.options.inputAdmission.stagedLockOrder !== "shared_current_scope_v1"
    )
      throw new Error("staged_standard_input_admission_unsupported");
    for (
      let attempt = 1;
      attempt <= acquireTransactionRetryLimit;
      attempt += 1
    ) {
      try {
        return await this.prisma.$transaction(
          (transaction) =>
            this.acquireLeaseWithinTransaction(
              transaction,
              command,
              undefined,
              internal,
            ),
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (
          command.purpose === ReviewInvocationLeasePurpose.ProviderExecution &&
          isLegacyProviderVoteLaneUniqueConstraintError(error)
        ) {
          // The 000079 bridge has no expiresAt filter, so a crashed run's
          // stale lease must be expired here or it busy-polls the whole lane.
          const laneClear =
            await this.reclaimStaleProviderVoteLaneIncumbent(command);
          if (laneClear && attempt < acquireTransactionRetryLimit) {
            continue;
          }
          return { status: ReviewInvocationLeaseAcquireStatus.Busy };
        }
        if (isUniqueConstraintError(error)) {
          if (internal) {
            if (attempt < acquireTransactionRetryLimit) continue;
            return { status: ReviewInvocationLeaseAcquireStatus.Busy };
          }
          return this.resolveLeaseAcquireRace(command);
        }
        if (isRetryableSerializationError(error)) {
          if (attempt < acquireTransactionRetryLimit) {
            await pauseBeforeTransactionRetry(command.scope, attempt);
            continue;
          }
          if (internal)
            return { status: ReviewInvocationLeaseAcquireStatus.Busy };
          return this.resolveLeaseAcquireSerializationExhaustion(command);
        }
        throw error;
      }
    }
    throw new Error("review_execution_lease_acquire_retry_unreachable");
  }

  /** Internal staged pair path. The caller must authenticate and lock the
   * principal, selection, safety and frozen V3 plan before invoking this,
   * including on replay, and recheck all expiry using fresh clocks before
   * transaction commit. This does not grant authority or issue a token. */
  async acquireStagedPairLeaseWithinTransaction(
    transaction: Transaction,
    raw: AcquireReviewInvocationLeaseCommand,
  ): Promise<ReviewInvocationLeaseAcquireResult> {
    if (
      !transaction ||
      typeof transaction !== "object" ||
      Reflect.get(transaction, "$connect") !== undefined ||
      Reflect.get(transaction, "$disconnect") !== undefined ||
      typeof transaction.$queryRaw !== "function"
    )
      throw new Error("staged_pair_transaction_required");
    // Existing input-admission adapters own their own lock ordering and do not
    // yet advertise V3 pair semantics. Do not enter them under staged locks.
    if (this.options.inputAdmission)
      throw new Error("staged_pair_input_admission_unsupported");
    const command = Object.freeze({
      ...raw,
      scope: Object.freeze({ ...raw.scope }),
      limits: Object.freeze({ ...raw.limits }),
      now: new Date(raw.now),
      expiresAt: new Date(raw.expiresAt),
      resultReportUntil: new Date(raw.resultReportUntil),
      retainUntil: new Date(raw.retainUntil),
      ...(raw.notAfter ? { notAfter: new Date(raw.notAfter) } : {}),
    });
    if (command.purpose !== ReviewInvocationLeasePurpose.ProviderExecution)
      throw new Error("staged_pair_provider_execution_required");
    return this.acquireLeaseWithinTransaction(transaction, command, {
      stagedPairExecutionId: command.executionId,
    });
  }

  /** Internal staged standard execution path. Caller owns signed principal,
   * current selection, safety, slot identity and fresh DB-clock rechecks under
   * the compatible locks, including replay. No authorization is granted here. */
  async acquireStagedStandardLeaseWithinTransaction(
    transaction: Transaction,
    raw: AcquireReviewInvocationLeaseCommand,
  ): Promise<ReviewInvocationLeaseAcquireResult> {
    if (
      !transaction ||
      typeof transaction !== "object" ||
      Reflect.get(transaction, "$connect") !== undefined ||
      Reflect.get(transaction, "$disconnect") !== undefined ||
      typeof transaction.$queryRaw !== "function"
    )
      throw new Error("staged_standard_transaction_required");
    if (
      this.options.inputAdmission &&
      this.options.inputAdmission.stagedLockOrder !== "shared_current_scope_v1"
    )
      throw new Error("staged_standard_input_admission_unsupported");
    const command = Object.freeze({
      ...raw,
      scope: Object.freeze({ ...raw.scope }),
      limits: Object.freeze({ ...raw.limits }),
      now: new Date(raw.now),
      expiresAt: new Date(raw.expiresAt),
      resultReportUntil: new Date(raw.resultReportUntil),
      retainUntil: new Date(raw.retainUntil),
      ...(raw.notAfter ? { notAfter: new Date(raw.notAfter) } : {}),
    });
    if (command.purpose !== ReviewInvocationLeasePurpose.ProviderExecution)
      throw new Error("staged_standard_provider_execution_required");
    return this.acquireLeaseWithinTransaction(transaction, command);
  }

  /** Runs the production acquisition on the caller's interactive transaction.
   * Transaction isolation, retries and error handling remain with acquireLease. */
  private async acquireLeaseWithinTransaction(
    transaction: Transaction,
    command: AcquireReviewInvocationLeaseCommand,
    options?: Readonly<{ stagedPairExecutionId: string }>,
    internal?: import("../../application/ports/review-execution-ports").ReviewExecutionLeaseInternalContext,
  ): Promise<ReviewInvocationLeaseAcquireResult> {
    await this.options.inputAdmission?.lock(transaction, command);
    const handle = internal ? await internal.guard.lock(transaction) : null;
    try {
      const result = await this.acquireLeaseBodyWithinTransaction(
        transaction,
        command,
        options,
        internal,
      );
      await handle?.validate(transaction, result);
      return result;
    } finally {
      handle?.close();
    }
  }

  private async acquireLeaseBodyWithinTransaction(
    transaction: Transaction,
    command: AcquireReviewInvocationLeaseCommand,
    options?: Readonly<{ stagedPairExecutionId: string }>,
    internal?: import("../../application/ports/review-execution-ports").ReviewExecutionLeaseInternalContext,
  ): Promise<ReviewInvocationLeaseAcquireResult> {
    await lockScopes(transaction, [command.scope]);
    const executionIdentity = await transaction.reviewExecutionV2.findUnique({
      where: { executionId: command.executionId },
      select: { generation: true },
    });
    const existing =
      executionIdentity === null
        ? null
        : await transaction.reviewInvocationLeaseV2.findFirst({
            where: {
              ...scopeWhere(command.scope),
              executionGeneration: executionIdentity.generation,
              providerInvocationKey: command.providerInvocationKey,
              acquireRequestIdHash: command.acquireRequestIdHash,
            },
          });
    const replay = decideLeaseAcquireReplay({
      existingByAcquireIdentity:
        existing === null ? null : leaseToDomain(existing),
      scope: command.scope,
      executionId: command.executionId,
      acquireRequestIdHash: command.acquireRequestIdHash,
      acquireRequestHash: command.acquireRequestHash,
      ownerIdHash: command.ownerIdHash,
      providerInvocationKey: command.providerInvocationKey,
      preparedManifestCanonicalJson: command.preparedManifestCanonicalJson,
      preparedManifestKey: command.preparedManifestKey,
      providerVoteIdentityHash: command.providerVoteIdentityHash,
      workSlotId: command.workSlotId,
      purpose: command.purpose,
    });
    if (replay.status === LeaseAcquireReplayDecisionStatus.Restored) {
      // A guarded retry must recheck the current memory admission as well as
      // principal/selection; the legacy replay contract remains unchanged.
      if (internal && this.options.inputAdmission) {
        await lockStream(transaction, command.scope);
        await lockExecution(transaction, command.executionId);
        await lockWorkSlot(
          transaction,
          command.executionId,
          command.workSlotId,
        );
        const current = await loadSnapshot(
          transaction,
          command.executionId,
          options,
        );
        const currentNow = await databaseNow(transaction);
        if (
          !current ||
          !(await this.options.inputAdmission.admit(transaction, {
            command,
            execution: current.execution,
            now: currentNow,
          }))
        )
          return { status: ReviewInvocationLeaseAcquireStatus.InputStale };
      }
      return {
        status: ReviewInvocationLeaseAcquireStatus.Restored,
        lease: replay.lease,
      };
    }
    if (
      replay.status === LeaseAcquireReplayDecisionStatus.IdempotencyConflict
    ) {
      return {
        status: ReviewInvocationLeaseAcquireStatus.IdempotencyConflict,
      };
    }
    await lockStream(transaction, command.scope);
    await lockExecution(transaction, command.executionId);
    await lockWorkSlot(transaction, command.executionId, command.workSlotId);
    let snapshot = await loadSnapshot(
      transaction,
      command.executionId,
      options,
    );
    if (snapshot === null) {
      return { status: ReviewInvocationLeaseAcquireStatus.Missing };
    }
    let now = await databaseNow(transaction);
    if (
      this.options.inputAdmission &&
      !(await this.options.inputAdmission.admit(transaction, {
        command,
        execution: snapshot.execution,
        now,
      }))
    ) {
      return { status: ReviewInvocationLeaseAcquireStatus.InputStale };
    }
    // Input admission may wait on current-authority locks. All deadline and
    // lease-duration decisions use the database clock after those waits.
    now = await databaseNow(transaction);
    let decision = await decideLeaseAcquireForSnapshot(
      transaction,
      snapshot,
      command,
      now,
    );
    const early = await persistEarlyLeaseAcquireResult(
      transaction,
      decision,
      snapshot,
      command.executionId,
      options,
    );
    if (early !== null) {
      if (early.snapshot) {
        await this.captureProgress(transaction, early.snapshot.execution);
      }
      return early;
    }
    if (decision.status !== LeaseAcquireDecisionStatus.Acquired) {
      throw new Error("review_lease_acquire_decision_unhandled");
    }
    if (command.purpose === ReviewInvocationLeasePurpose.ProviderExecution) {
      const incumbentRecords =
        await transaction.reviewInvocationLeaseV2.findMany({
          where: {
            ...scopeWhere(command.scope),
            providerInvocationKey: command.providerInvocationKey,
            purpose: leasePurposeToPrisma(
              ReviewInvocationLeasePurpose.ProviderExecution,
            ),
            state: PrismaLeaseState.active,
          },
          orderBy: { leaseId: "asc" },
          take: 2,
        });
      if (incumbentRecords.length > 1) {
        throw new Error("review_provider_invocation_invariant_violated");
      }
      const incumbentRecord = incumbentRecords[0] ?? null;
      if (incumbentRecord !== null) {
        const incumbent = leaseToDomain(incumbentRecord);
        const locallyExpiring =
          decision.expiredLease?.leaseId === incumbent.leaseId;
        if (!locallyExpiring && incumbent.expiresAt > now) {
          return { status: ReviewInvocationLeaseAcquireStatus.Busy };
        }
        if (!locallyExpiring) {
          const incumbentExecutionRecord =
            await transaction.reviewExecutionV2.findUnique({
              where: { executionId: incumbent.executionId },
            });
          const incumbentExecution = incumbentExecutionRecord
            ? await loadExecution(
                transaction,
                incumbentExecutionRecord,
                options,
              )
            : null;
          const expiry = decideLeaseExpiry({
            lease: incumbent,
            execution: incumbentExecution,
            now,
          });
          await persistLeaseTransition(
            transaction,
            incumbent,
            expiry.lease,
            incumbentExecution,
            expiry.execution,
            (tx, execution) => this.captureProgress(tx, execution),
          );
          snapshot = await loadSnapshot(
            transaction,
            command.executionId,
            options,
          );
          if (snapshot === null) {
            return {
              status: ReviewInvocationLeaseAcquireStatus.Missing,
            };
          }
          decision = await decideLeaseAcquireForSnapshot(
            transaction,
            snapshot,
            command,
            now,
          );
          const recomputedEarly = await persistEarlyLeaseAcquireResult(
            transaction,
            decision,
            snapshot,
            command.executionId,
            options,
          );
          if (recomputedEarly !== null) {
            if (recomputedEarly.snapshot) {
              await this.captureProgress(
                transaction,
                recomputedEarly.snapshot.execution,
              );
            }
            return recomputedEarly;
          }
          if (decision.status !== LeaseAcquireDecisionStatus.Acquired) {
            throw new Error("review_lease_acquire_decision_unhandled");
          }
        }
      }
    }
    if (decision.expiredLease !== null) {
      await persistSingleLeaseState(transaction, decision.expiredLease);
    }
    await persistExecutionUpdate(
      transaction,
      snapshot.execution,
      decision.execution,
    );
    await assertLeaseIdentityNotTombstoned(transaction, decision.lease);
    await transaction.reviewInvocationLeaseV2.create({
      data: leaseCreateData(decision.lease),
    });
    await this.captureProgress(transaction, decision.execution);
    return {
      status: ReviewInvocationLeaseAcquireStatus.Acquired,
      lease: decision.lease,
      snapshot: requiredSnapshot(
        await loadSnapshot(transaction, command.executionId, options),
      ),
    };
  }

  async renewLease(
    command: RenewReviewInvocationLeaseCommand,
  ): Promise<ReviewInvocationLeaseTransitionResult> {
    return this.transitionLease(command, (input) =>
      decideLeaseRenewal({
        ...input,
        renewRequestIdHash: command.renewRequestIdHash,
        renewRequestHash: command.renewRequestHash,
        expiresAt: command.expiresAt,
        resultReportUntil: command.resultReportUntil,
        limits: command.limits,
      }),
    );
  }

  async releaseLease(
    command: ReleaseReviewInvocationLeaseCommand,
  ): Promise<ReviewInvocationLeaseTransitionResult> {
    return this.transitionLease(command, decideLeaseRelease);
  }

  async attachObservation(
    command: AttachReviewObservationCommand,
    internal?: import("../../application/ports/review-execution-ports").ReviewExecutionAttachmentInternalContext,
  ): Promise<ReviewObservationAttachmentResult> {
    return this.attach(
      command,
      async (transaction, target, now) => {
        const lease = await loadLease(transaction, command.leaseId);
        return decideFreshObservationAttachment({
          stream: target.stream,
          execution: target.execution,
          slot: target.slot,
          existingRefForSlot: target.existingRefForSlot,
          existingRefByIdentity: target.existingRefByIdentity,
          lease,
          term: command,
          facts: observationFacts(command, command.observationId, now),
        });
      },
      internal,
    );
  }

  async attachReusableObservation(
    command: AttachReusableReviewObservationCommand,
  ): Promise<ReviewObservationAttachmentResult> {
    return this.attach(command, async (_transaction, target, now) =>
      decideReusableObservationAttachment({
        stream: target.stream,
        execution: target.execution,
        slot: target.slot,
        existingRefForSlot: target.existingRefForSlot,
        existingRefByIdentity: target.existingRefByIdentity,
        sourceExecutionId: command.sourceExecutionId,
        attachmentKind: command.attachmentKind,
        reuseSafetyDecisionHash: command.reuseSafetyDecisionHash,
        facts: observationFacts(command, command.observationId, now),
      }),
    );
  }

  async adoptObservation(
    command: AdoptAcceptedReviewObservationCommand,
  ): Promise<ReviewObservationAttachmentResult> {
    return this.attach(command, async (transaction, target, now) => {
      const sourceLease = await loadLease(transaction, command.sourceLeaseId);
      const existingAdoptionLease = await loadLease(
        transaction,
        command.adoptionLeaseId,
      );
      const fencingToken = await nextLeaseFencingToken(transaction);
      return decideObservationAdoption({
        stream: target.stream,
        execution: target.execution,
        slot: target.slot,
        existingRefForSlot: target.existingRefForSlot,
        existingRefByIdentity: target.existingRefByIdentity,
        existingAdoptionLease,
        sourceLease,
        expectedStreamVersion: command.expectedStreamVersion,
        expectedExecutionVersion: command.expectedExecutionVersion,
        sourceLeaseId: command.sourceLeaseId,
        sourceFencingToken: command.sourceFencingToken,
        adoptionLeaseId: command.adoptionLeaseId,
        adoptionAcquireRequestIdHash: command.adoptionAcquireRequestIdHash,
        adoptionAcquireRequestHash: command.adoptionAcquireRequestHash,
        ownerIdHash: command.ownerIdHash,
        leaseCapabilityId: command.leaseCapabilityId,
        capabilitySigningKeyId: command.capabilitySigningKeyId,
        leaseSafetyDecisionHash: command.leaseSafetyDecisionHash,
        fencingToken,
        retainUntil: databaseRelativeDate(
          now,
          command.now,
          command.retainUntil,
          "adoption_retention_deadline",
        ),
        facts: observationFacts(command, command.sourceObservationId, now),
      });
    });
  }

  async finalizeExecution(command: FinalizeReviewExecutionCommand) {
    // Retry only proven local transaction aborts; each attempt reloads fences
    // under the same artifact identity, versions and absolute publication bound.
    for (let attempt = 1; attempt <= transactionRetryLimit; attempt += 1) {
      try {
        return await this.prisma.$transaction(
          async (transaction) => {
            await lockScope(transaction, command.scope);
            await lockStream(transaction, command.scope);
            await lockExecution(transaction, command.executionId);
            const existingRecord =
              await transaction.finalizedReviewProjectionArtifactV2.findUnique({
                where: { executionId: command.executionId },
              });
            if (existingRecord !== null) {
              await assertFinalizedOutbox(
                transaction,
                command.executionId,
                existingRecord.artifactId,
                existingRecord.artifactHash,
              );
              const executionRecord =
                await transaction.reviewExecutionV2.findUnique({
                  where: { executionId: command.executionId },
                });
              if (executionRecord === null) {
                throw new Error("review_execution_artifact_scope_corrupted");
              }
              const artifact = artifactFromRecord(
                existingRecord,
                executionRecord,
              );
              const replay = decideExecutionFinalizationReplay({
                executionId: command.executionId,
                existingArtifact: artifact,
                existingArtifactHash: existingRecord.artifactHash,
                artifactHash: command.artifactHash,
              });
              if (
                replay.status ===
                ExecutionFinalizationReplayDecisionStatus.Restored
              ) {
                return {
                  status: ReviewExecutionFinalizeStatus.Restored,
                  artifact: replay.artifact,
                  snapshot: requiredSnapshot(
                    await loadSnapshot(transaction, command.executionId),
                  ),
                };
              }
              return { status: ReviewExecutionFinalizeStatus.Conflict };
            }
            const snapshot = await loadSnapshot(
              transaction,
              command.executionId,
            );
            if (snapshot === null) {
              return { status: ReviewExecutionFinalizeStatus.Missing };
            }
            if (
              snapshot.stream.version !== command.expectedStreamVersion ||
              snapshot.execution.version !== command.expectedExecutionVersion
            ) {
              return { status: ReviewExecutionFinalizeStatus.Conflict };
            }
            const now = await databaseNow(transaction);
            const decision = decideExecutionFinalization({
              stream: snapshot.stream,
              execution: snapshot.execution,
              activeLeases: snapshot.activeLeases,
              ...command,
              now,
              // This absolute authority bound must not grow while acquiring locks.
              publicationNotAfter: command.publicationNotAfter,
              retainUntil: databaseRelativeDate(
                now,
                command.now,
                command.retainUntil,
                "artifact_retention_deadline",
              ),
            });
            if (
              decision.status ===
              ExecutionFinalizationDecisionStatus.PublicationWindowExpired
            ) {
              return {
                status: ReviewExecutionFinalizeStatus.PublicationWindowExpired,
              };
            }
            if (
              decision.status ===
              ExecutionFinalizationDecisionStatus.NotRunnable
            ) {
              return { status: ReviewExecutionFinalizeStatus.NotRunnable };
            }
            if (
              decision.status ===
              ExecutionFinalizationDecisionStatus.RequiredCoverageIncomplete
            ) {
              return {
                status:
                  ReviewExecutionFinalizeStatus.RequiredCoverageIncomplete,
              };
            }
            await persistLeaseStates(transaction, decision.revokedLeases);
            await persistExecutionUpdate(
              transaction,
              snapshot.execution,
              decision.execution,
            );
            await this.captureProgress(transaction, decision.execution);
            await persistStreamUpdate(
              transaction,
              snapshot.stream,
              decision.stream,
            );
            await transaction.finalizedReviewProjectionArtifactV2.create({
              data: artifactCreateData(decision.artifact, command.artifactHash),
            });
            await transaction.outboxEvent.create({
              data: finalizedOutboxData(
                decision.artifact,
                command.artifactHash,
              ),
            });
            return {
              status: ReviewExecutionFinalizeStatus.Finalized,
              artifact: decision.artifact,
              snapshot: requiredSnapshot(
                await loadSnapshot(transaction, command.executionId),
              ),
            };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        const retryableConflict = isRetryableTransactionConflictError(error);
        if (retryableConflict && attempt < transactionRetryLimit) {
          await pauseBeforeTransactionRetry(command.scope, attempt);
          continue;
        }
        if (isUniqueConstraintError(error)) {
          return this.resolveFinalizationRace(command);
        }
        if (
          retryableConflict ||
          isSerializationError(error) ||
          isUnknownFinalizationOutcome(error)
        ) {
          return { status: ReviewExecutionFinalizeStatus.Conflict };
        }
        throw error;
      }
    }
    throw new Error("review_execution_finalization_retry_exhausted");
  }

  async supersedeExecution(command: SupersedeReviewExecutionCommand) {
    return this.transitionExecutionLifecycle(command, (snapshot, now) =>
      decideExecutionSupersession({
        stream: snapshot.stream,
        execution: snapshot.execution,
        activeLeases: snapshot.activeLeases,
        observedCurrentRevision: command.observedCurrentRevision,
        now,
      }),
    );
  }

  async failAbandonedPreparedExecution(
    command: FailAbandonedPreparedExecutionCommand,
  ) {
    return this.transitionExecutionLifecycle(command, (snapshot, now) =>
      decideAbandonedPreparationFailure({
        stream: snapshot.stream,
        execution: snapshot.execution,
        now,
      }),
    );
  }

  async terminalizeWorkSlot(command: TerminalizeReviewWorkSlotCommand) {
    try {
      return await this.prisma.$transaction(
        async (transaction) => {
          await lockScope(transaction, command.scope);
          await lockStream(transaction, command.scope);
          await lockExecution(transaction, command.executionId);
          await lockWorkSlot(
            transaction,
            command.executionId,
            command.workSlotId,
          );
          const snapshot = await loadSnapshot(transaction, command.executionId);
          if (snapshot === null) {
            return { status: ReviewExecutionLifecycleTransitionStatus.Missing };
          }
          const decision = decideWorkSlotTerminalization({
            stream: snapshot.stream,
            execution: snapshot.execution,
            ...command,
            now: await databaseNow(transaction),
          });
          if (
            decision.status === WorkSlotTerminalizationDecisionStatus.Restored
          ) {
            return {
              status: ReviewExecutionLifecycleTransitionStatus.Restored,
              snapshot,
            };
          }
          if (
            decision.status ===
            WorkSlotTerminalizationDecisionStatus.NotEligible
          ) {
            return {
              status: ReviewExecutionLifecycleTransitionStatus.NotEligible,
            };
          }
          if (
            decision.status === WorkSlotTerminalizationDecisionStatus.Conflict
          ) {
            return {
              status:
                ReviewExecutionLifecycleTransitionStatus.ConcurrencyConflict,
            };
          }
          await persistExecutionUpdate(
            transaction,
            snapshot.execution,
            decision.execution,
          );
          await this.captureProgress(transaction, decision.execution);
          return {
            status: ReviewExecutionLifecycleTransitionStatus.Applied,
            snapshot: requiredSnapshot(
              await loadSnapshot(transaction, command.executionId),
            ),
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (isSerializationError(error)) {
        return {
          status: ReviewExecutionLifecycleTransitionStatus.ConcurrencyConflict,
        };
      }
      throw error;
    }
  }

  async failExpiredRunningExecution(
    command: FailExpiredRunningExecutionCommand,
  ) {
    return this.transitionExecutionLifecycle(command, (snapshot, now) =>
      decideExpiredRunningExecutionFailure({
        stream: snapshot.stream,
        execution: snapshot.execution,
        activeLeases: snapshot.activeLeases,
        now,
      }),
    );
  }

  async failObservedTerminalRunningExecution(
    command: FailExpiredRunningExecutionCommand & {
      readonly sourceRunId: string;
      readonly sourceRunAttempt: string;
      readonly authorizationId: string;
    },
  ) {
    return this.transitionExecutionLifecycle(
      command,
      (snapshot, now) =>
        decideExpiredRunningExecutionFailure({
          stream: snapshot.stream,
          execution: snapshot.execution,
          activeLeases: snapshot.activeLeases,
          now,
          sourceTerminal: true,
        }),
      command,
    );
  }

  async pruneRetainedHistory(input: { readonly limit: number }) {
    assertLimit(input.limit);
    return this.prisma.$transaction(
      async (transaction) => {
        const compactedLeases = await compactRetainedLeases(
          transaction,
          input.limit,
        );
        const candidateIds = await terminalPruneCandidates(
          transaction,
          input.limit,
        );
        if (candidateIds.length === 0) {
          return {
            compactedLeases,
            deletedObservationRefs: 0,
            deletedArtifacts: 0,
            deletedWorkSlots: 0,
            deletedExecutions: 0,
          };
        }
        const removableExecutionIds = await executionIdsWithoutDependents(
          transaction,
          candidateIds,
        );
        await transaction.reviewExecutionProgressV1.deleteMany({
          where: { executionId: { in: removableExecutionIds } },
        });
        const deletedObservationRefs = (
          await transaction.reviewExecutionObservationRefV2.deleteMany({
            where: { executionId: { in: removableExecutionIds } },
          })
        ).count;
        const deletedArtifacts = (
          await transaction.finalizedReviewProjectionArtifactV2.deleteMany({
            where: { executionId: { in: removableExecutionIds } },
          })
        ).count;
        const deletedWorkSlots = (
          await transaction.reviewExecutionWorkSlotV2.deleteMany({
            where: { executionId: { in: removableExecutionIds } },
          })
        ).count;
        const deletedExecutions = (
          await transaction.reviewExecutionV2.deleteMany({
            where: { executionId: { in: removableExecutionIds } },
          })
        ).count;
        return {
          compactedLeases,
          deletedObservationRefs,
          deletedArtifacts,
          deletedWorkSlots,
          deletedExecutions,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  private async transitionLease(
    command:
      | RenewReviewInvocationLeaseCommand
      | ReleaseReviewInvocationLeaseCommand,
    decide: (input: {
      readonly lease: ReviewInvocationLease;
      readonly execution: ReviewExecution | null;
      readonly ownerIdHash: string;
      readonly leaseCapabilityId: string;
      readonly fencingToken: bigint;
      readonly now: Date;
    }) => ReturnType<typeof decideLeaseRelease>,
  ): Promise<ReviewInvocationLeaseTransitionResult> {
    try {
      return await this.prisma.$transaction(
        async (transaction) => {
          const observedLease = await loadLease(transaction, command.leaseId);
          if (observedLease === null) {
            return { status: ReviewInvocationLeaseTransitionStatus.Missing };
          }
          await lockScope(transaction, observedLease);
          await lockStream(transaction, observedLease);
          await lockExecution(transaction, observedLease.executionId);
          await lockWorkSlot(
            transaction,
            observedLease.executionId,
            observedLease.workSlotId,
          );
          await lockLease(transaction, command.leaseId);
          const lease = await loadLease(transaction, command.leaseId);
          if (lease === null) {
            return { status: ReviewInvocationLeaseTransitionStatus.Missing };
          }
          const executionRecord =
            await transaction.reviewExecutionV2.findUnique({
              where: { executionId: lease.executionId },
            });
          const execution =
            executionRecord === null
              ? null
              : await loadExecution(transaction, executionRecord);
          const decision = decide({
            lease,
            execution,
            ownerIdHash: command.ownerIdHash,
            leaseCapabilityId: command.leaseCapabilityId,
            fencingToken: command.fencingToken,
            now: await databaseNow(transaction),
          });
          if (decision.status === LeaseTransitionDecisionStatus.StaleTerm) {
            return { status: ReviewInvocationLeaseTransitionStatus.StaleTerm };
          }
          if (
            decision.status === LeaseTransitionDecisionStatus.InvalidDeadline
          ) {
            return {
              status: ReviewInvocationLeaseTransitionStatus.InvalidDeadline,
            };
          }
          if (
            decision.status ===
            LeaseTransitionDecisionStatus.IdempotencyConflict
          ) {
            return {
              status: ReviewInvocationLeaseTransitionStatus.IdempotencyConflict,
            };
          }
          await persistLeaseTransition(
            transaction,
            lease,
            decision.lease,
            execution,
            decision.execution,
            (tx, execution) => this.captureProgress(tx, execution),
          );
          if (decision.status === LeaseTransitionDecisionStatus.Expired) {
            return { status: ReviewInvocationLeaseTransitionStatus.Expired };
          }
          return {
            status:
              decision.status === LeaseTransitionDecisionStatus.Restored
                ? ReviewInvocationLeaseTransitionStatus.Restored
                : ReviewInvocationLeaseTransitionStatus.Applied,
            lease: decision.lease,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (isSerializationError(error)) {
        return { status: ReviewInvocationLeaseTransitionStatus.StaleTerm };
      }
      throw error;
    }
  }

  private async attach(
    command:
      | AttachReviewObservationCommand
      | AttachReusableReviewObservationCommand
      | AdoptAcceptedReviewObservationCommand,
    decide: (
      transaction: Transaction,
      target: AttachmentTarget,
      now: Date,
    ) => Promise<ObservationAttachmentDecision>,
    internal?: import("../../application/ports/review-execution-ports").ReviewExecutionAttachmentInternalContext,
  ): Promise<ReviewObservationAttachmentResult> {
    // This transaction only mutates local execution state. A complete retry
    // reloads all fences and cannot repeat a provider or SCM side effect.
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(
          async (transaction) => {
            const locked = internal
              ? await internal.guard.lock(transaction)
              : null;
            try {
              await lockScope(transaction, command.scope);
              await lockStream(transaction, command.scope);
              await lockExecution(transaction, command.executionId);
              await lockWorkSlot(
                transaction,
                command.executionId,
                command.workSlotId,
              );
              const target = await loadAttachmentTarget(transaction, command);
              if (target === null) {
                return { status: ReviewObservationAttachmentStatus.Missing };
              }
              const decision = await decide(
                transaction,
                target,
                await databaseNow(transaction),
              );
              if (locked) await locked.validate(transaction);
              const result = await persistObservationDecision(
                transaction,
                target,
                decision,
              );
              if (locked) await locked.validate(transaction);
              if (
                result.status === ReviewObservationAttachmentStatus.Attached &&
                result.snapshot
              ) {
                await this.captureProgress(
                  transaction,
                  result.snapshot.execution,
                );
              }
              return result;
            } finally {
              locked?.close();
            }
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          if (internal) {
            if (attempt < 3) continue;
            return { status: ReviewObservationAttachmentStatus.Conflict };
          }
          const restored = await this.findExecution(command.executionId);
          const ref = restored?.observationRefs.find(
            (entry) => entry.workSlotId === command.workSlotId,
          );
          return ref?.observationRefId === command.observationRefId
            ? {
                status: ReviewObservationAttachmentStatus.Restored,
                snapshot: restored ?? undefined,
              }
            : { status: ReviewObservationAttachmentStatus.Conflict };
        }
        if (isRetryableSerializationError(error) && attempt < 3) continue;
        throw error;
      }
    }
    throw new Error("review_execution_attachment_retry_exhausted");
  }

  private async transitionExecutionLifecycle(
    command:
      | SupersedeReviewExecutionCommand
      | FailAbandonedPreparedExecutionCommand
      | FailExpiredRunningExecutionCommand,
    decide: (
      snapshot: ReviewExecutionSnapshot,
      now: Date,
    ) => ReturnType<typeof decideAbandonedPreparationFailure>,
    terminalProof?: {
      readonly sourceRunId: string;
      readonly sourceRunAttempt: string;
      readonly authorizationId: string;
    },
  ) {
    try {
      return await this.prisma.$transaction(
        async (transaction) => {
          await lockScope(transaction, command.scope);
          await lockStream(transaction, command.scope);
          await lockExecution(transaction, command.executionId);
          const snapshot = await loadSnapshot(transaction, command.executionId);
          if (snapshot === null) {
            return {
              status: ReviewExecutionLifecycleTransitionStatus.Missing,
            };
          }
          if (terminalProof) {
            const e = snapshot.execution;
            if (
              e.authorizationId !== terminalProof.authorizationId ||
              e.sourceRunId !== terminalProof.sourceRunId ||
              e.sourceRunAttempt !== terminalProof.sourceRunAttempt
            )
              return {
                status: ReviewExecutionLifecycleTransitionStatus.NotEligible,
              };
            const authority = await transaction.$queryRaw<{ state: string }[]>`
              SELECT a.state::text AS state FROM "ReviewRunAuthorization" a
              JOIN "ReviewRequestedIntent" i ON i."authorizationId"=a."authorizationId"
              WHERE a."authorizationId"=${terminalProof.authorizationId} AND a.state IN ('revoked','expired')
                AND a."workspaceId"=${e.workspaceId} AND a."repositoryConnectionId"=${e.repositoryConnectionId}
                AND a."scmRepositoryIdentityId"=${e.scmRepositoryIdentityId} AND a."pullRequestNumber"=${e.pullRequestNumber}
                AND a."sourceRunId"=${terminalProof.sourceRunId} AND a."sourceRunAttempt"=${terminalProof.sourceRunAttempt}
                AND i."workspaceId"=${e.workspaceId} AND i."repositoryConnectionId"=${e.repositoryConnectionId}
                AND i."scmRepositoryIdentityId"=${e.scmRepositoryIdentityId} AND i."pullRequestNumber"=${e.pullRequestNumber}
                AND i."executionId"=${command.executionId} AND i."sourceRunId"=${terminalProof.sourceRunId}
                AND i."sourceRunAttempt"=${terminalProof.sourceRunAttempt} FOR SHARE OF a,i`;
            if (authority.length !== 1)
              return {
                status: ReviewExecutionLifecycleTransitionStatus.NotEligible,
              };
          }
          const decision = decide(snapshot, await databaseNow(transaction));
          if (decision.status === ExecutionLifecycleDecisionStatus.Restored) {
            return {
              status: ReviewExecutionLifecycleTransitionStatus.Restored,
              snapshot,
            };
          }
          if (snapshot.stream.version !== command.expectedStreamVersion) {
            return {
              status:
                ReviewExecutionLifecycleTransitionStatus.ConcurrencyConflict,
            };
          }
          if (
            decision.status === ExecutionLifecycleDecisionStatus.NotEligible
          ) {
            return {
              status: ReviewExecutionLifecycleTransitionStatus.NotEligible,
            };
          }
          await persistLeaseStates(transaction, decision.revokedLeases);
          await persistExecutionUpdate(
            transaction,
            snapshot.execution,
            decision.execution,
          );
          await this.captureProgress(transaction, decision.execution);
          await persistStreamUpdate(
            transaction,
            snapshot.stream,
            decision.stream,
          );
          return {
            status: ReviewExecutionLifecycleTransitionStatus.Applied,
            snapshot: requiredSnapshot(
              await loadSnapshot(transaction, command.executionId),
            ),
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (isSerializationError(error)) {
        return {
          status: ReviewExecutionLifecycleTransitionStatus.ConcurrencyConflict,
        };
      }
      throw error;
    }
  }

  private async resolvePrepareRace(command: PrepareReviewExecutionCommand) {
    const existing = await this.findByStartIdentity({
      scope: command.scope,
      authorizationId: command.authorizationId,
      startIdentityHash: command.startIdentityHash,
    });
    if (existing === null) {
      return { status: ReviewExecutionPrepareStatus.ConcurrencyConflict };
    }
    return existing.execution.canonicalStartHash === command.canonicalStartHash
      ? {
          status: ReviewExecutionPrepareStatus.Restored,
          snapshot: existing,
        }
      : { status: ReviewExecutionPrepareStatus.IdempotencyConflict };
  }

  private async resolveAdmissionSerializationExhaustion(
    command: ConfirmReviewExecutionAdmissionCommand,
  ) {
    const snapshot = await this.findExecution(command.executionId);
    if (snapshot === null || !sameScope(snapshot.execution, command.scope)) {
      return { status: ReviewExecutionAdmissionStatus.ConcurrencyConflict };
    }
    const identityMatches =
      snapshot.execution.authorizationId === command.authorizationId &&
      snapshot.execution.mutationEpoch === command.mutationEpoch &&
      reviewRevisionsEqual(
        snapshot.execution.revision,
        command.requestedRevision,
      );
    if (
      identityMatches &&
      snapshot.execution.state === ReviewExecutionState.Running &&
      snapshot.stream.activeExecutionId === command.executionId
    ) {
      return {
        status: ReviewExecutionAdmissionStatus.Restored,
        snapshot,
      };
    }
    if (
      identityMatches &&
      command.verdict === ReviewExecutionAdmissionVerdict.Stale &&
      snapshot.execution.state === ReviewExecutionState.Superseded
    ) {
      return {
        status: ReviewExecutionAdmissionStatus.Superseded,
        snapshot,
      };
    }
    if (
      identityMatches &&
      command.verdict === ReviewExecutionAdmissionVerdict.Unavailable &&
      snapshot.execution.state === ReviewExecutionState.Planned &&
      snapshot.stream.preparedExecutionId === command.executionId &&
      snapshot.stream.version === command.expectedStreamVersion
    ) {
      return {
        status: ReviewExecutionAdmissionStatus.Deferred,
        snapshot,
      };
    }
    return { status: ReviewExecutionAdmissionStatus.ConcurrencyConflict };
  }

  // Mirrors the 000079 bridge trigger's account-wide lane scope: report a
  // live incumbent busy, expire incumbents already past expiresAt.
  private async reclaimStaleProviderVoteLaneIncumbent(
    command: AcquireReviewInvocationLeaseCommand,
  ): Promise<boolean> {
    try {
      return await this.prisma.$transaction(
        async (transaction) => {
          const now = await databaseNow(transaction);
          const incumbentRecords =
            await transaction.reviewInvocationLeaseV2.findMany({
              where: {
                providerVoteIdentityHash: command.providerVoteIdentityHash,
                purpose: leasePurposeToPrisma(
                  ReviewInvocationLeasePurpose.ProviderExecution,
                ),
                state: PrismaLeaseState.active,
              },
              orderBy: { leaseId: "asc" },
            });
          if (
            incumbentRecords.some(
              (record) => leaseToDomain(record).expiresAt > now,
            )
          ) {
            return false;
          }
          for (const incumbentRecord of incumbentRecords) {
            const incumbent = leaseToDomain(incumbentRecord);
            const incumbentExecutionRecord =
              await transaction.reviewExecutionV2.findUnique({
                where: { executionId: incumbent.executionId },
              });
            const incumbentExecution = incumbentExecutionRecord
              ? await loadExecution(transaction, incumbentExecutionRecord)
              : null;
            const expiry = decideLeaseExpiry({
              lease: incumbent,
              execution: incumbentExecution,
              now,
            });
            await persistLeaseTransition(
              transaction,
              incumbent,
              expiry.lease,
              incumbentExecution,
              expiry.execution,
              (tx, execution) => this.captureProgress(tx, execution),
            );
          }
          return true;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (isRetryableSerializationError(error)) {
        // A concurrent renew or reclaim won the race; the caller retries and
        // re-observes the lane.
        return true;
      }
      throw error;
    }
  }

  private async resolveLeaseAcquireRace(
    command: AcquireReviewInvocationLeaseCommand,
  ): Promise<ReviewInvocationLeaseAcquireResult> {
    const execution = await this.findExecution(command.executionId);
    if (execution === null) {
      return { status: ReviewInvocationLeaseAcquireStatus.Missing };
    }
    const record = await this.prisma.reviewInvocationLeaseV2.findFirst({
      where: {
        ...scopeWhere(command.scope),
        executionGeneration: execution.execution.generation,
        providerInvocationKey: command.providerInvocationKey,
        acquireRequestIdHash: command.acquireRequestIdHash,
      },
    });
    if (record === null) {
      if (command.purpose === ReviewInvocationLeasePurpose.ProviderExecution) {
        // During the rolling migration, the retired vote-hash-only partial
        // index can still reject an otherwise unrelated scope with P2002.
        // Report contention; never reinterpret that incumbent as joinable.
        const incumbent = await this.prisma.reviewInvocationLeaseV2.findFirst({
          where: {
            providerVoteIdentityHash: command.providerVoteIdentityHash,
            purpose: leasePurposeToPrisma(
              ReviewInvocationLeasePurpose.ProviderExecution,
            ),
            state: PrismaLeaseState.active,
          },
          select: { leaseId: true },
        });
        if (incumbent !== null) {
          // Expire a stale incumbent so the lane unblocks on the next attempt;
          // never reinterpret that incumbent as joinable.
          await this.reclaimStaleProviderVoteLaneIncumbent(command);
          return { status: ReviewInvocationLeaseAcquireStatus.Busy };
        }
      }
      throw new Error("review_execution_lease_unique_invariant_violated");
    }
    const lease = leaseToDomain(record);
    const replay = decideLeaseAcquireReplay({
      existingByAcquireIdentity: lease,
      scope: command.scope,
      executionId: command.executionId,
      acquireRequestIdHash: command.acquireRequestIdHash,
      acquireRequestHash: command.acquireRequestHash,
      ownerIdHash: command.ownerIdHash,
      providerInvocationKey: command.providerInvocationKey,
      preparedManifestCanonicalJson: command.preparedManifestCanonicalJson,
      preparedManifestKey: command.preparedManifestKey,
      providerVoteIdentityHash: command.providerVoteIdentityHash,
      workSlotId: command.workSlotId,
      purpose: command.purpose,
    });
    return replay.status === LeaseAcquireReplayDecisionStatus.Restored
      ? {
          status: ReviewInvocationLeaseAcquireStatus.Restored,
          lease,
        }
      : {
          status: ReviewInvocationLeaseAcquireStatus.IdempotencyConflict,
        };
  }

  private async resolveLeaseAcquireSerializationExhaustion(
    command: AcquireReviewInvocationLeaseCommand,
  ): Promise<ReviewInvocationLeaseAcquireResult> {
    const execution = await this.findExecution(command.executionId);
    if (execution === null) {
      return { status: ReviewInvocationLeaseAcquireStatus.Missing };
    }
    const record = await this.prisma.reviewInvocationLeaseV2.findFirst({
      where: {
        ...scopeWhere(command.scope),
        executionGeneration: execution.execution.generation,
        providerInvocationKey: command.providerInvocationKey,
        acquireRequestIdHash: command.acquireRequestIdHash,
      },
    });
    if (record === null) {
      // The API deliberately has no generic transaction-conflict result. Once
      // bounded retries are exhausted, fail closed as contention; never claim
      // that provider work was acquired when commit is unknown.
      return { status: ReviewInvocationLeaseAcquireStatus.Busy };
    }
    const lease = leaseToDomain(record);
    const replay = decideLeaseAcquireReplay({
      existingByAcquireIdentity: lease,
      scope: command.scope,
      executionId: command.executionId,
      acquireRequestIdHash: command.acquireRequestIdHash,
      acquireRequestHash: command.acquireRequestHash,
      ownerIdHash: command.ownerIdHash,
      providerInvocationKey: command.providerInvocationKey,
      preparedManifestCanonicalJson: command.preparedManifestCanonicalJson,
      preparedManifestKey: command.preparedManifestKey,
      providerVoteIdentityHash: command.providerVoteIdentityHash,
      workSlotId: command.workSlotId,
      purpose: command.purpose,
    });
    return replay.status === LeaseAcquireReplayDecisionStatus.Restored
      ? { status: ReviewInvocationLeaseAcquireStatus.Restored, lease }
      : { status: ReviewInvocationLeaseAcquireStatus.IdempotencyConflict };
  }

  private async resolveFinalizationRace(
    command: FinalizeReviewExecutionCommand,
  ) {
    const snapshot = await this.findExecution(command.executionId);
    if (snapshot?.artifact === null || snapshot === null) {
      return { status: ReviewExecutionFinalizeStatus.Conflict };
    }
    const record =
      await this.prisma.finalizedReviewProjectionArtifactV2.findUnique({
        where: { executionId: command.executionId },
      });
    return record?.artifactHash === command.artifactHash
      ? {
          status: ReviewExecutionFinalizeStatus.Restored,
          artifact: snapshot.artifact,
          snapshot,
        }
      : { status: ReviewExecutionFinalizeStatus.Conflict };
  }
}

async function persistObservationDecision(
  transaction: Transaction,
  target: AttachmentTarget,
  decision: ObservationAttachmentDecision,
): Promise<ReviewObservationAttachmentResult> {
  switch (decision.status) {
    case ObservationAttachmentDecisionStatus.Restored:
      return {
        status: ReviewObservationAttachmentStatus.Restored,
        snapshot: requiredSnapshot(
          await loadSnapshot(transaction, target.execution.executionId),
        ),
      };
    case ObservationAttachmentDecisionStatus.Conflict:
      return { status: ReviewObservationAttachmentStatus.Conflict };
    case ObservationAttachmentDecisionStatus.NotRunnable:
      return { status: ReviewObservationAttachmentStatus.NotRunnable };
    case ObservationAttachmentDecisionStatus.StaleLease:
      return { status: ReviewObservationAttachmentStatus.StaleLease };
    case ObservationAttachmentDecisionStatus.Ineligible:
      return { status: ReviewObservationAttachmentStatus.Ineligible };
    case ObservationAttachmentDecisionStatus.ReportWindowExpired:
      return { status: ReviewObservationAttachmentStatus.ReportWindowExpired };
    case ObservationAttachmentDecisionStatus.Attached:
      await transaction.reviewExecutionObservationRefV2.create({
        data: observationRefCreateData(decision.observationRef),
      });
      await persistExecutionUpdate(
        transaction,
        target.execution,
        decision.execution,
      );
      for (const lease of decision.leases) {
        const existing = await transaction.reviewInvocationLeaseV2.findUnique({
          where: { leaseId: lease.leaseId },
        });
        if (existing === null) {
          await assertLeaseIdentityNotTombstoned(transaction, lease);
          await transaction.reviewInvocationLeaseV2.create({
            data: leaseCreateData(lease),
          });
        } else {
          await persistSingleLeaseState(transaction, lease);
        }
      }
      return {
        status: ReviewObservationAttachmentStatus.Attached,
        snapshot: requiredSnapshot(
          await loadSnapshot(transaction, target.execution.executionId),
        ),
      };
  }
}

async function persistStreamUpdate(
  transaction: Transaction,
  current: ReviewExecutionStream,
  next: ReviewExecutionStream,
): Promise<void> {
  const result = await transaction.reviewExecutionStreamV2.updateMany({
    where: { ...scopeWhere(current), version: current.version },
    data: {
      version: next.version,
      activeExecutionId: next.activeExecutionId,
      preparedExecutionId: next.preparedExecutionId,
      lastAllocatedGeneration: next.lastAllocatedGeneration,
      currentBaseSha: next.currentRevision?.baseSha ?? null,
      currentMergeBaseSha: next.currentRevision?.mergeBaseSha ?? null,
      currentHeadSha: next.currentRevision?.headSha ?? null,
      currentReviewRevisionHash:
        next.currentRevision?.reviewRevisionHash ?? null,
      updatedAt: next.updatedAt,
    },
  });
  if (result.count !== 1) throw new ConcurrentExecutionMutationError();
}

async function persistExecutionUpdate(
  transaction: Transaction,
  current: ReviewExecution,
  next: ReviewExecution,
): Promise<void> {
  const result = await transaction.reviewExecutionV2.updateMany({
    where: { executionId: current.executionId, version: current.version },
    data: executionUpdateData(next),
  });
  if (result.count !== 1) throw new ConcurrentExecutionMutationError();
  for (const slot of next.workSlots) {
    const updated = await transaction.reviewExecutionWorkSlotV2.updateMany({
      where: { executionId: next.executionId, workSlotId: slot.workSlotId },
      data: workSlotUpdateData(slot),
    });
    if (updated.count !== 1) {
      throw new Error("review_execution_work_slot_missing");
    }
  }
}

async function createExecution(
  transaction: Transaction,
  execution: ReviewExecution,
): Promise<void> {
  await transaction.reviewExecutionV2.create({
    data: executionCreateData(execution),
  });
  await transaction.reviewExecutionWorkSlotV2.createMany({
    data: execution.workSlots.map((slot, planOrdinal) => ({
      executionId: execution.executionId,
      planOrdinal,
      workSlotId: slot.workSlotId,
      taskKind: taskKindToPrisma(slot.taskKind),
      providerKind: providerKindToPrisma(slot.providerKind),
      providerVoteIdentityHash: slot.providerVoteIdentityHash,
      shardKey: slot.shardKey,
      required: slot.required,
      attemptBudget: slot.attemptBudget,
      retryPolicyVersion: slot.retryPolicyVersion,
      ...workSlotUpdateData(slot),
    })),
  });
}

async function persistLeaseTransition(
  transaction: Transaction,
  currentLease: ReviewInvocationLease,
  nextLease: ReviewInvocationLease,
  currentExecution: ReviewExecution | null,
  nextExecution: ReviewExecution | null,
  progressCapture: ReviewExecutionProgressCapturePort | undefined,
): Promise<void> {
  const updated = await transaction.reviewInvocationLeaseV2.updateMany({
    where: {
      leaseId: currentLease.leaseId,
      ownerIdHash: currentLease.ownerIdHash,
      leaseCapabilityId: currentLease.leaseCapabilityId,
      fencingToken: currentLease.fencingToken,
    },
    data: {
      state: leaseStateToPrisma(nextLease.state),
      renewedAt: nextLease.renewedAt,
      expiresAt: nextLease.expiresAt,
      resultReportUntil: nextLease.resultReportUntil,
      lastRenewRequestIdHash: nextLease.lastRenewRequestIdHash,
      lastRenewRequestHash: nextLease.lastRenewRequestHash,
    },
  });
  if (updated.count !== 1) throw new ConcurrentExecutionMutationError();
  if (
    currentExecution !== null &&
    nextExecution !== null &&
    nextExecution.version !== currentExecution.version
  ) {
    await persistExecutionUpdate(transaction, currentExecution, nextExecution);
    await progressCapture?.(transaction, nextExecution);
  }
}

async function persistLeaseStates(
  transaction: Transaction,
  leases: readonly ReviewInvocationLease[],
): Promise<void> {
  for (const lease of leases) await persistSingleLeaseState(transaction, lease);
}

async function persistSingleLeaseState(
  transaction: Transaction,
  lease: ReviewInvocationLease,
): Promise<void> {
  const updated = await transaction.reviewInvocationLeaseV2.updateMany({
    where: { leaseId: lease.leaseId, fencingToken: lease.fencingToken },
    data: {
      state: leaseStateToPrisma(lease.state),
      renewedAt: lease.renewedAt,
      expiresAt: lease.expiresAt,
      resultReportUntil: lease.resultReportUntil,
    },
  });
  if (updated.count !== 1) throw new ConcurrentExecutionMutationError();
}

async function assertLeaseIdentityNotTombstoned(
  transaction: Transaction,
  lease: ReviewInvocationLease,
): Promise<void> {
  const tombstone =
    await transaction.reviewInvocationLeaseTombstoneV2.findFirst({
      where: {
        OR: [
          { leaseId: lease.leaseId },
          { leaseCapabilityId: lease.leaseCapabilityId },
          { fencingToken: lease.fencingToken },
        ],
      },
      select: { leaseId: true },
    });
  if (tombstone !== null) {
    throw new Error("review_execution_lease_identity_reused");
  }
}

async function ensureStream(
  transaction: Transaction,
  scope: ReviewExecutionScope,
  now: Date,
): Promise<void> {
  const empty = createEmptyReviewExecutionStream(scope, now);
  await transaction.$executeRaw(
    Prisma.sql`
      INSERT INTO "ReviewExecutionStreamV2" (
        "workspaceId", "repositoryConnectionId", "scmRepositoryIdentityId",
        "pullRequestNumber", version, "lastAllocatedGeneration", "updatedAt"
      ) VALUES (
        ${empty.workspaceId}, ${empty.repositoryConnectionId},
        ${empty.scmRepositoryIdentityId}, ${empty.pullRequestNumber},
        ${empty.version}, ${empty.lastAllocatedGeneration}, ${empty.updatedAt}
      )
      ON CONFLICT DO NOTHING
    `,
  );
}

async function requiredStreamRecord(
  transaction: Transaction,
  scope: ReviewExecutionScope,
) {
  const record = await transaction.reviewExecutionStreamV2.findFirst({
    where: scopeWhere(scope),
  });
  if (record === null) throw new Error("review_execution_stream_missing");
  return record;
}

async function assertFinalizedOutbox(
  transaction: Transaction,
  executionId: string,
  artifactId: string,
  artifactHash: string,
): Promise<void> {
  const event = await transaction.outboxEvent.findUnique({
    where: { idempotencyKey: finalizedOutboxIdentity(executionId) },
  });
  if (
    event === null ||
    event.type !== "review.execution.finalized" ||
    event.version !== 2 ||
    event.aggregateId !== executionId ||
    !sameFinalizedOutboxPayload(
      event.payload,
      executionId,
      artifactId,
      artifactHash,
    )
  ) {
    throw new Error("review_execution_finalized_outbox_corrupted");
  }
}

function sameFinalizedOutboxPayload(
  value: Prisma.JsonValue,
  executionId: string,
  artifactId: string,
  artifactHash: string,
): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    value.executionId === executionId &&
    value.artifactId === artifactId &&
    value.artifactHash === artifactHash
  );
}

function observationFacts(
  command: {
    readonly observationRefId: string;
    readonly executionId: string;
    readonly workSlotId: string;
    readonly providerInvocationKey: string;
    readonly providerVoteIdentityHash: string;
    readonly payloadHash: string;
    readonly byteCount: number;
    readonly findingCount: number;
    readonly eligibilityPolicyVersion: string;
  },
  observationId: string,
  now: Date,
): ObservationFacts {
  return { ...command, observationId, now };
}

async function decideLeaseAcquireForSnapshot(
  transaction: Transaction,
  snapshot: ReviewExecutionSnapshot,
  command: AcquireReviewInvocationLeaseCommand,
  now: Date,
): Promise<ReturnType<typeof decideLeaseAcquire>> {
  const slot = snapshot.execution.workSlots.find(
    (candidate) => candidate.workSlotId === command.workSlotId,
  );
  const activeLease =
    slot?.activeLeaseId === null || slot === undefined
      ? null
      : await loadLease(transaction, slot.activeLeaseId);
  return decideLeaseAcquire({
    stream: snapshot.stream,
    execution: snapshot.execution,
    activeLease,
    fencingToken: await nextLeaseFencingToken(transaction),
    ...command,
    now,
    expiresAt: databaseRelativeDate(
      now,
      command.now,
      command.expiresAt,
      "lease_deadline",
    ),
    resultReportUntil: databaseRelativeDate(
      now,
      command.now,
      command.resultReportUntil,
      "result_report_deadline",
    ),
    retainUntil: databaseRelativeDate(
      now,
      command.now,
      command.retainUntil,
      "lease_retention_deadline",
    ),
  });
}

async function persistEarlyLeaseAcquireResult(
  transaction: Transaction,
  decision: ReturnType<typeof decideLeaseAcquire>,
  snapshot: ReviewExecutionSnapshot,
  executionId: string,
  options?: Readonly<{ stagedPairExecutionId: string }>,
): Promise<ReviewInvocationLeaseAcquireResult | null> {
  switch (decision.status) {
    case LeaseAcquireDecisionStatus.MissingSlot:
      return { status: ReviewInvocationLeaseAcquireStatus.Missing };
    case LeaseAcquireDecisionStatus.NotRunnable:
      return { status: ReviewInvocationLeaseAcquireStatus.NotRunnable };
    case LeaseAcquireDecisionStatus.Busy:
      return { status: ReviewInvocationLeaseAcquireStatus.Busy };
    case LeaseAcquireDecisionStatus.AttemptBudgetExhausted:
      if (decision.expiredLease !== null) {
        await persistSingleLeaseState(transaction, decision.expiredLease);
      }
      await persistExecutionUpdate(
        transaction,
        snapshot.execution,
        decision.execution,
      );
      return {
        status: ReviewInvocationLeaseAcquireStatus.AttemptBudgetExhausted,
        snapshot: requiredSnapshot(
          await loadSnapshot(transaction, executionId, options),
        ),
      };
    case LeaseAcquireDecisionStatus.Acquired:
      return null;
  }
}

function admissionVerdict(
  value: ReviewExecutionAdmissionVerdict,
): ExecutionAdmissionVerdict {
  switch (value) {
    case ReviewExecutionAdmissionVerdict.Current:
      return ExecutionAdmissionVerdict.Current;
    case ReviewExecutionAdmissionVerdict.Stale:
      return ExecutionAdmissionVerdict.Stale;
    case ReviewExecutionAdmissionVerdict.Unavailable:
      return ExecutionAdmissionVerdict.Unavailable;
  }
}

async function lockScope(
  transaction: Transaction,
  scope: ReviewExecutionScope,
): Promise<void> {
  const key = JSON.stringify([
    scope.workspaceId,
    scope.repositoryConnectionId,
    scope.scmRepositoryIdentityId,
    scope.pullRequestNumber,
  ]);
  await transaction.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`,
  );
}

/** Caller already holds authenticated scope and selection authority. */
export async function lockReviewExecutionScopeForStaged(
  transaction: Transaction,
  scope: ReviewExecutionScope,
): Promise<void> {
  await lockScope(transaction, scope);
}

async function lockScopes(
  transaction: Transaction,
  scopes: readonly ReviewExecutionScope[],
): Promise<void> {
  const unique = new Map<string, ReviewExecutionScope>();
  for (const scope of scopes) {
    unique.set(
      JSON.stringify([
        scope.workspaceId,
        scope.repositoryConnectionId,
        scope.scmRepositoryIdentityId,
        scope.pullRequestNumber,
      ]),
      scope,
    );
  }
  for (const key of [...unique.keys()].sort()) {
    await lockScope(transaction, unique.get(key)!);
  }
}

async function lockStream(
  transaction: Transaction,
  scope: ReviewExecutionScope,
): Promise<void> {
  await transaction.$queryRaw(
    Prisma.sql`
      SELECT 1 FROM "ReviewExecutionStreamV2"
      WHERE "workspaceId" = ${scope.workspaceId}
        AND "repositoryConnectionId" = ${scope.repositoryConnectionId}
        AND "scmRepositoryIdentityId" = ${scope.scmRepositoryIdentityId}
        AND "pullRequestNumber" = ${scope.pullRequestNumber}
      FOR UPDATE
    `,
  );
}

async function lockExecution(
  transaction: Transaction,
  executionId: string,
): Promise<void> {
  await transaction.$queryRaw(
    Prisma.sql`SELECT 1 FROM "ReviewExecutionV2" WHERE "executionId" = ${executionId} FOR UPDATE`,
  );
}

async function lockWorkSlot(
  transaction: Transaction,
  executionId: string,
  workSlotId: string,
): Promise<void> {
  await transaction.$queryRaw(
    Prisma.sql`SELECT 1 FROM "ReviewExecutionWorkSlotV2" WHERE "executionId" = ${executionId} AND "workSlotId" = ${workSlotId} FOR UPDATE`,
  );
}

async function lockLease(
  transaction: Transaction,
  leaseId: string,
): Promise<void> {
  await transaction.$queryRaw(
    Prisma.sql`SELECT 1 FROM "ReviewInvocationLeaseV2" WHERE "leaseId" = ${leaseId} FOR UPDATE`,
  );
}

async function databaseNow(transaction: Transaction): Promise<Date> {
  const [row] = await transaction.$queryRaw<Array<{ epochMs: bigint }>>(
    Prisma.sql`SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS "epochMs"`,
  );
  if (row === undefined)
    throw new Error("review_execution_database_time_missing");
  const epochMs = Number(row.epochMs);
  if (!Number.isSafeInteger(epochMs))
    throw new Error("review_execution_database_time_invalid");
  return new Date(epochMs);
}

async function nextLeaseFencingToken(
  transaction: Transaction,
): Promise<bigint> {
  const [row] = await transaction.$queryRaw<Array<{ value: bigint }>>(
    Prisma.sql`SELECT nextval('"ReviewInvocationLeaseV2_fencingToken_seq"') AS value`,
  );
  if (row === undefined) throw new Error("review_execution_fence_unavailable");
  return row.value;
}

async function compactRetainedLeases(
  transaction: Transaction,
  limit: number,
): Promise<number> {
  const candidates = await transaction.$queryRaw<LeaseRecord[]>(
    Prisma.sql`
      SELECT lease.*
      FROM "ReviewInvocationLeaseV2" AS lease
      WHERE lease.state <> 'active'
        AND lease."retainUntil" < (clock_timestamp() AT TIME ZONE 'UTC')
        AND NOT EXISTS (
          SELECT 1 FROM "ReviewExecutionWorkSlotV2" AS slot
          WHERE slot."activeLeaseId" = lease."leaseId"
        )
        AND NOT EXISTS (
          SELECT 1 FROM "ReviewEvidenceObservation" AS observation
          WHERE observation."sourceLeaseId" = lease."leaseId"
        )
      ORDER BY lease."retainUntil", lease."leaseId"
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    `,
  );
  const compactedAt = await databaseNow(transaction);
  let compacted = 0;
  for (const candidate of candidates) {
    await transaction.reviewInvocationLeaseTombstoneV2.create({
      data: {
        leaseId: candidate.leaseId,
        leaseCapabilityId: candidate.leaseCapabilityId,
        authorizationId: candidate.authorizationId,
        producerReleaseId: candidate.producerReleaseId,
        providerInvocationKeyHash: providerInvocationKeyTombstoneHash(
          candidate.providerInvocationKey,
        ),
        fencingToken: candidate.fencingToken,
        terminalState: candidate.state,
        expiresAt: candidate.expiresAt,
        resultReportUntil: candidate.resultReportUntil,
        compactedAt,
      },
    });
    const removed = await transaction.reviewInvocationLeaseV2.deleteMany({
      where: {
        leaseId: candidate.leaseId,
        fencingToken: candidate.fencingToken,
        state: candidate.state,
      },
    });
    if (removed.count !== 1) throw new ConcurrentExecutionMutationError();
    compacted += 1;
  }
  return compacted;
}

async function terminalPruneCandidates(
  transaction: Transaction,
  limit: number,
): Promise<string[]> {
  const rows = await transaction.$queryRaw<Array<{ executionId: string }>>(
    Prisma.sql`
      SELECT execution."executionId"
      FROM "ReviewExecutionV2" AS execution
      WHERE execution.state IN ('superseded', 'completed', 'partial', 'failed')
        AND execution."retainUntil" < (clock_timestamp() AT TIME ZONE 'UTC')
        AND NOT EXISTS (
          SELECT 1 FROM "ReviewExecutionStreamV2" AS stream
          WHERE stream."activeExecutionId" = execution."executionId"
             OR stream."preparedExecutionId" = execution."executionId"
        )
        AND NOT EXISTS (
          SELECT 1 FROM "ReviewInvocationLeaseV2" AS lease
          WHERE lease."executionId" = execution."executionId"
        )
      ORDER BY execution."retainUntil", execution."executionId"
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    `,
  );
  return rows.map((row) => row.executionId);
}

async function executionIdsWithoutDependents(
  transaction: Transaction,
  candidateIds: readonly string[],
): Promise<string[]> {
  if (candidateIds.length === 0) return [];
  const rows = await transaction.$queryRaw<Array<{ executionId: string }>>(
    Prisma.sql`
      SELECT execution."executionId"
      FROM "ReviewExecutionV2" AS execution
      WHERE execution."executionId" IN (${Prisma.join(candidateIds)})
        AND NOT EXISTS (SELECT 1 FROM "FinalizedReviewProjectionArtifactV2" artifact WHERE artifact."executionId" = execution."executionId" AND artifact."retainUntil" >= (clock_timestamp() AT TIME ZONE 'UTC'))
        AND NOT EXISTS (SELECT 1 FROM "ReviewRequestedIntent" intent WHERE intent."executionId" = execution."executionId")
        AND NOT EXISTS (SELECT 1 FROM "ReviewSnapshot" snapshot WHERE snapshot."sourceExecutionId" = execution."executionId")
        AND NOT EXISTS (SELECT 1 FROM "ReviewSnapshotCommitReceiptV2" receipt WHERE receipt."sourceExecutionId" = execution."executionId")
        AND NOT EXISTS (SELECT 1 FROM "ReviewPublicationAttemptV2" publication WHERE publication."executionId" = execution."executionId")
        AND NOT EXISTS (SELECT 1 FROM "ReviewCompletionProcess" process WHERE process."executionId" = execution."executionId")
        AND NOT EXISTS (SELECT 1 FROM "ReviewInvestigation" investigation WHERE investigation."executionId" = execution."executionId")
        AND EXISTS (SELECT 1 FROM "ReviewRunAuthorization" auth_row WHERE auth_row."authorizationId" = execution."authorizationId" AND auth_row."expiresAt" < (clock_timestamp() AT TIME ZONE 'UTC'))
      ORDER BY execution."executionId"
    `,
  );
  return rows.map((row) => row.executionId);
}

function providerInvocationKeyTombstoneHash(value: string): string {
  return createHash("sha256")
    .update("rr.review-invocation-lease-tombstone.v1\0", "utf8")
    .update(value, "utf8")
    .digest("hex");
}

function assertLimit(limit: number): void {
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 1_000) {
    throw new Error("review_execution_prune_limit_invalid");
  }
}

function isUniqueConstraintError(
  error: unknown,
): error is Prisma.PrismaClientKnownRequestError {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

function isLegacyProviderVoteLaneUniqueConstraintError(
  error: unknown,
): boolean {
  if (!isUniqueConstraintError(error)) return false;
  const legacyConstraint =
    "ReviewInvocationLeaseV2_one_active_provider_vote_lane";
  // The bridge RAISE uses this stable message; driver adapters surface it as
  // originalMessage without the constraint identity.
  const legacyBridgeMessage = "mixed-version provider vote lane is busy";
  let metadata = "";
  try {
    metadata = JSON.stringify(error.meta) ?? "";
  } catch {
    // Unserializable metadata cannot verify the retired constraint identity.
  }
  return (
    metadata.includes(legacyConstraint) ||
    metadata.includes(legacyBridgeMessage) ||
    error.message.includes(legacyConstraint) ||
    error.message.includes(legacyBridgeMessage)
  );
}

function isUnknownFinalizationOutcome(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2028"
  );
}

function isRetryableSerializationError(error: unknown): boolean {
  return (
    error instanceof ConcurrentExecutionMutationError ||
    isRetryableTransactionConflictError(error)
  );
}

function isSerializationError(error: unknown): boolean {
  return (
    error instanceof ConcurrentExecutionMutationError ||
    isTransactionConflictError(error)
  );
}

class ConcurrentExecutionMutationError extends Error {}

async function pauseBeforeTransactionRetry(
  scope: ReviewExecutionScope,
  failedAttempt: number,
): Promise<void> {
  const windowMs = transactionRetryBaseDelayMs * 2 ** (failedAttempt - 1);
  const scopeDigest = createHash("sha256")
    .update(
      JSON.stringify([
        scope.workspaceId,
        scope.repositoryConnectionId,
        scope.scmRepositoryIdentityId,
        scope.pullRequestNumber,
        failedAttempt,
      ]),
    )
    .digest();
  const spreadMs = scopeDigest.readUInt32BE(0) % windowMs;
  const delayMs = Math.min(windowMs + spreadMs, transactionRetryMaxDelayMs);
  await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
}

// Concurrent first writes to distinct scope keys can still form PostgreSQL SSI
// dependencies on shared B-tree pages. Preparation, admission and finalization
// retain five total attempts (under 480 ms added wait). Lease acquisition gets
// ten total attempts because it also fences concurrent inserts. Scope spreading
// breaks up a burst's lockstep retries, while the 512 ms per-pause cap bounds the
// nine acquire pauses to at most 3,035 ms in total. Genuine exhaustion still
// reaches the exact reconciliation paths above (or is rethrown by mutations
// without a safe reconciliation).
const transactionRetryLimit = 5;
const acquireTransactionRetryLimit = 10;
const transactionRetryBaseDelayMs = 16;
const transactionRetryMaxDelayMs = 512;
