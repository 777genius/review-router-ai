import {
  BeginReviewPublicationOperationStatus,
  ClaimReviewPublicationStatus,
  ReviewPublicationGateRejectedError,
  ReviewPublicationGateRejectionReason,
  type ReviewPublicationAttemptView,
  type ReviewPublicationGatewayObject,
} from "../ports/review-publication-ports";
import {
  ReviewPublicationAttemptState,
  assertIdentifier,
  ReviewPublicationExternalEffectKind,
  ReviewPublicationKind,
  ReviewPublicationTerminalOutcome,
  hasEveryRequiredCanonicalReceipt,
  isOptionalPrDescriptionOperation,
  type ReviewPublicationClaimTerm,
  type ReviewPublicationOperation,
  type ReviewPublicationOperationCapabilityFacts,
} from "../../domain/review-publication-attempt";
import {
  GITLAB_DIFF_VERSION_CHANGED,
  GITLAB_PUBLICATION_FRESHNESS_CHANGED,
  ReviewV2PublicationEffectGateDecision,
  ReviewV2PublicationExecutionStatus,
  ReviewV2ScmCredentialPurpose,
  ReviewV2ScmInventoryReadError,
  ReviewV2ScmMutationError,
  ReviewV2ScmMutationFailureOutcome,
  ReviewV2ScmProvider,
  type ReviewV2PublicationExecutionCommand,
  type ReviewV2PublicationExecutionResult,
  type ReviewV2PublicationExecutorDependencies,
  type ReviewV2PublicationExecutorPolicy,
  type ReviewV2ScmGatewaySession,
} from "../ports/review-publication-execution-ports";
import {
  reconstructLatestOperationCapability,
  latestProvenNoEffectAttempt,
  noEffectSafeCode,
  capabilityBelongsToClaim,
  mergeGatewayObjects,
  validateGatewayObject,
  hasCurrentOperationObject,
  inspectTerminal,
  requireOperation,
  currentClaim,
  mayHaveExternalEffect,
  reconciliationRiskOperations,
  mapBeginFailure,
  retryable,
  busy,
  manual,
  assertPolicy,
  assertCommand,
} from "../services/review-publication-execution-state";
import {
  buildClaimCommand,
  buildBeginCommand,
} from "../services/review-publication-execution-commands";
import { PublicationExecutionAuthority } from "../services/publication-execution-authority";
import { PublicationOperationSettlement } from "../services/publication-operation-settlement";
import {
  ReconcileReviewPublicationOperation,
  closePublicationGatewaySession,
} from "./reconcile-review-publication-operation";

type AcquiredClaim = {
  readonly claim: ReviewPublicationClaimTerm;
};

export class ExecuteReviewV2PublicationOperation {
  private readonly settlement: PublicationOperationSettlement;
  private readonly authority: PublicationExecutionAuthority;
  private readonly reconciliation: ReconcileReviewPublicationOperation;
  /** Last publication whose live facts were current when an operation settled. */
  private lastSettled: {
    readonly publicationAttemptId: string;
    readonly checkedAt: number;
  } | null = null;

  constructor(
    private readonly dependencies: ReviewV2PublicationExecutorDependencies,
    private readonly policy: ReviewV2PublicationExecutorPolicy,
  ) {
    assertPolicy(policy);
    this.settlement = new PublicationOperationSettlement({
      attempts: dependencies.attempts,
      application: {
        recordEffect: (command) =>
          dependencies.application.recordEffect(command),
        proveNoEffect: (command) =>
          dependencies.application.proveNoEffect(command),
        completeOperation: (command) =>
          dependencies.application.completeOperation(command),
        terminalizeUnknown: (command) =>
          dependencies.application.terminalizeUnknown(command),
      },
      clock: dependencies.clock,
      digestUtf8: dependencies.digestUtf8,
    });
    this.authority = new PublicationExecutionAuthority(
      {
        freshness: dependencies.freshness,
        effectGate: dependencies.effectGate,
        renewClaim: (command) => dependencies.application.renewClaim(command),
      },
      {
        claimDurationMs: policy.claimDurationMs,
        minimumMutationLeaseMs: policy.minimumMutationLeaseMs,
      },
    );
    this.reconciliation = new ReconcileReviewPublicationOperation(
      {
        attempts: dependencies.attempts,
        freshness: dependencies.freshness,
        compensation: dependencies.compensation,
        operationCapabilities: dependencies.operationCapabilities,
        credentials: dependencies.credentials,
        clock: dependencies.clock,
      },
      this.authority,
      this.settlement,
      policy.maxMarkerPages,
    );
  }

