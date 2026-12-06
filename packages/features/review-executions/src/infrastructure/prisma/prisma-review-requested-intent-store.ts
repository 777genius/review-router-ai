import {
  reviewRequestedDispatchCleanupEvent,
  reviewRequestedDispatchCleanupEventType,
  bindReviewRequestedDispatchCleanupTarget,
} from "../../domain/review-requested-dispatch-cleanup";
import { reviewRequestedStartNoticeEvent } from "../../domain/review-requested-start-notice";
import { Prisma, type PrismaClient } from "@prisma/client";
import {
  acquireReviewSchedulingGuard,
  readReviewSchedulingState,
} from "@reviewrouter/platform-db";
import {
  ReviewRequestedClaimStatus,
  ReviewRequestedRegisterStatus,
  ReviewRequestedRerunEnsureStatus,
  ReviewRequestedTransitionStatus,
  type BeginReviewRequestedSubmissionCommand,
  type ClaimReviewRequestedIntentCommand,
  type CancelReviewRequestedPreAdmissionCommand,
  type DeferReviewRequestedResolutionCommand,
  type EnsureReviewRequestedRerunIntentCommand,
  type ExtendReviewRequestedQueuedRunWaitCommand,
  type LinkReviewRequestedAdmissionCommand,
  type RecordReviewRequestedDispatchCommand,
  type RecordReviewRequestedAdmissionDecisionCommand,
  type ResolveReviewRequestedPreparationCommand,
  type RecoverReviewRequestedDispatchCommand,
  type RegisterReviewRequestedIntentCommand,
  type ReviewRequestedIntentCommandPort,
  type ReviewRequestedIntentPrunerPort,
  type ReviewRequestedIntentQueryPort,
  type ReviewRequestedDispatchCleanupTargetPort,
  type ReviewRequestedNewerRequestQueryPort,
} from "../../application/ports/review-requested-intent-ports";
import {
  cancelReviewRequestedPreAdmissionIntent,
  ReviewRequestedClaimDecisionStatus,
  ReviewRequestedDispatchRecoveryDecisionStatus,
  ReviewRequestAdmissionState,
  ReviewRequestedRegistrationDecisionStatus,
  ReviewRequestedTransitionDecisionStatus,
  ReviewRequestedIntentState,
  assessReviewRequestedClaim,
  beginReviewRequestedSubmission,
  claimReviewRequestedIntent,
  decideReviewRequestedAdmissionLink,
  decideReviewRequestedAdmission,
  decideReviewRequestedDispatch,
  decideReviewRequestedDispatchRecovery,
  decideReviewRequestedRegistration,
  deferReviewRequestedResolution,
  extendReviewRequestedQueuedRunWait,
  expireReviewRequestedPreparation,
  resolveReviewRequestedPreparation,
  type ReviewRequestedIntent,
} from "../../domain/review-requested-intent";
import {
  decideReviewRequestedRerunRegistration,
  ReviewRequestedRerunRegistrationDecisionStatus,
} from "../../domain/review-requested-rerun";
import type { ReviewExecutionScope } from "../../domain/review-execution";
import {
  databaseRelativeDate,
  isRetryableTransactionConflictError,
  isTransactionConflictError,
  isUniqueConstraintError,
} from "./prisma-review-execution-utils";
import {
  admissionStateToPrisma,
  intentStateToPrisma,
  intentTerminalReasonToPrisma,
  intentToDomain,
  triggerKindToPrisma,
} from "./prisma-review-execution-mappers";

type Transaction = Prisma.TransactionClient;
type PrismaReviewRequestedIntentStoreHooks = Readonly<{
  beforeSupersedeCompareAndSet?: () => Promise<void>;
  historyCapture?: Readonly<{
    register(
      transaction: Transaction,
      intent: ReviewRequestedIntent,
      metadata?: Readonly<{
        repositoryFullName?: string | null;
        pullRequestTitle?: string | null;
      }>,
    ): Promise<void>;
    changed(
      transaction: Transaction,
      intent: ReviewRequestedIntent,
      previous?: ReviewRequestedIntent,
    ): Promise<void>;
  }>;
}>;

const registrationTransactionMaxAttempts = 3;

