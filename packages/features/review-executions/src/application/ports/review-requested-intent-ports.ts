import type {
  ReviewExecutionScope,
  ReviewRevision,
} from "../../domain/review-execution";
import type {
  ReviewRequestAdmissionState,
  ReviewRequestedIntent,
  ReviewRequestedIntentCandidate,
  ReviewRequestedIntentState,
  ReviewRequestedIntentTerminalReason,
} from "../../domain/review-requested-intent";
import type { ReviewRequestedRerunIntentCandidate } from "../../domain/review-requested-rerun";

export enum ReviewRequestedRegisterStatus {
  Registered = "registered",
  Restored = "restored",
  IdempotencyConflict = "idempotency_conflict",
}

export enum ReviewRequestedRerunEnsureStatus {
  Created = "created",
  Restored = "restored",
  MissingPredecessor = "missing_predecessor",
  Conflict = "conflict",
}

export enum ReviewRequestedClaimStatus {
  Claimed = "claimed",
  Restored = "restored",
  PreparationExpired = "preparation_expired",
  Busy = "busy",
  Missing = "missing",
  StaleClaim = "stale_claim",
  SchedulingUnavailable = "scheduling_unavailable",
}

export enum ReviewRequestedTransitionStatus {
  Applied = "applied",
  Restored = "restored",
  StaleClaim = "stale_claim",
  Conflict = "conflict",
  Missing = "missing",
}

export enum ReviewRequestedDispatchRunStatus {
  Pending = "pending",
  /** Completed with a retryable conclusion while the PR revision is unchanged. */
  TerminalCurrentRevision = "terminal_current_revision",
  TerminalStaleRevision = "terminal_stale_revision",
  /**
   * Completed in a way that a fresh dispatch cannot fix, e.g. the run was
   * cancelled by an operator or skipped. The request stops without a successor.
   */
  TerminalNotRetryable = "terminal_not_retryable",
}

export enum ReviewRequestedDispatchSubmissionStatus {
  Accepted = "accepted",
  DefinitelyNoEffect = "definitely_no_effect",
}

export enum ReviewRequestedDispatchLookupStatus {
  Found = "found",
  Absent = "absent",
  Inconclusive = "inconclusive",
}

export type RegisterReviewRequestedIntentCommand = {
  readonly candidate: ReviewRequestedIntentCandidate;
};

export type EnsureReviewRequestedRerunIntentCommand = {
  readonly candidate: ReviewRequestedRerunIntentCandidate;
};

export type ClaimReviewRequestedIntentCommand = {
  readonly requestId: string;
  readonly claimId: string;
  readonly ownerIdHash: string;
  readonly now: Date;
  readonly claimUntil: Date;
};

export type ReviewRequestedClaimTerm = {
  readonly requestId: string;
  readonly claimId: string;
  readonly ownerIdHash: string;
  readonly fencingToken: bigint;
};

export type BeginReviewRequestedSubmissionCommand = ReviewRequestedClaimTerm & {
  readonly now: Date;
  readonly nextResolutionAt: Date;
  readonly resolutionDeadlineAt: Date;
};

/** A known stale revision is different from an unavailable GitHub response. */
export class ReviewRequestedStaleRevisionError extends Error {
  constructor() {
    super("review_requested_dispatch_revision_changed");
    this.name = "ReviewRequestedStaleRevisionError";
  }
}

export type ResolveReviewRequestedPreparationCommand =
  ReviewRequestedClaimTerm & {
    readonly expectedVersion: bigint;
    readonly now: Date;
  };

export type RecordReviewRequestedDispatchCommand = ReviewRequestedClaimTerm & {
  readonly sourceRunId: string;
  readonly sourceRunAttempt: string;
  readonly now: Date;
  readonly nextResolutionAt: Date;
  readonly resolutionDeadlineAt: Date;
};

export type LinkReviewRequestedAdmissionCommand = {
  readonly requestId: string;
  readonly sourceRunId: string;
  readonly sourceRunAttempt: string;
  readonly authorizationId: string;
  readonly executionId: string;
  readonly revision: ReviewRevision;
  readonly now: Date;
};