  async execute(
    requestedCommand: ReviewV2PublicationExecutionCommand,
  ): Promise<ReviewV2PublicationExecutionResult> {
    assertCommand(requestedCommand);
    let view = await this.dependencies.attempts.findById(
      requestedCommand.publicationAttemptId,
    );
    if (!view) return manual("publication_attempt_missing");
    if (view.attempt.state === ReviewPublicationAttemptState.Terminal) {
      return (
        inspectTerminal(view, requestedCommand.publicationOperationId) ??
        manual("publication_attempt_terminal_without_operation_receipt")
      );
    }
    const requestedOperation = requireOperation(
      view,
      requestedCommand.publicationOperationId,
    );
    if (
      isOptionalPrDescriptionOperation(requestedOperation) &&
      !hasEveryRequiredCanonicalReceipt({
        operations: view.attempt.operations,
        receipts: view.receipts,
      })
    ) {
      return retryable("pr_description_awaiting_required_publication");
    }
    const riskOperations = reconciliationRiskOperations(
      view,
      requestedOperation,
    );
    const requestedOperationHasRisk = riskOperations.some(
      (candidate) =>
        candidate.publicationOperationId ===
        requestedOperation.publicationOperationId,
    );
    let operationSelectedForReconciliation: ReviewPublicationOperation | null =
      requestedOperationHasRisk ? requestedOperation : null;
    if (
      !requestedOperationHasRisk &&
      riskOperations.length > 0 &&
      !this.settledJustNow(requestedCommand)
    ) {
      const routingFreshness = await this.authority.readFreshness(
        requestedCommand.provider,
        view.attempt.permit,
      );
      if (routingFreshness.status === "changed") {
        operationSelectedForReconciliation = riskOperations[0] ?? null;
      }
    }
    const operationForExecution =
      operationSelectedForReconciliation ?? requestedOperation;
    const reconcilingAggregateSibling =
      operationForExecution.publicationOperationId !==
      requestedOperation.publicationOperationId;
    const command: ReviewV2PublicationExecutionCommand = {
      ...requestedCommand,
      publicationOperationId: operationForExecution.publicationOperationId,
    };
    if (!reconcilingAggregateSibling) {
      const initial = inspectTerminal(view, command.publicationOperationId);
      if (initial) return initial;
    }
    let operation = operationForExecution;
    const pendingNoEffectProof = latestProvenNoEffectAttempt(view, operation);
    const potentialEffect = mayHaveExternalEffect(view, operation);
    const claimResult = await this.acquireClaim({
      command,
      view,
      operation,
      reconciliationOnly: potentialEffect || pendingNoEffectProof !== undefined,
    });
    if ("result" in claimResult) return claimResult.result;
    let claim = claimResult.claim;

    view = await this.dependencies.attempts.findById(
      command.publicationAttemptId,
    );
    if (!view) return manual("publication_attempt_disappeared");
    if (!reconcilingAggregateSibling) {
      const afterClaim = inspectTerminal(view, command.publicationOperationId);
      if (afterClaim) return afterClaim;
    }
    operation = requireOperation(view, command.publicationOperationId);
    const persistedClaim = currentClaim(view, claim);
    if (!persistedClaim) {
      return retryable("publication_claim_changed_after_acquire");
    }
    claim = persistedClaim;

    const provenNoEffectAttempt = latestProvenNoEffectAttempt(view, operation);
    if (provenNoEffectAttempt) {
      return this.settlement.terminalizeKnownOutcome({
        command,
        operation,
        claim,
        finalOutcome: ReviewPublicationTerminalOutcome.FailedNoEffect,
        finalReason: "scm_mutation_rejected_no_effect",
        lastErrorCode: noEffectSafeCode(provenNoEffectAttempt.noEffectReason),
      });
    }

    const priorCapability = mayHaveExternalEffect(view, operation)
      ? reconstructLatestOperationCapability(view, operation)
      : null;
    let resumedCapability: ReviewPublicationOperationCapabilityFacts | null =
      null;
    if (priorCapability) {
      const reconciled = await this.reconciliation.reconcileBeforeRetry({
        command,
        view,
        operation,
        claim,
        capability: priorCapability,
      });
      if (reconciled.settled) return reconciled.result;
      claim = reconciled.claim;
      resumedCapability = capabilityBelongsToClaim(reconciled.capability, claim)
        ? reconciled.capability
        : null;
      view = await this.dependencies.attempts.findById(
        command.publicationAttemptId,
      );
      if (!view) return manual("publication_attempt_disappeared");
      operation = requireOperation(view, command.publicationOperationId);
    }

    // One live GitLab check costs several requests from a small per-minute
    // allowance. The GitLab client repeats the full check right before every
    // write, and the begin gate still runs, so the reads in between add nothing.
    // A possible earlier write keeps every check.
    const clientChecksBeforeWrite =
      command.provider === ReviewV2ScmProvider.GitLab && !potentialEffect;
    const beforeBegin = clientChecksBeforeWrite
      ? null
      : await this.authority.readFreshness(
          command.provider,
          view.attempt.permit,
        );
    if (beforeBegin && beforeBegin.status !== "current") {
      if (potentialEffect) {
        return this.settlement.terminalizeOrRetry({
          command,
          view,
          operation,
          claim,
          finalReason: "freshness_changed_after_possible_effect",
          lastErrorCode: beforeBegin.safeReason,
        });
      }
      return beforeBegin.status === "unavailable"
        ? retryable(beforeBegin.safeReason)
        : this.settlement.terminalizeKnownOutcome({
            command,
            operation,
            claim,
            finalOutcome: ReviewPublicationTerminalOutcome.SupersededNoEffect,
            finalReason: "publication_live_facts_superseded",
            lastErrorCode: beforeBegin.safeReason,
          });
    }
    if (this.dependencies.clock.now() >= operation.reconcileUntil) {
      return potentialEffect
        ? this.settlement.terminalizeOrRetry({
            command,
            view,
            operation,
            claim,
            finalReason: "reconciliation_window_exhausted",
            lastErrorCode: "publication_retry_window_exhausted",
          })
        : this.settlement.terminalizeKnownOutcome({
            command,
            operation,
            claim,
            finalOutcome: ReviewPublicationTerminalOutcome.FailedNoEffect,
            finalReason: "publication_operation_window_exhausted",
            lastErrorCode: "publication_operation_window_exhausted",
          });
    }

    const signingKeyId =
      await this.dependencies.capabilityIdentity.activeSigningKeyId();
    assertIdentifier(signingKeyId, "publication_capability_key_invalid");
    let begunHere = false;
    let begun: {
      readonly attempt: ReviewPublicationAttemptView["attempt"];
      readonly operation: ReviewPublicationOperation;
      readonly capability: ReviewPublicationOperationCapabilityFacts;
    };
    if (resumedCapability) {
      begun = {
        attempt: view.attempt,
        operation,
        capability: resumedCapability,
      };
    } else {
      const beginCommand = buildBeginCommand(this.dependencies.digestUtf8, {
        view,
        operation,
        claim,
        signingKeyId,
      });
      let beginResult;
      try {
        beginResult =
          await this.dependencies.application.beginOperation(beginCommand);
      } catch (error) {
        if (potentialEffect) {
          return this.settlement.terminalizeKnownAmbiguity({
            command,
            operation,
            claim,
            finalReason: "publication_begin_failed_after_possible_effect",
            lastErrorCode: "publication_begin_gate_rejected",
          });
        }
        if (
          !(error instanceof ReviewPublicationGateRejectedError) ||
          error.reason ===
            ReviewPublicationGateRejectionReason.PublicationFactsUnavailable
        ) {
          // The begin may already have committed. Keep its durable identity
          // available for reconciliation without inferring a no-effect outcome.
          return retryable("publication_begin_unavailable");
        }
        return this.settlement.terminalizeKnownOutcome({
          command,
          operation,
          claim,
          finalOutcome: ReviewPublicationTerminalOutcome.SupersededNoEffect,
          finalReason: "publication_begin_gate_rejected",
          lastErrorCode: "publication_begin_gate_rejected",
        });
      }
      if (
        beginResult.status !== BeginReviewPublicationOperationStatus.Begun &&
        beginResult.status !== BeginReviewPublicationOperationStatus.Restored
      ) {
        return mapBeginFailure(beginResult.status);
      }
      begunHere =
        beginResult.status === BeginReviewPublicationOperationStatus.Begun;
      begun = {
        attempt: beginResult.attempt,
        operation: beginResult.operation,
        capability: beginResult.capability,
      };
    }

    const capability = begun.capability;
    // GitLab discussions cannot be replayed after an uncertain write. An attempt
    // begun here that stops before its write must say so durably, or the next run
    // would treat it as a possible write and never publish.
    const stopBeforeWrite = async (
      result: ReviewV2PublicationExecutionResult,
    ): Promise<ReviewV2PublicationExecutionResult> =>
      begunHere &&
      !potentialEffect &&
      result.status === ReviewV2PublicationExecutionStatus.Retryable &&
      isUnreplayableGitLabWrite(command.provider, begun.operation)
        ? this.settlement.releaseBeforeWrite({
            capability,
            safeReason: result.safeReason,
          })
        : result;
    const credentialLease = await this.authority.renewForMutation(
      command,
      claim,
    );
    if ("result" in credentialLease)
      return stopBeforeWrite(credentialLease.result);
    claim = credentialLease.claim;
    const credentialFreshness = clientChecksBeforeWrite
      ? null
      : await this.authority.readFreshness(
          command.provider,
          begun.attempt.permit,
        );
    if (credentialFreshness && credentialFreshness.status !== "current") {
      if (potentialEffect) {
        return this.settlement.terminalizeKnownAmbiguity({
          command,
          operation: begun.operation,
          claim,
          finalReason: "credential_freshness_changed_after_possible_effect",
          lastErrorCode: credentialFreshness.safeReason,
        });
      }
      return credentialFreshness.status === "unavailable"
        ? stopBeforeWrite(retryable(credentialFreshness.safeReason))
        : this.settlement.terminalizeKnownOutcome({
            command,
            operation: begun.operation,
            claim,
            finalOutcome: ReviewPublicationTerminalOutcome.SupersededNoEffect,
            finalReason: "publication_live_facts_superseded",
            lastErrorCode: credentialFreshness.safeReason,
          });
    }
    let signedCapability;
    try {
      signedCapability = await this.dependencies.operationCapabilities.issue({
        permit: begun.attempt.permit,
        operation: begun.operation,
        capability,
        claim,
      });
    } catch {
      return stopBeforeWrite(
        retryable("publication_operation_capability_unavailable"),
      );
    }
    let mutationSession: ReviewV2ScmGatewaySession;
    try {
      mutationSession = await this.dependencies.credentials.acquire({
        provider: command.provider,
        purpose: ReviewV2ScmCredentialPurpose.Mutate,
        permit: begun.attempt.permit,
        operation: begun.operation,
        capability,
        claim,
        signedCapability,
      });
    } catch {
      return stopBeforeWrite(
        retryable("publication_mutation_credential_unavailable"),
      );
    }
    try {
      if (mutationSession.purpose !== ReviewV2ScmCredentialPurpose.Mutate) {
        return manual("publication_mutation_credential_scope_invalid");
      }
      let inventory: readonly ReviewPublicationGatewayObject[];
      try {
        inventory = await this.reconciliation.loadInventory(
          mutationSession.gateway,
          begun.operation,
        );
      } catch (error) {
        // A throttled or interrupted GitLab read is not a conflict. A refusal or
        // an invalid inventory still needs a person.
        return isUnreplayableGitLabWrite(command.provider, begun.operation) &&
          error instanceof ReviewV2ScmInventoryReadError &&
          error.retryable
          ? stopBeforeWrite(
              retryable("publication_marker_inventory_unavailable"),
            )
          : manual("publication_marker_inventory_invalid");
      }
      if (hasCurrentOperationObject(inventory, begun.operation)) {
        return this.reconciliation.settleInventory({
          command,
          operation: begun.operation,
          claim,
          capability,
          gateway: mutationSession.gateway,
          inventory,
          effectKind: ReviewPublicationExternalEffectKind.MarkerReconciled,
        });
      }

      if (
        potentialEffect &&
        (begun.operation.publicationKind ===
          ReviewPublicationKind.PrDescription ||
          begun.operation.publicationKind ===
            ReviewPublicationKind.ThreadReply ||
          isUnreplayableGitLabWrite(command.provider, begun.operation))
      ) {
        const gitlabUnknown =
          command.provider === ReviewV2ScmProvider.GitLab &&
          begun.operation.publicationKind !== ReviewPublicationKind.ThreadReply;
        return this.settlement.terminalizeKnownAmbiguity({
          command,
          operation: begun.operation,
          claim,
          finalReason: gitlabUnknown
            ? "gitlab_discussion_prior_write_unreconciled"
            : begun.operation.publicationKind ===
                ReviewPublicationKind.ThreadReply
              ? "verified_reply_prior_write_unreconciled"
              : "pr_description_prior_write_unreconciled",
          lastErrorCode: gitlabUnknown
            ? "gitlab_discussion_write_outcome_unknown"
            : begun.operation.publicationKind ===
                ReviewPublicationKind.ThreadReply
              ? "verified_reply_write_outcome_unknown"
              : "pr_description_write_outcome_unknown",
        });
      }

      const replacement =
        await this.reconciliation.removeStalePendingReviewBeforeMutation({
          command,
          operation: begun.operation,
          permit: begun.attempt.permit,
          claim,
          gateway: mutationSession.gateway,
          inventory,
          priorEffectMayExist: potentialEffect,
        });
      if ("result" in replacement) return replacement.result;
      claim = replacement.claim;
      inventory = replacement.inventory;
      const cleanupMayHaveExternalEffect =
        replacement.cleanupMayHaveExternalEffect;
      const priorEffectMayExist =
        potentialEffect || cleanupMayHaveExternalEffect;
      if (hasCurrentOperationObject(inventory, begun.operation)) {
        return this.reconciliation.settleInventory({
          command,
          operation: begun.operation,
          claim,
          capability,
          gateway: mutationSession.gateway,
          inventory,
          effectKind: ReviewPublicationExternalEffectKind.MarkerReconciled,
        });
      }
      if (
        begun.operation.publicationKind ===
          ReviewPublicationKind.PendingReviewCreate &&
        inventory.length > 0
      ) {
        return retryable("publication_pending_review_replacement_raced");
      }

      let applied: ReviewPublicationGatewayObject;
      const mutationLease = await this.authority.renewForMutation(
        command,
        claim,
      );
      if ("result" in mutationLease)
        return stopBeforeWrite(mutationLease.result);
      claim = mutationLease.claim;
      const immediatelyBeforeMutation = clientChecksBeforeWrite
        ? null
        : await this.authority.readFreshness(
            command.provider,
            begun.attempt.permit,
          );
      if (
        immediatelyBeforeMutation &&
        immediatelyBeforeMutation.status !== "current"
      ) {
        if (priorEffectMayExist) {
          return this.settlement.terminalizeKnownAmbiguity({
            command,
            operation: begun.operation,
            claim,
            finalReason: "pending_review_replacement_freshness_changed",
            lastErrorCode: immediatelyBeforeMutation.safeReason,
          });
        }
        return immediatelyBeforeMutation.status === "unavailable"
          ? stopBeforeWrite(retryable(immediatelyBeforeMutation.safeReason))
          : this.settlement.terminalizeKnownOutcome({
              command,
              operation: begun.operation,
              claim,
              finalOutcome: ReviewPublicationTerminalOutcome.SupersededNoEffect,
              finalReason: "publication_live_facts_superseded",
              lastErrorCode: immediatelyBeforeMutation.safeReason,
            });
      }
      const finalMutationLease = await this.authority.renewForMutation(
        command,
        claim,
      );
      if ("result" in finalMutationLease)
        return stopBeforeWrite(finalMutationLease.result);
      claim = finalMutationLease.claim;
      const effectDecision = await this.authority.authorizeEffect(
        command.provider,
        begun.attempt.permit,
        begun.operation,
      );
      if (
        effectDecision === ReviewV2PublicationEffectGateDecision.Unavailable
      ) {
        return stopBeforeWrite(
          retryable("publication_effect_gate_unavailable"),
        );
      }
      if (effectDecision === ReviewV2PublicationEffectGateDecision.Disabled) {
        if (priorEffectMayExist) {
          return this.settlement.terminalizeKnownAmbiguity({
            command,
            operation: begun.operation,
            claim,
            finalReason: "pending_review_replacement_effect_gate_disabled",
            lastErrorCode: "publication_effect_gate_disabled",
          });
        }
        return this.settlement.terminalizeKnownOutcome({
          command,
          operation: begun.operation,
          claim,
          finalOutcome: ReviewPublicationTerminalOutcome.FailedNoEffect,
          finalReason: "publication_effect_gate_disabled",
          lastErrorCode: "publication_effect_gate_disabled",
          noEffectCapability: capability,
        });
      }
      try {
        applied = await mutationSession.gateway.applyOperation({
          operation: begun.operation,
          capability,
        });
      } catch (error) {
        if (
          error instanceof ReviewV2ScmMutationError &&
          error.outcome ===
            ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect &&
          !priorEffectMayExist
        ) {
          if (supersededBeforeWrite.has(error.safeCode))
            return this.settlement.terminalizeKnownOutcome({
              command,
              operation: begun.operation,
              claim,
              finalOutcome: ReviewPublicationTerminalOutcome.SupersededNoEffect,
              finalReason: "publication_live_facts_superseded",
              lastErrorCode: error.safeCode,
              noEffectCapability: capability,
            });
          if (error.retryable)
            return stopBeforeWrite(retryable(error.safeCode));
        }
        return this.reconciliation.reconcileAfterMutationFailure({
          command,
          operation: begun.operation,
          claim,
          capability,
          gateway: mutationSession.gateway,
          error,
          priorEffectMayExist,
        });
      }
      validateGatewayObject(applied, begun.operation);

      const effect = await this.settlement.recordOrRestoreEffect({
        operation: begun.operation,
        capability,
        object: applied,
        effectKind: ReviewPublicationExternalEffectKind.MutationAcknowledged,
      });
      if (!effect) {
        return this.settlement.terminalizeKnownAmbiguity({
          command,
          operation: begun.operation,
          claim,
          finalReason: "acknowledged_effect_record_failed",
          lastErrorCode: "effect_record_failed",
        });
      }

      // For GitLab the settlement below makes this check once, after the readback.
      const afterMutation =
        command.provider === ReviewV2ScmProvider.GitLab
          ? null
          : await this.authority.readFreshness(
              command.provider,
              begun.attempt.permit,
            );
      let observed: readonly ReviewPublicationGatewayObject[];
      try {
        observed = await this.reconciliation.loadInventory(
          mutationSession.gateway,
          begun.operation,
        );
      } catch {
        return this.settlement.terminalizeKnownAmbiguity({
          command,
          operation: begun.operation,
          claim,
          finalReason: "post_mutation_inventory_invalid",
          lastErrorCode: "marker_inventory_invalid",
        });
      }
      const inventoryAfterMutation = mergeGatewayObjects(observed, [applied]);
      if (afterMutation && afterMutation.status !== "current") {
        return this.reconciliation.handleStaleKnownEffect({
          command,
          operation: begun.operation,
          claim,
          permit: begun.attempt.permit,
          gateway: mutationSession.gateway,
          inventory: inventoryAfterMutation,
          freshness: afterMutation,
          lastErrorCode: "post_mutation_freshness_changed",
        });
      }
      const checkedAt = this.dependencies.clock.now().getTime();
      const settled = await this.reconciliation.settleInventory({
        command,
        operation: begun.operation,
        claim,
        capability,
        gateway: mutationSession.gateway,
        inventory: inventoryAfterMutation,
        effectKind: ReviewPublicationExternalEffectKind.MutationAcknowledged,
      });
      if (settled.status === ReviewV2PublicationExecutionStatus.Completed)
        this.lastSettled = {
          publicationAttemptId: command.publicationAttemptId,
          checkedAt,
        };
      return settled;
    } finally {
      await closePublicationGatewaySession(mutationSession);
    }
  }