export class PrismaReviewRequestedIntentStore
  implements
    ReviewRequestedIntentQueryPort,
    ReviewRequestedIntentCommandPort,
    ReviewRequestedDispatchCleanupTargetPort,
    ReviewRequestedIntentPrunerPort,
    ReviewRequestedNewerRequestQueryPort
{
  constructor(
    private readonly prisma: PrismaClient,
    private readonly hooks: PrismaReviewRequestedIntentStoreHooks = {},
  ) {}

  async findByRequestId(
    requestId: string,
  ): Promise<ReviewRequestedIntent | null> {
    const record = await this.prisma.reviewRequestedIntent.findUnique({
      where: { requestId },
    });
    return record === null ? null : intentToDomain(record);
  }

  async findByDeliveryIdentity(
    deliveryIdentityHash: string,
  ): Promise<ReviewRequestedIntent | null> {
    const record = await this.prisma.reviewRequestedIntent.findUnique({
      where: { deliveryIdentityHash },
    });
    return record === null ? null : intentToDomain(record);
  }

  async findPendingByScope(
    scope: ReviewExecutionScope,
  ): Promise<ReviewRequestedIntent | null> {
    const record = await this.prisma.reviewRequestedIntent.findFirst({
      where: {
        ...scopeWhere(scope),
        state: intentStateToPrisma(ReviewRequestedIntentState.PendingDispatch),
      },
      orderBy: [{ createdAt: "asc" }, { requestId: "asc" }],
    });
    return record === null ? null : intentToDomain(record);
  }

  async hasNewerRequestInScope(
    intent: ReviewRequestedIntent,
  ): Promise<boolean> {
    const newer = await this.prisma.reviewRequestedIntent.findFirst({
      where: {
        ...scopeWhere(intent),
        requestId: { not: intent.requestId },
        createdAt: { gte: intent.createdAt },
        OR: [
          { supersededByRequestId: null },
          { supersededByRequestId: { not: intent.requestId } },
        ],
      },
      select: { requestId: true },
    });
    return newer !== null;
  }

  async findBySourceRunIdentity(input: {
    readonly workspaceId: string;
    readonly repositoryConnectionId: string;
    readonly scmRepositoryIdentityId: string;
    readonly pullRequestNumber: number;
    readonly sourceRunId: string;
    readonly sourceRunAttempt: string;
  }): Promise<ReviewRequestedIntent | null> {
    const records = await this.prisma.reviewRequestedIntent.findMany({
      where: {
        ...scopeWhere(input),
        sourceRunId: input.sourceRunId,
        sourceRunAttempt: input.sourceRunAttempt,
      },
      orderBy: { requestId: "asc" },
      take: 2,
    });
    if (records.length > 1) {
      throw new Error("review_requested_source_run_identity_corrupted");
    }
    return records[0] ? intentToDomain(records[0]) : null;
  }

  async findByRepositorySourceRunIdentity(input: {
    readonly repositoryConnectionId: string;
    readonly sourceRunId: string;
    readonly sourceRunAttempt: string;
  }): Promise<ReviewRequestedIntent | null> {
    const records = await this.prisma.reviewRequestedIntent.findMany({
      where: input,
      orderBy: { requestId: "asc" },
      take: 2,
    });
    if (records.length > 1) {
      throw new Error("review_requested_source_run_identity_corrupted");
    }
    return records[0] ? intentToDomain(records[0]) : null;
  }

  async listByRepositorySourceRunId(input: {
    readonly repositoryConnectionId: string;
    readonly sourceRunId: string;
  }): Promise<readonly ReviewRequestedIntent[]> {
    const records = await this.prisma.reviewRequestedIntent.findMany({
      where: input,
      orderBy: [{ createdAt: "asc" }, { requestId: "asc" }],
    });
    return Object.freeze(records.map(intentToDomain));
  }

  async listDue(input: {
    readonly now: Date;
    readonly limit: number;
    readonly excludeRequestIds?: readonly string[];
    readonly excludeAlwaysRequestIds?: readonly string[];
  }): Promise<readonly ReviewRequestedIntent[]> {
    assertLimit(input.limit);
    void input.now;
    // Mirror claimIntent's scope blocker before LIMIT, except expired no-effect
    // preparations which claimIntent terminalizes first. Listing is advisory.
    const records = await this.prisma.$queryRaw<
      Awaited<ReturnType<PrismaClient["reviewRequestedIntent"]["findMany"]>>
    >(Prisma.sql`
      SELECT intent.*
      FROM "ReviewRequestedIntent" AS intent
      WHERE ((
        intent."state" = 'pending_dispatch'::"ReviewRequestedIntentStateV2"
        AND intent."notBefore" <= (statement_timestamp() AT TIME ZONE 'UTC')
      ) OR (
        intent."state" = 'dispatching'::"ReviewRequestedIntentStateV2"
        AND intent."claimUntil" <= (statement_timestamp() AT TIME ZONE 'UTC')
      ))
      AND EXISTS (
        SELECT 1 FROM "RepositoryConnection" AS repository
        WHERE repository."id" = intent."repositoryConnectionId"
          AND repository."workspaceId" = intent."workspaceId"
      )
      AND EXISTS (
        SELECT 1 FROM "ReviewSchedulingPause" AS sentinel
        WHERE sentinel."workspaceId" = intent."workspaceId"
          AND sentinel."scopeKey" = 'workspace'
      )
      AND NOT EXISTS (
        SELECT 1 FROM "ReviewSchedulingPause" AS pause
        WHERE pause."workspaceId" = intent."workspaceId" AND pause."paused"
          AND (pause."scopeKey" = 'workspace' OR pause."repositoryConnectionId" = intent."repositoryConnectionId")
      )
      AND NOT EXISTS (
        SELECT 1 FROM "ReviewRequestedIntent" AS blocker
        WHERE blocker."workspaceId" = intent."workspaceId"
          AND blocker."repositoryConnectionId" = intent."repositoryConnectionId"
          AND blocker."scmRepositoryIdentityId" = intent."scmRepositoryIdentityId"
          AND blocker."pullRequestNumber" = intent."pullRequestNumber"
          AND blocker."requestId" <> intent."requestId"
          AND NOT ((
            intent."state" = 'dispatching'::"ReviewRequestedIntentStateV2"
            AND intent."claimUntil" <= (statement_timestamp() AT TIME ZONE 'UTC')
            AND intent."resolutionDeadlineAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
            AND intent."submissionStartedAt" IS NULL
            AND intent."sourceRunId" IS NULL
            AND intent."sourceRunAttempt" IS NULL
            AND intent."authorizationId" IS NULL
            AND intent."executionId" IS NULL
          ) IS TRUE)
          AND (
            (
              blocker."state" IN (
                'reconciling_dispatch'::"ReviewRequestedIntentStateV2",
                'awaiting_authorization'::"ReviewRequestedIntentStateV2"
              )
              AND blocker."resolutionDeadlineAt" > (statement_timestamp() AT TIME ZONE 'UTC')
            ) OR (
              blocker."state" = 'dispatching'::"ReviewRequestedIntentStateV2"
              AND blocker."claimUntil" > (statement_timestamp() AT TIME ZONE 'UTC')
            )
          )
      )
      ${input.excludeAlwaysRequestIds?.length ? Prisma.sql`AND intent."requestId" NOT IN (${Prisma.join(input.excludeAlwaysRequestIds)})` : Prisma.empty}
      ${input.excludeRequestIds?.length ? Prisma.sql`AND (intent."requestId" NOT IN (${Prisma.join(input.excludeRequestIds)}) OR (intent."state" = 'dispatching'::"ReviewRequestedIntentStateV2" AND intent."resolutionDeadlineAt" <= (statement_timestamp() AT TIME ZONE 'UTC')))` : Prisma.empty}
      ORDER BY ${input.excludeRequestIds?.length ? Prisma.sql`CASE WHEN intent."requestId" IN (${Prisma.join(input.excludeRequestIds)}) AND intent."state" = 'dispatching'::"ReviewRequestedIntentStateV2" AND intent."resolutionDeadlineAt" <= (statement_timestamp() AT TIME ZONE 'UTC') THEN 0 ELSE 1 END,` : Prisma.empty}
        CASE WHEN intent."state" = 'dispatching'::"ReviewRequestedIntentStateV2"
        THEN intent."claimUntil" ELSE intent."notBefore" END,
        intent."createdAt", intent."requestId"
      LIMIT ${input.limit}
    `);
    return Object.freeze(records.map(intentToDomain));
  }

  async listDueForResolution(input: {
    readonly now: Date;
    readonly limit: number;
  }): Promise<readonly ReviewRequestedIntent[]> {
    assertLimit(input.limit);
    void input.now;
    const records = await this.prisma.$queryRaw<
      Awaited<ReturnType<PrismaClient["reviewRequestedIntent"]["findMany"]>>
    >(Prisma.sql`
      SELECT intent.*
      FROM "ReviewRequestedIntent" AS intent
      WHERE intent."state" IN (
          'reconciling_dispatch'::"ReviewRequestedIntentStateV2",
          'awaiting_authorization'::"ReviewRequestedIntentStateV2"
        )
        AND intent."nextResolutionAt" <= (
          statement_timestamp() AT TIME ZONE 'UTC'
        )
      ORDER BY intent."nextResolutionAt", intent."requestId"
      LIMIT ${input.limit}
    `);
    return Object.freeze(records.map(intentToDomain));
  }

  async registerIntent(command: RegisterReviewRequestedIntentCommand) {
    let lastConcurrencyError: unknown = null;
    for (
      let attempt = 1;
      attempt <= registrationTransactionMaxAttempts;
      attempt += 1
    ) {
      try {
        return await this.prisma.$transaction(
          async (transaction) => {
            await lockScope(transaction, command.candidate);
            const existingByDelivery =
              await transaction.reviewRequestedIntent.findUnique({
                where: {
                  deliveryIdentityHash: command.candidate.deliveryIdentityHash,
                },
              });
            const existingByRequestId =
              await transaction.reviewRequestedIntent.findUnique({
                where: { requestId: command.candidate.requestId },
              });
            const pendingInScope =
              await transaction.reviewRequestedIntent.findFirst({
                where: {
                  ...scopeWhere(command.candidate),
                  state: intentStateToPrisma(
                    ReviewRequestedIntentState.PendingDispatch,
                  ),
                },
                orderBy: [{ createdAt: "asc" }, { requestId: "asc" }],
              });
            const preAdmissionInScope =
              pendingInScope ??
              (await transaction.reviewRequestedIntent.findFirst({
                where: {
                  ...scopeWhere(command.candidate),
                  state: {
                    in: [
                      intentStateToPrisma(
                        ReviewRequestedIntentState.Dispatching,
                      ),
                      intentStateToPrisma(
                        ReviewRequestedIntentState.ReconcilingDispatch,
                      ),
                      intentStateToPrisma(
                        ReviewRequestedIntentState.AwaitingAuthorization,
                      ),
                    ],
                  },
                },
                orderBy: [{ createdAt: "asc" }, { requestId: "asc" }],
              }));
            const decision = decideReviewRequestedRegistration({
              candidate: command.candidate,
              existingByDelivery:
                existingByDelivery === null
                  ? null
                  : intentToDomain(existingByDelivery),
              existingByRequestId:
                existingByRequestId === null
                  ? null
                  : intentToDomain(existingByRequestId),
              preAdmissionInScope:
                preAdmissionInScope === null
                  ? null
                  : intentToDomain(preAdmissionInScope),
            });
            if (
              decision.status ===
              ReviewRequestedRegistrationDecisionStatus.Restore
            ) {
              return {
                status: ReviewRequestedRegisterStatus.Restored,
                intent: decision.intent,
              };
            }
            if (
              decision.status ===
              ReviewRequestedRegistrationDecisionStatus.IdempotencyConflict
            ) {
              return {
                status: ReviewRequestedRegisterStatus.IdempotencyConflict,
                intent: decision.intent,
              };
            }
            await this.hooks.historyCapture?.register(
              transaction,
              decision.intent,
              command.candidate.historyMetadata,
            );
            if (
              decision.status ===
              ReviewRequestedRegistrationDecisionStatus.RegisterAndSupersede
            ) {
              await this.hooks.beforeSupersedeCompareAndSet?.();
              const updated =
                await transaction.reviewRequestedIntent.updateMany({
                  where: {
                    requestId: decision.supersededIntent.requestId,
                    version: decision.supersededIntent.version - 1n,
                  },
                  data: mutableIntentData(decision.supersededIntent),
                });
              if (updated.count !== 1) {
                throw new ConcurrentIntentMutationError();
              }
              await enqueueDispatchCleanup(
                transaction,
                decision.supersededIntent,
              );
              await this.hooks.historyCapture?.changed(
                transaction,
                decision.supersededIntent,
              );
            }
            const created = await transaction.reviewRequestedIntent.create({
              data: intentCreateData(decision.intent),
            });
            return {
              status: ReviewRequestedRegisterStatus.Registered,
              intent: intentToDomain(created),
            };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
        );
      } catch (error) {
        if (
          !(error instanceof ConcurrentIntentMutationError) &&
          !isRetryableIntentTransactionConflict(error)
        ) {
          throw error;
        }
        const resolved = await this.resolveRegistrationRace(command);
        if (resolved !== null) {
          return resolved;
        }
        lastConcurrencyError = error;
      }
    }
    throw lastConcurrencyError ?? new ConcurrentIntentMutationError();
  }

  async ensureRerunIntent(command: EnsureReviewRequestedRerunIntentCommand) {
    let lastConcurrencyError: unknown = null;
    for (
      let attempt = 0;
      attempt < registrationTransactionMaxAttempts;
      attempt += 1
    ) {
      try {
        return await this.prisma.$transaction(
          async (transaction) => {
            await lockScope(transaction, command.candidate);
            const now = await databaseNow(transaction);
            const candidate = {
              ...command.candidate,
              createdAt: now,
              nextResolutionAt: databaseRelativeDate(
                now,
                command.candidate.createdAt,
                command.candidate.nextResolutionAt,
                "rerun_authorization_resolution_deadline",
              ),
              resolutionDeadlineAt: databaseRelativeDate(
                now,
                command.candidate.createdAt,
                command.candidate.resolutionDeadlineAt,
                "rerun_authorization_terminal_deadline",
              ),
              retainUntil: databaseRelativeDate(
                now,
                command.candidate.createdAt,
                command.candidate.retainUntil,
                "rerun_retention_deadline",
              ),
            };
            const records = await transaction.reviewRequestedIntent.findMany({
              where: {
                repositoryConnectionId: candidate.repositoryConnectionId,
                sourceRunId: candidate.sourceRunId,
              },
              orderBy: [{ createdAt: "asc" }, { requestId: "asc" }],
            });
            const decision = decideReviewRequestedRerunRegistration({
              candidate,
              intentsForSourceRun: records.map(intentToDomain),
            });
            if (
              decision.status ===
              ReviewRequestedRerunRegistrationDecisionStatus.MissingPredecessor
            ) {
              return {
                status: ReviewRequestedRerunEnsureStatus.MissingPredecessor,
              };
            }
            if (
              decision.status ===
              ReviewRequestedRerunRegistrationDecisionStatus.Conflict
            ) {
              return { status: ReviewRequestedRerunEnsureStatus.Conflict };
            }
            if (
              decision.status ===
              ReviewRequestedRerunRegistrationDecisionStatus.Restore
            ) {
              return {
                status: ReviewRequestedRerunEnsureStatus.Restored,
                intent: decision.intent,
              };
            }
            await this.hooks.historyCapture?.register(
              transaction,
              decision.intent,
            );
            const created = await transaction.reviewRequestedIntent.create({
              data: intentCreateData(decision.intent),
            });
            return {
              status: ReviewRequestedRerunEnsureStatus.Created,
              intent: intentToDomain(created),
            };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (!isRetryableIntentTransactionConflict(error)) {
          throw error;
        }
        lastConcurrencyError = error;
      }
    }
    throw lastConcurrencyError ?? new ConcurrentIntentMutationError();
  }

  async claimIntent(command: ClaimReviewRequestedIntentCommand) {
    const observed = await this.prisma.reviewRequestedIntent.findUnique({
      where: { requestId: command.requestId },
    });
    if (observed === null) {
      return { status: ReviewRequestedClaimStatus.Missing };
    }
    try {
      return await this.prisma.$transaction(
        async (transaction) => {
          await lockScope(transaction, intentToDomain(observed));
          await lockIntent(transaction, command.requestId);
          const record = await transaction.reviewRequestedIntent.findUnique({
            where: { requestId: command.requestId },
          });
          if (record === null) {
            return { status: ReviewRequestedClaimStatus.Missing };
          }
          const intent = intentToDomain(record);
          await acquireReviewSchedulingGuard(
            transaction,
            intent.workspaceId,
            "read",
          );
          const scheduling = await readReviewSchedulingState(
            transaction,
            intent.workspaceId,
            intent.repositoryConnectionId,
          );
          if (
            !scheduling ||
            scheduling.workspacePaused ||
            scheduling.repositoryPaused
          ) {
            return { status: ReviewRequestedClaimStatus.Busy };
          }
          const now = await databaseNow(transaction);
          const claimUntil = databaseRelativeDate(
            now,
            command.now,
            command.claimUntil,
            "claim_deadline",
          );
          const decision = assessReviewRequestedClaim({
            intent,
            claimId: command.claimId,
            ownerIdHash: command.ownerIdHash,
            now,
            claimUntil,
          });
          // An expired pre-submit intent has no external effect to fence and
          // must not be kept alive by a different active intent in its lane.
          const expired =
            decision === ReviewRequestedClaimDecisionStatus.Takeover
              ? expireReviewRequestedPreparation(intent, now)
              : null;
          if (expired !== null) {
            await this.updateIntent(transaction, intent, expired);
            return {
              status: ReviewRequestedClaimStatus.PreparationExpired,
              intent: expired,
            };
          }
          const laneBusy = await transaction.reviewRequestedIntent.findFirst({
            where: {
              ...scopeWhere(intent),
              requestId: { not: intent.requestId },
              OR: [
                {
                  state: {
                    in: [
                      intentStateToPrisma(
                        ReviewRequestedIntentState.ReconcilingDispatch,
                      ),
                      intentStateToPrisma(
                        ReviewRequestedIntentState.AwaitingAuthorization,
                      ),
                    ],
                  },
                  resolutionDeadlineAt: { gt: now },
                },
                {
                  state: intentStateToPrisma(
                    ReviewRequestedIntentState.Dispatching,
                  ),
                  claimUntil: { gt: now },
                },
              ],
            },
            select: { requestId: true },
          });
          if (laneBusy !== null) {
            return { status: ReviewRequestedClaimStatus.Busy };
          }
          if (decision === ReviewRequestedClaimDecisionStatus.Restored) {
            return {
              status: ReviewRequestedClaimStatus.Restored,
              intent,
            };
          }
          if (decision === ReviewRequestedClaimDecisionStatus.Busy) {
            return { status: ReviewRequestedClaimStatus.Busy };
          }
          const fencingToken = await nextClaimFencingToken(transaction);
          const claimed = claimReviewRequestedIntent({
            intent,
            claimId: command.claimId,
            ownerIdHash: command.ownerIdHash,
            fencingToken,
            now,
            claimUntil,
          });
          await this.updateIntent(transaction, intent, claimed);
          return {
            status: ReviewRequestedClaimStatus.Claimed,
            intent: claimed,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "review_scheduling_state_incomplete"
      ) {
        return { status: ReviewRequestedClaimStatus.SchedulingUnavailable };
      }
      if (isConcurrencyError(error)) {
        return { status: ReviewRequestedClaimStatus.StaleClaim };
      }
      throw error;
    }
  }

  async resolvePreparation(command: ResolveReviewRequestedPreparationCommand) {
    const observed = await this.prisma.reviewRequestedIntent.findUnique({
      where: { requestId: command.requestId },
    });
    if (observed === null)
      return { status: ReviewRequestedTransitionStatus.Missing };
    try {
      return await this.prisma.$transaction(
        async (transaction) => {
          await lockScope(transaction, intentToDomain(observed));
          await lockIntent(transaction, command.requestId);
          const record = await transaction.reviewRequestedIntent.findUnique({
            where: { requestId: command.requestId },
          });
          if (record === null)
            return { status: ReviewRequestedTransitionStatus.Missing };
          const intent = intentToDomain(record);
          const decision = resolveReviewRequestedPreparation({
            ...command,
            intent,
            now: await databaseNow(transaction),
          });
          if (
            decision.status ===
            ReviewRequestedTransitionDecisionStatus.StaleClaim
          )
            return { status: ReviewRequestedTransitionStatus.StaleClaim };
          if (
            decision.status === ReviewRequestedTransitionDecisionStatus.Conflict
          )
            return { status: ReviewRequestedTransitionStatus.Conflict };
          if (
            decision.status === ReviewRequestedTransitionDecisionStatus.Restored
          )
            return {
              status: ReviewRequestedTransitionStatus.Restored,
              intent: decision.intent,
            };
          await this.updateIntent(transaction, intent, decision.intent);
          return {
            status: ReviewRequestedTransitionStatus.Applied,
            intent: decision.intent,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (isConcurrencyError(error))
        return { status: ReviewRequestedTransitionStatus.StaleClaim };
      throw error;
    }
  }

  async recordDispatch(command: RecordReviewRequestedDispatchCommand) {
    const observed = await this.prisma.reviewRequestedIntent.findUnique({
      where: { requestId: command.requestId },
    });
    if (observed === null) {
      return { status: ReviewRequestedTransitionStatus.Missing };
    }
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(
          async (transaction) => {
            await lockScope(transaction, intentToDomain(observed));
            await lockIntent(transaction, command.requestId);
            const record = await transaction.reviewRequestedIntent.findUnique({
              where: { requestId: command.requestId },
            });
            if (record === null) {
              return { status: ReviewRequestedTransitionStatus.Missing };
            }
            const intent = intentToDomain(record);
            const now = await databaseNow(transaction);
            const decision = decideReviewRequestedDispatch({
              intent,
              competingPreAdmission: await hasCompetingPreAdmission(
                transaction,
                intent,
              ),
              claimId: command.claimId,
              ownerIdHash: command.ownerIdHash,
              fencingToken: command.fencingToken,
              sourceRunId: command.sourceRunId,
              sourceRunAttempt: command.sourceRunAttempt,
              now,
              nextResolutionAt: databaseRelativeDate(
                now,
                command.now,
                command.nextResolutionAt,
                "authorization_resolution_deadline",
              ),
              resolutionDeadlineAt: databaseRelativeDate(
                now,
                command.now,
                command.resolutionDeadlineAt,
                "authorization_terminal_deadline",
              ),
            });
            if (
              decision.status ===
              ReviewRequestedTransitionDecisionStatus.Restored
            ) {
              return {
                status: ReviewRequestedTransitionStatus.Restored,
                intent: decision.intent,
              };
            }
            if (
              decision.status ===
              ReviewRequestedTransitionDecisionStatus.StaleClaim
            ) {
              return { status: ReviewRequestedTransitionStatus.StaleClaim };
            }
            if (
              decision.status ===
              ReviewRequestedTransitionDecisionStatus.Conflict
            ) {
              return { status: ReviewRequestedTransitionStatus.Conflict };
            }
            await this.updateIntent(transaction, intent, decision.intent);
            return {
              status: ReviewRequestedTransitionStatus.Applied,
              intent: decision.intent,
            };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        // Retry only a transaction known to have rolled back. The network POST
        // is outside this loop; every attempt reacquires locks and rechecks the
        // claim against current database state.
        if (isRetryableRecordDispatchConflict(error)) {
          if (attempt < 3) {
            await pauseBeforeDispatchTransactionRetry();
            continue;
          }
          throw error;
        }
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          return { status: ReviewRequestedTransitionStatus.StaleClaim };
        }
        throw error;
      }
    }
    throw new Error("review_requested_dispatch_retry_unreachable");
  }

  async bindCleanupRunTarget(
    command: Parameters<
      ReviewRequestedDispatchCleanupTargetPort["bindCleanupRunTarget"]
    >[0],
  ) {
    return this.transitionIntent(
      command.requestId,
      async (transaction, intent) =>
        bindReviewRequestedDispatchCleanupTarget({
          ...command,
          intent,
          now: await databaseNow(transaction),
        }),
    );
  }

  async beginSubmission(command: BeginReviewRequestedSubmissionCommand) {
    return this.transitionIntent(
      command.requestId,
      async (transaction, intent) => {
        // Existing submissions must still reconcile. Only first submission is
        // a new admission; retaining its claim never consumes another attempt.
        if (intent.state === ReviewRequestedIntentState.Dispatching) {
          await acquireReviewSchedulingGuard(
            transaction,
            intent.workspaceId,
            "read",
          );
          const state = await readReviewSchedulingState(
            transaction,
            intent.workspaceId,
            intent.repositoryConnectionId,
          );
          if (!state || state.workspacePaused || state.repositoryPaused) {
            return { status: ReviewRequestedTransitionDecisionStatus.Conflict };
          }
        }
        const now = await databaseNow(transaction);
        return beginReviewRequestedSubmission({
          intent,
          claimId: command.claimId,
          ownerIdHash: command.ownerIdHash,
          fencingToken: command.fencingToken,
          now,
          nextResolutionAt: databaseRelativeDate(
            now,
            command.now,
            command.nextResolutionAt,
            "dispatch_resolution_deadline",
          ),
          resolutionDeadlineAt: databaseRelativeDate(
            now,
            command.now,
            command.resolutionDeadlineAt,
            "dispatch_terminal_deadline",
          ),
        });
      },
      { retryRolledBackDispatchTransaction: true },
    );
  }

  async linkAdmission(command: LinkReviewRequestedAdmissionCommand) {
    // Retry only a failed local CAS or a transaction with proven rollback.
    // Ambiguous P2028 outcomes are reconciled below and never replay this write.
    for (
      let attempt = 0;
      attempt < registrationTransactionMaxAttempts;
      attempt += 1
    ) {
      let result: {
        readonly status: ReviewRequestedTransitionStatus;
        readonly intent?: ReviewRequestedIntent | undefined;
      };
      try {
        result = await this.transitionIntent(
          command.requestId,
          async (transaction, intent) =>
            decideReviewRequestedAdmissionLink({
              intent,
              sourceRunId: command.sourceRunId,
              sourceRunAttempt: command.sourceRunAttempt,
              authorizationId: command.authorizationId,
              executionId: command.executionId,
              revision: command.revision,
              now: await databaseNow(transaction),
            }),
          { strictRollbackConflictMapping: true },
        );
      } catch (error) {
        // P2028 does not prove rollback. Reconcile under the intent row lock;
        // never repeat this write after an ambiguous transaction outcome.
        if (
          !(
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === "P2028"
          )
        )
          throw error;
        let record;
        let recoveryNow = command.now;
        for (
          let readAttempt = 0;
          readAttempt < registrationTransactionMaxAttempts;
          readAttempt += 1
        ) {
          try {
            const reconciliation = await this.prisma.$transaction(
              async (transaction) => {
                // Wait for any still-running writer on this intent to commit or
                // roll back before trusting the readback. A plain MVCC read could
                // observe the old row while the P2028 transaction is unresolved.
                await lockIntent(transaction, command.requestId);
                const now = await databaseNow(transaction);
                return {
                  record: await transaction.reviewRequestedIntent.findUnique({
                    where: { requestId: command.requestId },
                  }),
                  now,
                };
              },
              {
                isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
              },
            );
            record = reconciliation.record;
            recoveryNow = reconciliation.now;
            break;
          } catch (readError) {
            // Retry only a transient readback P2028. Never replay the admission
            // link write, and preserve its original ambiguous outcome if the
            // locked read cannot establish the committed state.
            if (
              !(
                readError instanceof Prisma.PrismaClientKnownRequestError &&
                readError.code === "P2028"
              ) ||
              readAttempt + 1 === registrationTransactionMaxAttempts
            ) {
              throw error;
            }
          }
        }
        if (record !== null && record !== undefined) {
          const intent = intentToDomain(record);
          const recovered = decideReviewRequestedAdmissionLink({
            intent,
            sourceRunId: command.sourceRunId,
            sourceRunAttempt: command.sourceRunAttempt,
            authorizationId: command.authorizationId,
            executionId: command.executionId,
            revision: command.revision,
            now: recoveryNow,
          });
          if (
            recovered.status ===
              ReviewRequestedTransitionDecisionStatus.Restored &&
            recovered.intent.admission.state ===
              ReviewRequestAdmissionState.Admitted
          ) {
            return {
              status: ReviewRequestedTransitionStatus.Restored,
              intent: recovered.intent,
            };
          }
        }
        throw error;
      }
      if (result.status !== ReviewRequestedTransitionStatus.StaleClaim)
        return result;
    }
    return { status: ReviewRequestedTransitionStatus.StaleClaim } as const;
  }

  async recordAdmissionDecision(
    command: RecordReviewRequestedAdmissionDecisionCommand,
  ) {
    return this.transitionIntent(
      command.requestId,
      async (transaction, intent) =>
        decideReviewRequestedAdmission({
          intent,
          expectedVersion: command.expectedVersion,
          changedLines: command.changedLines,
          maxChangedLines: command.maxChangedLines,
          policySnapshotId: command.policySnapshotId,
          decisionHash: command.decisionHash,
          verdict: command.verdict,
          now: await databaseNow(transaction),
        }),
    );
  }

  async deferResolution(command: DeferReviewRequestedResolutionCommand) {
    return this.transitionIntent(
      command.requestId,
      async (transaction, intent) => {
        const now = await databaseNow(transaction);
        return deferReviewRequestedResolution({
          intent,
          expectedVersion: command.expectedVersion,
          expectedState: command.expectedState,
          now,
          nextResolutionAt: databaseRelativeDate(
            now,
            command.now,
            command.nextResolutionAt,
            "next_resolution_deadline",
          ),
        });
      },
    );
  }

  /**
   * Under the pull request lock, like every other dispatch transition, so a
   * request registered for the same revision cannot interleave (plan 88).
   * The first extension also queues the "waiting for a runner" status.
   */
  async extendQueuedRunWait(
    command: ExtendReviewRequestedQueuedRunWaitCommand,
  ) {
    const observed = await this.prisma.reviewRequestedIntent.findUnique({
      where: { requestId: command.requestId },
    });
    if (observed === null) {
      return { status: ReviewRequestedTransitionStatus.Missing };
    }
    try {
      return await this.prisma.$transaction(
        async (transaction) => {
          await lockScope(transaction, intentToDomain(observed));
          await lockIntent(transaction, command.requestId);
          const record = await transaction.reviewRequestedIntent.findUnique({
            where: { requestId: command.requestId },
          });
          if (record === null) {
            return { status: ReviewRequestedTransitionStatus.Missing };
          }
          const intent = intentToDomain(record);
          const now = await databaseNow(transaction);
          const decision = extendReviewRequestedQueuedRunWait({
            intent,
            expectedVersion: command.expectedVersion,
            competingPreAdmission: await hasCompetingPreAdmission(
              transaction,
              intent,
            ),
            now,
            windowMs: command.windowMs,
            nextResolutionAt: databaseRelativeDate(
              now,
              command.now,
              command.nextResolutionAt,
              "next_resolution_deadline",
            ),
          });
          if (
            decision.status !== ReviewRequestedTransitionDecisionStatus.Applied
          ) {
            return { status: ReviewRequestedTransitionStatus.Conflict };
          }
          await this.updateIntent(transaction, intent, decision.intent);
          await enqueueStartNotice(transaction, decision.intent);
          return {
            status: ReviewRequestedTransitionStatus.Applied,
            intent: decision.intent,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (isConcurrencyError(error)) {
        return { status: ReviewRequestedTransitionStatus.StaleClaim };
      }
      throw error;
    }
  }

  async cancelPreAdmission(
    command: CancelReviewRequestedPreAdmissionCommand,
  ): Promise<{ readonly cancelled: number }> {
    return this.prisma.$transaction(
      async (transaction) => {
        await lockScope(transaction, command);
        const records = await transaction.reviewRequestedIntent.findMany({
          where: {
            ...scopeWhere(command),
            state: {
              in: [
                intentStateToPrisma(ReviewRequestedIntentState.PendingDispatch),
                intentStateToPrisma(ReviewRequestedIntentState.Dispatching),
                intentStateToPrisma(
                  ReviewRequestedIntentState.ReconcilingDispatch,
                ),
                intentStateToPrisma(
                  ReviewRequestedIntentState.AwaitingAuthorization,
                ),
              ],
            },
          },
          orderBy: { requestId: "asc" },
        });
        const cancellable = records
          .map(intentToDomain)
          .filter(
            (intent) =>
              intent.admission.state !== ReviewRequestAdmissionState.Admitted,
          );
        for (const intent of cancellable) {
          const cancelled = cancelReviewRequestedPreAdmissionIntent(
            intent,
            command.now,
          );
          await this.updateIntent(transaction, intent, cancelled);
          await enqueueDispatchCleanup(transaction, cancelled);
        }
        return { cancelled: cancellable.length };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async recoverDispatch(command: RecoverReviewRequestedDispatchCommand) {
    const observed = await this.prisma.reviewRequestedIntent.findUnique({
      where: { requestId: command.requestId },
    });
    if (observed === null) {
      return { status: ReviewRequestedTransitionStatus.Missing };
    }
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(
          async (transaction) => {
            await lockScope(transaction, intentToDomain(observed));
            await lockIntent(transaction, command.requestId);
            const record = await transaction.reviewRequestedIntent.findUnique({
              where: { requestId: command.requestId },
            });
            if (record === null) {
              return { status: ReviewRequestedTransitionStatus.Missing };
            }
            const intent = intentToDomain(record);
            const replacementRecord =
              await transaction.reviewRequestedIntent.findFirst({
                where: {
                  ...scopeWhere(intent),
                  requestId: { not: intent.requestId },
                  state: intentStateToPrisma(
                    ReviewRequestedIntentState.PendingDispatch,
                  ),
                },
                orderBy: [{ createdAt: "asc" }, { requestId: "asc" }],
              });
            const now = await databaseNow(transaction);
            const decision = decideReviewRequestedDispatchRecovery({
              intent,
              expectedVersion: command.expectedVersion,
              replacementPending:
                replacementRecord === null
                  ? null
                  : intentToDomain(replacementRecord),
              successorCandidate: command.successorCandidate,
              sourceRunId: command.sourceRunId,
              sourceRunAttempt: command.sourceRunAttempt,
              terminalReason: command.terminalReason,
              now,
            });
            if (
              decision.status ===
              ReviewRequestedDispatchRecoveryDecisionStatus.Conflict
            ) {
              return { status: ReviewRequestedTransitionStatus.Conflict };
            }
            if (
              decision.status ===
              ReviewRequestedDispatchRecoveryDecisionStatus.Restored
            ) {
              return {
                status: ReviewRequestedTransitionStatus.Restored,
                intent: decision.intent,
              };
            }
            if (decision.createSuccessor) {
              if (
                decision.successor === null ||
                command.successorCandidate === null
              ) {
                throw new Error("review_requested_recovery_successor_missing");
              }
              const successor = await transaction.reviewRequestedIntent.create({
                data: intentCreateData({
                  ...decision.successor,
                  createdAt: now,
                  updatedAt: now,
                  notBefore: databaseRelativeDate(
                    now,
                    command.successorCandidate.createdAt,
                    command.successorCandidate.notBefore,
                    "dispatch_recovery_deadline",
                  ),
                  retainUntil: databaseRelativeDate(
                    now,
                    command.successorCandidate.createdAt,
                    command.successorCandidate.retainUntil,
                    "dispatch_recovery_retention_deadline",
                  ),
                }),
              });
              await this.hooks.historyCapture?.changed(
                transaction,
                intentToDomain(successor),
              );
            }
            await this.updateIntent(transaction, intent, decision.intent);
            if (
              decision.status ===
              ReviewRequestedDispatchRecoveryDecisionStatus.Terminalized
            ) {
              await enqueueDispatchCleanup(transaction, decision.intent);
              await enqueueStartNotice(transaction, decision.intent);
            }
            return {
              status: ReviewRequestedTransitionStatus.Applied,
              intent: decision.intent,
            };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (isRetryableRecordDispatchConflict(error)) {
          if (attempt < 3) {
            await pauseBeforeDispatchTransactionRetry();
            continue;
          }
          throw error;
        }
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          return { status: ReviewRequestedTransitionStatus.StaleClaim };
        }
        throw error;
      }
    }
    throw new Error("review_requested_recovery_retry_unreachable");
  }

  async pruneRetainedIntents(input: {
    readonly limit: number;
  }): Promise<number> {
    assertLimit(input.limit);
    const removed = await this.prisma.$queryRaw<Array<{ requestId: string }>>(
      Prisma.sql`
        WITH removable AS (
          SELECT intent."requestId"
          FROM "ReviewRequestedIntent" AS intent
          WHERE intent."retainUntil" < (clock_timestamp() AT TIME ZONE 'UTC')
            AND intent.state IN ('dispatched', 'terminal', 'superseded')
            AND NOT EXISTS (
              SELECT 1 FROM "OutboxEvent" AS cleanup
              WHERE cleanup."type" = ${reviewRequestedDispatchCleanupEventType}
                AND cleanup."aggregateId" = intent."requestId"
                AND cleanup."status" <> 'processed'
            )
            AND NOT EXISTS (
              SELECT 1
              FROM "ReviewRequestedIntent" AS dependent
              WHERE dependent."supersededByRequestId" = intent."requestId"
                 OR dependent."rerunPredecessorRequestId" = intent."requestId"
            )
          ORDER BY intent."retainUntil", intent."requestId"
          LIMIT ${input.limit}
          FOR UPDATE SKIP LOCKED
        )
        DELETE FROM "ReviewRequestedIntent" AS intent
        USING removable
        WHERE intent."requestId" = removable."requestId"
        RETURNING intent."requestId"
      `,
    );
    return removed.length;
  }

  private async transitionIntent(
    requestId: string,
    decide: (
      transaction: Transaction,
      intent: ReviewRequestedIntent,
    ) => Promise<ReturnType<typeof decideReviewRequestedDispatch>>,
    options?: {
      readonly retryRolledBackDispatchTransaction?: boolean;
      readonly strictRollbackConflictMapping?: boolean;
    },
  ) {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(
          async (transaction) => {
            await lockIntent(transaction, requestId);
            const record = await transaction.reviewRequestedIntent.findUnique({
              where: { requestId },
            });
            if (record === null) {
              return { status: ReviewRequestedTransitionStatus.Missing };
            }
            const intent = intentToDomain(record);
            const decision = await decide(transaction, intent);
            if (
              decision.status ===
              ReviewRequestedTransitionDecisionStatus.Restored
            ) {
              return {
                status: ReviewRequestedTransitionStatus.Restored,
                intent: decision.intent,
              };
            }
            if (
              decision.status ===
              ReviewRequestedTransitionDecisionStatus.StaleClaim
            ) {
              return { status: ReviewRequestedTransitionStatus.StaleClaim };
            }
            if (
              decision.status ===
              ReviewRequestedTransitionDecisionStatus.Conflict
            ) {
              return { status: ReviewRequestedTransitionStatus.Conflict };
            }
            await this.updateIntent(transaction, intent, decision.intent);
            return {
              status: ReviewRequestedTransitionStatus.Applied,
              intent: decision.intent,
            };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (options?.retryRolledBackDispatchTransaction) {
          if (isRetryableRecordDispatchConflict(error) && attempt < 3) {
            await pauseBeforeDispatchTransactionRetry();
            continue;
          }
          throw error;
        }
        if (options?.strictRollbackConflictMapping) {
          if (
            error instanceof ConcurrentIntentMutationError ||
            isRetryableIntentTransactionConflict(error)
          ) {
            return { status: ReviewRequestedTransitionStatus.StaleClaim };
          }
          throw error;
        }
        if (isConcurrencyError(error)) {
          return { status: ReviewRequestedTransitionStatus.StaleClaim };
        }
        throw error;
      }
    }
    throw new Error("review_requested_transition_retry_unreachable");
  }

  private async updateIntent(
    transaction: Transaction,
    current: ReviewRequestedIntent,
    next: ReviewRequestedIntent,
  ): Promise<void> {
    await updateIntent(transaction, current, next);
    await this.hooks.historyCapture?.changed(transaction, next, current);
  }

  private async resolveRegistrationRace(
    command: RegisterReviewRequestedIntentCommand,
  ) {
    const [byDelivery, byRequest] = await Promise.all([
      this.findByDeliveryIdentity(command.candidate.deliveryIdentityHash),
      this.findByRequestId(command.candidate.requestId),
    ]);
    const existing = byDelivery ?? byRequest;
    if (existing !== null) {
      return {
        status:
          byDelivery !== null &&
          byDelivery.canonicalRequestHash ===
            command.candidate.canonicalRequestHash
            ? ReviewRequestedRegisterStatus.Restored
            : ReviewRequestedRegisterStatus.IdempotencyConflict,
        intent: existing,
      };
    }
    return null;
  }
}

function intentCreateData(intent: ReviewRequestedIntent) {
  return {
    requestId: intent.requestId,
    historyRootRequestId: intent.historyRootRequestId ?? null,
    dispatchAttempt: intent.dispatchAttempt,
    version: intent.version,
    workspaceId: intent.workspaceId,
    repositoryConnectionId: intent.repositoryConnectionId,
    scmRepositoryIdentityId: intent.scmRepositoryIdentityId,
    pullRequestNumber: intent.pullRequestNumber,
    baseSha: intent.revision.baseSha,
    mergeBaseSha: intent.revision.mergeBaseSha,
    headSha: intent.revision.headSha,
    reviewRevisionHash: intent.revision.reviewRevisionHash,
    triggerKind: triggerKindToPrisma(intent.triggerKind),
    deliveryIdentityHash: intent.deliveryIdentityHash,
    canonicalRequestHash: intent.canonicalRequestHash,
    state: intentStateToPrisma(intent.state),
    notBefore: intent.notBefore,
    claimId: intent.claim?.claimId ?? null,
    claimOwnerIdHash: intent.claim?.ownerIdHash ?? null,
    claimFencingToken: intent.claim?.fencingToken ?? null,
    claimedAt: intent.claim?.claimedAt ?? null,
    claimUntil: intent.claim?.claimUntil ?? null,
    submissionStartedAt: intent.submissionStartedAt,
    nextResolutionAt: intent.nextResolutionAt,
    resolutionDeadlineAt: intent.resolutionDeadlineAt,
    sourceRunId: intent.sourceRunId,
    sourceRunAttempt: intent.sourceRunAttempt,
    authorizationId: intent.authorizationId,
    executionId: intent.executionId,
    terminalReason:
      intent.terminalReason === null
        ? null
        : intentTerminalReasonToPrisma(intent.terminalReason),
    admissionState: admissionStateToPrisma(intent.admission.state),
    admissionChangedLines: intent.admission.changedLines,
    admissionMaxChangedLines: intent.admission.maxChangedLines,
    admissionPolicySnapshotId: intent.admission.policySnapshotId,
    admissionDecisionHash: intent.admission.decisionHash,
    admissionCheckedAt: intent.admission.checkedAt,
    rerunPredecessorRequestId: intent.rerunPredecessorRequestId,
    supersededByRequestId: intent.supersededByRequestId,
    createdAt: intent.createdAt,
    updatedAt: intent.updatedAt,
    retainUntil: intent.retainUntil,
  };
}

function mutableIntentData(intent: ReviewRequestedIntent) {
  return {
    version: intent.version,
    state: intentStateToPrisma(intent.state),
    notBefore: intent.notBefore,
    claimId: intent.claim?.claimId ?? null,
    claimOwnerIdHash: intent.claim?.ownerIdHash ?? null,
    claimFencingToken: intent.claim?.fencingToken ?? null,
    claimedAt: intent.claim?.claimedAt ?? null,
    claimUntil: intent.claim?.claimUntil ?? null,
    submissionStartedAt: intent.submissionStartedAt,
    nextResolutionAt: intent.nextResolutionAt,
    resolutionDeadlineAt: intent.resolutionDeadlineAt,
    sourceRunId: intent.sourceRunId,
    sourceRunAttempt: intent.sourceRunAttempt,
    authorizationId: intent.authorizationId,
    executionId: intent.executionId,
    terminalReason:
      intent.terminalReason === null
        ? null
        : intentTerminalReasonToPrisma(intent.terminalReason),
    admissionState: admissionStateToPrisma(intent.admission.state),
    admissionChangedLines: intent.admission.changedLines,
    admissionMaxChangedLines: intent.admission.maxChangedLines,
    admissionPolicySnapshotId: intent.admission.policySnapshotId,
    admissionDecisionHash: intent.admission.decisionHash,
    admissionCheckedAt: intent.admission.checkedAt,
    rerunPredecessorRequestId: intent.rerunPredecessorRequestId,
    supersededByRequestId: intent.supersededByRequestId,
    updatedAt: intent.updatedAt,
  };
}

async function updateIntent(
  transaction: Transaction,
  current: ReviewRequestedIntent,
  next: ReviewRequestedIntent,
): Promise<void> {
  const result = await transaction.reviewRequestedIntent.updateMany({
    where: { requestId: current.requestId, version: current.version },
    data: mutableIntentData(next),
  });
  if (result.count !== 1) throw new ConcurrentIntentMutationError();
}

function scopeWhere(scope: ReviewExecutionScope) {
  return {
    workspaceId: scope.workspaceId,
    repositoryConnectionId: scope.repositoryConnectionId,
    scmRepositoryIdentityId: scope.scmRepositoryIdentityId,
    pullRequestNumber: scope.pullRequestNumber,
  };
}

async function lockScope(
  transaction: Transaction,
  scope: ReviewExecutionScope,
): Promise<void> {
  const lockKey = JSON.stringify([
    scope.workspaceId,
    scope.repositoryConnectionId,
    scope.scmRepositoryIdentityId,
    scope.pullRequestNumber,
  ]);
  await transaction.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`,
  );
}

async function lockIntent(
  transaction: Transaction,
  requestId: string,
): Promise<void> {
  await transaction.$queryRaw(
    Prisma.sql`SELECT "requestId" FROM "ReviewRequestedIntent" WHERE "requestId" = ${requestId} FOR UPDATE`,
  );
}

async function nextClaimFencingToken(
  transaction: Transaction,
): Promise<bigint> {
  const [row] = await transaction.$queryRaw<Array<{ value: bigint }>>(
    Prisma.sql`SELECT nextval('"ReviewRequestedIntent_claimFencingToken_seq"') AS value`,
  );
  if (row === undefined) throw new Error("review_requested_fence_unavailable");
  return row.value;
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

function assertLimit(limit: number): void {
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 1_000) {
    throw new Error("review_requested_invalid_limit");
  }
}

function isConcurrencyError(error: unknown): boolean {
  return (
    (error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002") ||
    isTransactionConflictError(error)
  );
}

function isRetryableIntentTransactionConflict(error: unknown): boolean {
  return (
    isUniqueConstraintError(error) || isRetryableTransactionConflictError(error)
  );
}

function isRetryableRecordDispatchConflict(error: unknown): boolean {
  return isRetryableTransactionConflictError(error);
}

function pauseBeforeDispatchTransactionRetry(): Promise<void> {
  return new Promise((resolve) =>
    setTimeout(resolve, 10 + Math.floor(Math.random() * 20)),
  );
}

class ConcurrentIntentMutationError extends Error {}

/** Another request of the pull request that has not reached its own run yet. */
async function hasCompetingPreAdmission(
  transaction: Transaction,
  intent: ReviewRequestedIntent,
): Promise<boolean> {
  const competitor = await transaction.reviewRequestedIntent.findFirst({
    where: {
      ...scopeWhere(intent),
      requestId: { not: intent.requestId },
      state: {
        in: [
          intentStateToPrisma(ReviewRequestedIntentState.PendingDispatch),
          intentStateToPrisma(ReviewRequestedIntentState.Dispatching),
          intentStateToPrisma(ReviewRequestedIntentState.ReconcilingDispatch),
          intentStateToPrisma(ReviewRequestedIntentState.AwaitingAuthorization),
        ],
      },
    },
    select: { requestId: true },
  });
  return competitor !== null;
}

/** One status per request and kind; a later extension adds nothing new. */
async function enqueueStartNotice(
  transaction: Transaction,
  intent: ReviewRequestedIntent,
): Promise<void> {
  const event = reviewRequestedStartNoticeEvent(intent);
  if (event)
    await transaction.outboxEvent.createMany({
      data: [event],
      skipDuplicates: true,
    });
}

async function enqueueDispatchCleanup(
  transaction: Transaction,
  intent: ReviewRequestedIntent,
): Promise<void> {
  const event = reviewRequestedDispatchCleanupEvent(intent);
  if (event) await transaction.outboxEvent.create({ data: event });
}