export type RecordReviewRequestedAdmissionDecisionCommand = {
  readonly requestId: string;
  readonly expectedVersion: bigint;
  readonly changedLines: number;
  readonly maxChangedLines: number;
  readonly policySnapshotId: string;
  readonly decisionHash: string;
  readonly verdict:
    | ReviewRequestAdmissionState.Admitted
    | ReviewRequestAdmissionState.Rejected;
  readonly now: Date;
};

export type CancelReviewRequestedPreAdmissionCommand = ReviewExecutionScope & {
  readonly now: Date;
};

export type RecoverReviewRequestedDispatchCommand = {
  readonly requestId: string;
  readonly expectedVersion: bigint;
  readonly sourceRunId: string | null;
  readonly sourceRunAttempt: string | null;
  readonly now: Date;
  readonly terminalReason: ReviewRequestedIntentTerminalReason | null;
  readonly successorCandidate: ReviewRequestedIntentCandidate | null;
};

export type DeferReviewRequestedResolutionCommand = {
  readonly requestId: string;
  readonly expectedVersion: bigint;
  readonly expectedState:
    | ReviewRequestedIntentState.ReconcilingDispatch
    | ReviewRequestedIntentState.AwaitingAuthorization;
  readonly now: Date;
  readonly nextResolutionAt: Date;
};

export type ExtendReviewRequestedQueuedRunWaitCommand = {
  readonly requestId: string;
  readonly expectedVersion: bigint;
  readonly now: Date;
  /** Added to the current deadline, capped by the queued-wait limit. */
  readonly windowMs: number;
  readonly nextResolutionAt: Date;
};

export type ReviewRequestedSourceRunIdentity = ReviewExecutionScope & {
  readonly sourceRunId: string;
  readonly sourceRunAttempt: string;
};

export interface ReviewRequestedDispatchCleanupTargetPort {
  bindCleanupRunTarget(command: {
    readonly requestId: string;
    readonly expectedVersion: bigint;
    readonly sourceRunId: string;
    readonly sourceRunAttempt: string;
  }): Promise<{
    readonly status: ReviewRequestedTransitionStatus;
    readonly intent?: ReviewRequestedIntent | undefined;
  }>;
}

export interface ReviewRequestedNewerRequestQueryPort {
  /**
   * Whether the pull request got another review request at or after this one,
   * other than events that joined this request's run.
   */
  hasNewerRequestInScope(intent: ReviewRequestedIntent): Promise<boolean>;
}

export interface ReviewRequestedIntentQueryPort {
  findByRequestId(requestId: string): Promise<ReviewRequestedIntent | null>;
  findByDeliveryIdentity(
    deliveryIdentityHash: string,
  ): Promise<ReviewRequestedIntent | null>;
  findPendingByScope(
    scope: ReviewExecutionScope,
  ): Promise<ReviewRequestedIntent | null>;
  findBySourceRunIdentity(
    identity: ReviewRequestedSourceRunIdentity,
  ): Promise<ReviewRequestedIntent | null>;
  findByRepositorySourceRunIdentity(input: {
    readonly repositoryConnectionId: string;
    readonly sourceRunId: string;
    readonly sourceRunAttempt: string;
  }): Promise<ReviewRequestedIntent | null>;
  listByRepositorySourceRunId(input: {
    readonly repositoryConnectionId: string;
    readonly sourceRunId: string;
  }): Promise<readonly ReviewRequestedIntent[]>;
  listDue(input: {
    readonly now: Date;
    readonly limit: number;
    readonly excludeRequestIds?: readonly string[];
    readonly excludeAlwaysRequestIds?: readonly string[];
  }): Promise<readonly ReviewRequestedIntent[]>;
  listDueForResolution(input: {
    readonly now: Date;
    readonly limit: number;
  }): Promise<readonly ReviewRequestedIntent[]>;
}