  /**
   * The previous operation of this GitLab publication ended with the same live
   * check. It only picks which operation goes first; the begin gate and the
   * check before the write still run.
   */
  private settledJustNow(command: ReviewV2PublicationExecutionCommand) {
    return (
      command.provider === ReviewV2ScmProvider.GitLab &&
      this.lastSettled?.publicationAttemptId === command.publicationAttemptId &&
      this.dependencies.clock.now().getTime() - this.lastSettled.checkedAt <=
        SETTLED_CHECK_REUSE_MS
    );
  }

  private async acquireClaim(input: {
    readonly command: ReviewV2PublicationExecutionCommand;
    readonly view: ReviewPublicationAttemptView;
    readonly operation: ReviewPublicationOperation;
    readonly reconciliationOnly: boolean;
  }): Promise<
    AcquiredClaim | { readonly result: ReviewV2PublicationExecutionResult }
  > {
    const now = this.dependencies.clock.now();
    const active = input.view.activeClaim;
    if (active && active.expiresAt > now) {
      if (active.ownerIdHash !== input.command.ownerIdHash) {
        return { result: busy("publication_claim_owned_elsewhere") };
      }
      return {
        claim: active,
      };
    }

    const signingKeyId =
      await this.dependencies.capabilityIdentity.activeSigningKeyId();
    assertIdentifier(signingKeyId, "publication_capability_key_invalid");
    const claimCommand = buildClaimCommand(this.dependencies.digestUtf8, {
      view: input.view,
      operation: input.operation,
      ownerIdHash: input.command.ownerIdHash,
      signingKeyId,
      now,
      claimDurationMs: this.policy.claimDurationMs,
    });
    let claimed;
    try {
      claimed = input.reconciliationOnly
        ? await this.dependencies.application.claimForReconciliation(
            claimCommand,
          )
        : await this.dependencies.application.claim(claimCommand);
    } catch {
      return {
        result: input.reconciliationOnly
          ? manual("publication_reconciliation_claim_rejected")
          : await this.settlement.terminalizeUnclaimedNoEffect({
              command: input.command,
              view: input.view,
              operation: input.operation,
              finalReason: "publication_claim_gate_rejected",
              lastErrorCode: "publication_claim_gate_rejected",
            }),
      };
    }
    if (
      claimed.status === ClaimReviewPublicationStatus.Acquired ||
      claimed.status === ClaimReviewPublicationStatus.Restored
    ) {
      return {
        claim: claimed.claim,
      };
    }
    switch (claimed.status) {
      case ClaimReviewPublicationStatus.AlreadyClaimed:
        return { result: busy("publication_claim_owned_elsewhere") };
      case ClaimReviewPublicationStatus.VersionConflict:
        return { result: retryable("publication_claim_version_conflict") };
      case ClaimReviewPublicationStatus.Terminal:
        return {
          result: manual("publication_attempt_terminal_without_receipt"),
        };
      case ClaimReviewPublicationStatus.Missing:
        return { result: manual("publication_attempt_missing") };
      case ClaimReviewPublicationStatus.RequestConflict:
        return { result: manual("publication_claim_request_conflict") };
    }
  }
}

const SETTLED_CHECK_REUSE_MS = 10_000;

/** The merge request moved on, so this review is outdated rather than failed. */
const supersededBeforeWrite: ReadonlySet<string> = new Set([
  GITLAB_PUBLICATION_FRESHNESS_CHANGED,
  GITLAB_DIFF_VERSION_CHANGED,
]);

function isUnreplayableGitLabWrite(
  provider: ReviewV2ScmProvider,
  operation: ReviewPublicationOperation,
): boolean {
  return (
    provider === ReviewV2ScmProvider.GitLab &&
    (operation.publicationKind === ReviewPublicationKind.Summary ||
      operation.publicationKind === ReviewPublicationKind.SubmittedReview ||
      operation.publicationKind === ReviewPublicationKind.ThreadReply)
  );
}