export interface ReviewRequestedIntentCommandPort {
  registerIntent(command: RegisterReviewRequestedIntentCommand): Promise<{
    readonly status: ReviewRequestedRegisterStatus;
    readonly intent: ReviewRequestedIntent;
  }>;
  ensureRerunIntent(command: EnsureReviewRequestedRerunIntentCommand): Promise<{
    readonly status: ReviewRequestedRerunEnsureStatus;
    readonly intent?: ReviewRequestedIntent | undefined;
  }>;
  claimIntent(command: ClaimReviewRequestedIntentCommand): Promise<{
    readonly status: ReviewRequestedClaimStatus;
    readonly intent?: ReviewRequestedIntent | undefined;
  }>;
  beginSubmission(command: BeginReviewRequestedSubmissionCommand): Promise<{
    readonly status: ReviewRequestedTransitionStatus;
    readonly intent?: ReviewRequestedIntent | undefined;
  }>;
  resolvePreparation(
    command: ResolveReviewRequestedPreparationCommand,
  ): Promise<{
    readonly status: ReviewRequestedTransitionStatus;
    readonly intent?: ReviewRequestedIntent | undefined;
  }>;
  recordDispatch(command: RecordReviewRequestedDispatchCommand): Promise<{
    readonly status: ReviewRequestedTransitionStatus;
    readonly intent?: ReviewRequestedIntent | undefined;
  }>;
  linkAdmission(command: LinkReviewRequestedAdmissionCommand): Promise<{
    readonly status: ReviewRequestedTransitionStatus;
    readonly intent?: ReviewRequestedIntent | undefined;
  }>;
  recordAdmissionDecision(
    command: RecordReviewRequestedAdmissionDecisionCommand,
  ): Promise<{
    readonly status: ReviewRequestedTransitionStatus;
    readonly intent?: ReviewRequestedIntent | undefined;
  }>;
  cancelPreAdmission(
    command: CancelReviewRequestedPreAdmissionCommand,
  ): Promise<{ readonly cancelled: number }>;
  recoverDispatch(command: RecoverReviewRequestedDispatchCommand): Promise<{
    readonly status: ReviewRequestedTransitionStatus;
    readonly intent?: ReviewRequestedIntent | undefined;
  }>;
  deferResolution(command: DeferReviewRequestedResolutionCommand): Promise<{
    readonly status: ReviewRequestedTransitionStatus;
    readonly intent?: ReviewRequestedIntent | undefined;
  }>;
  extendQueuedRunWait(
    command: ExtendReviewRequestedQueuedRunWaitCommand,
  ): Promise<{
    readonly status: ReviewRequestedTransitionStatus;
    readonly intent?: ReviewRequestedIntent | undefined;
  }>;
}

export interface ReviewRequestedIntentPrunerPort {
  pruneRetainedIntents(input: { readonly limit: number }): Promise<number>;
}

export type ReviewRequestedDispatchSubmissionResult =
  | {
      readonly status: ReviewRequestedDispatchSubmissionStatus.Accepted;
      readonly sourceRunId: string;
      readonly sourceRunAttempt: string;
    }
  | {
      readonly status: ReviewRequestedDispatchSubmissionStatus.DefinitelyNoEffect;
    };

export interface ReviewRequestedPreparedDispatchPort {
  /** The only potentially effect-bearing call on a fully prepared dispatch. */
  submit(
    signal?: AbortSignal,
  ): Promise<ReviewRequestedDispatchSubmissionResult>;
}

/** GitHub facts about a dispatched run that no run has authorized yet. */
export type ReviewRequestedRunnerWaitInspection = Readonly<{
  /** The run attempt is not completed and every job is queued without a runner. */
  waitingForRunner: boolean;
  /** No job of the run attempt was ever given a runner or started a step. */
  neverStarted: boolean;
  /** The pull request is open and its head and base equal the request revision. */
  revisionCurrent: boolean;
}>;

export interface ReviewRequestedDispatchGatewayPort {
  /** Maximum time to observe provider preparation, capped by the claim. */
  readonly preparationWaitMs?: number | undefined;
  /** Resolve repository, credentials, and transport before durable submission. */
  prepare(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }): Promise<ReviewRequestedPreparedDispatchPort>;
  findByRequestIdentity(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }): Promise<
    | {
        readonly status: ReviewRequestedDispatchLookupStatus.Found;
        readonly sourceRunId: string;
        readonly sourceRunAttempt: string;
      }
    | {
        readonly status:
          | ReviewRequestedDispatchLookupStatus.Absent
          | ReviewRequestedDispatchLookupStatus.Inconclusive;
      }
  >;
  inspectKnownRun(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }): Promise<{
    readonly status: ReviewRequestedDispatchRunStatus;
  }>;
  /** Throws when GitHub does not answer plainly; callers then do not wait longer. */
  inspectRunnerWait(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }): Promise<ReviewRequestedRunnerWaitInspection>;
  cancelKnownRun(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }): Promise<void>;
}
