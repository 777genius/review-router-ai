import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  RequestReviewPublicationStatus,
  ReviewPublicationCapability,
  ReviewPublicationAdjudicationEvidenceStatus,
  ReviewPublicationGateRejectedError,
  ReviewPublicationGateRejectionReason,
  CurrentReviewPublicationFact,
  ReviewPublicationEffectStrategy,
  ReviewPublicationExternalEffectKind,
  ReviewPublicationKind,
  ReviewPublicationOperationRole,
  ReviewPublicationReceiptStatus,
  ReviewPublicationTerminalOutcome,
  type ReviewPublicationGatewayObject,
  type ReviewPublicationOperationPlan,
  type ReviewPublicationPermitIdentity,
} from "../index";
import { createReviewPublicationV2Application } from "../composition/index";
import {
  InMemoryReviewPublicationRepository,
  MutableReviewPublicationClock,
  allowingReviewPublicationDecisionPorts,
} from "../testing/index";
import { ExecuteReviewV2PublicationOperation } from "../index";
import {
  ReviewV2PublicationCompensationDecision,
  ReviewV2PublicationExecutionStatus,
  ReviewV2PublicationEffectGateDecision,
  ReviewV2PublicationFreshnessReadStatus,
  ReviewV2ScmCredentialPurpose,
  ReviewV2ScmInventoryReadError,
  ReviewV2ScmMutationError,
  ReviewV2ScmMutationFailureOutcome,
  ReviewV2ScmProvider,
  type ReviewV2PublicationFreshnessRead,
} from "../index";
import type { ReviewV2ProviderPublicationClientPort } from "../index";

const initialTime = at("2026-07-23T12:00:00.000Z");
const ownerIdHash = hash("e");

describe("protocol v2 publication executor", () => {
  it.each([
    {
      claimDurationMs: 1_000,
      expectedStatus: ReviewV2PublicationExecutionStatus.Retryable,
      effects: 1,
    },
    {
      claimDurationMs: 60_000,
      expectedStatus: ReviewV2PublicationExecutionStatus.Completed,
      effects: 2,
    },
  ])(
    "honors sibling freshness with a $claimDurationMs ms claim",
    async ({ claimDurationMs, expectedStatus, effects }) => {
      const fixture = await createFixture({
        claimDurationMs,
        operations: independentOperationPlans(),
      });
      expect(await fixture.executor.execute(executionCommand())).toMatchObject({
        status: ReviewV2PublicationExecutionStatus.Completed,
      });
      const first = await fixture.repository.findById("publication-1");
      expect(first?.activeClaim?.expiresAt.getTime()).toBe(
        initialTime.getTime() + claimDurationMs,
      );
      expect(first?.receipts).toHaveLength(1);
      expect(first?.attempt.state).toBe("publishing");
      const claim = vi.spyOn(fixture.application, "claim");
      const begin = vi.spyOn(fixture.application, "beginOperation");
      const renew = vi.spyOn(fixture.application, "renewClaim");

      fixture.clock.set(new Date(initialTime.getTime() + 900));
      fixture.gateway.pages = [{ objects: [], nextCursor: null }];
      const readsAfterFirst = fixture.freshness.reads;
      fixture.freshness.onRead = (readCount) => {
        // Routing reads freshness before reusing the sibling's active claim.
        // Delay the following before-begin read, after that claim was reused.
        if (readCount === readsAfterFirst + 2) {
          fixture.freshness.onRead = null;
          fixture.clock.set(new Date(initialTime.getTime() + 1_001));
        }
      };
      const result = await fixture.executor.execute(
        executionCommand("operation-2"),
      );
      expect(result.status).toBe(expectedStatus);
      expect(claim).not.toHaveBeenCalled();
      expect(begin).toHaveBeenCalledOnce();
      expect(begin.mock.calls[0]?.[0].claimId).toBe(
        first?.activeClaim?.claimId,
      );
      expect(fixture.gateway.applyCalls).toBe(effects);
      const persisted = await fixture.repository.findById("publication-1");
      expect(persisted?.receipts).toHaveLength(effects);
      if (claimDurationMs === 1_000) {
        expect(result).toEqual({
          status: ReviewV2PublicationExecutionStatus.Retryable,
          safeReason: "publication_begin_stale_claim",
        });
        expect(await begin.mock.results[0]?.value).toMatchObject({
          status: "stale_claim",
        });
        expect(renew).not.toHaveBeenCalled();
        expect(
          persisted?.attempt.operations.find(
            (operation) => operation.publicationOperationId === "operation-2",
          )?.state,
        ).toBe("planned");
        expect(persisted?.attempt.terminalOutcome).toBeNull();
      } else {
        expect(result.safeReason).toBe("publication_operation_completed");
        expect(renew).toHaveBeenCalled();
        expect(persisted?.attempt.terminalOutcome).toBe("succeeded");
      }
    },
  );

  it("preserves durable publication command identities for in-flight replay", async () => {
    const fixture = await createFixture();
    const claim = vi.spyOn(fixture.application, "claim");
    const begin = vi.spyOn(fixture.application, "beginOperation");
    const effect = vi.spyOn(fixture.application, "recordEffect");
    const complete = vi.spyOn(fixture.application, "completeOperation");

    await fixture.executor.execute(executionCommand());

    expect({
      claim: commandIdentity(claim.mock.calls[0]?.[0]),
      begin: commandIdentity(begin.mock.calls[0]?.[0]),
      effect: commandIdentity(effect.mock.calls[0]?.[0]),
      complete: commandIdentity(complete.mock.calls[0]?.[0]),
    }).toMatchInlineSnapshot(`
      {
        "begin": {
          "acquireRequestIdHash": "f8f5b99ca4c4378cfa1f73db9f044fe309b3692ab24eeb4288774c5abd34672a",
          "capabilitySigningKeyId": "test-signing-key",
          "claimId": "rr-claim-85971eca8ec6841218667ebc6599bb047822e247cdc207fd6b2f638a2a320a71",
          "effectReportId": "rr-effect-report-30072d2aabaa7baaab0616c4caa6d1c583bdee37d3c7d281ee87b041d78f8397",
          "operationAttemptId": "rr-operation-attempt-2a4ec5217ff23b1a1bb45b7fd743a54a2542eeb8efc88110c9ca9b214f662fd8",
          "operationCapabilityId": "rr-operation-capability-3adbc47da1c8ece51be5357a5ae5d28117df487aabf1861419bbda25044bbfec",
          "publicationAttemptId": "publication-1",
          "publicationOperationId": "operation-1",
          "requestHash": "ca36478545ff04521be6a11cbaa4bbcfd19c1c2edc5aff457c5d13d050b5f584",
        },
        "claim": {
          "acquireRequestIdHash": "26abc4553f8ef531b0207b7facd4845b1202e660c5befb5e6c48de034967c2c1",
          "capabilitySigningKeyId": "test-signing-key",
          "claimCapabilityId": "rr-claim-capability-786c72725b023e191e6963aeb93ad4b721d691916fbf142296960e8f62449ec3",
          "claimId": "rr-claim-85971eca8ec6841218667ebc6599bb047822e247cdc207fd6b2f638a2a320a71",
          "ownerIdHash": "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
          "publicationAttemptId": "publication-1",
          "requestHash": "073eee47b0fbc8a24ad8255605a4542c11739c4e9528b34d792fa8f6b80a08bb",
        },
        "complete": {
          "canonicalEffectId": "rr-effect-11e7b1ed338f685e261cef3c7872d0ad0ce7bf350ebc852662aa87d3025498b8",
          "claimId": "rr-claim-85971eca8ec6841218667ebc6599bb047822e247cdc207fd6b2f638a2a320a71",
          "completionRequestIdHash": "901e17ad2d21ceb5be8c097b32a144c4f8331fec512c249c94f0d9e7b84febac",
          "publicationAttemptId": "publication-1",
          "publicationOperationId": "operation-1",
          "receiptHash": "e66999db2d2c3d2ebce2931e42def98c2c80d474cefca7c805bffc755e9c924c",
          "receiptId": "rr-receipt-9934b0f65b3f6a649c506058cc37a7ee6e13bc373b965f305a4ae9023cb31e80",
          "requestHash": "020194b5a02b71d767d5f07cfdee442d2fd792b88e9af5ca5110a9045607dbcd",
        },
        "effect": {
          "effectId": "rr-effect-11e7b1ed338f685e261cef3c7872d0ad0ce7bf350ebc852662aa87d3025498b8",
          "externalObjectId": "object-1",
          "observedObjectHash": "3333333333333333333333333333333333333333333333333333333333333333",
          "reportRequestHash": "1ae9e37066da9ebdd0c2a6ad5f84377f7b208515f217dacb55e732cbe7498bd5",
        },
      }
    `);
  });

  it("preserves no-effect proof and tombstone identities for in-flight replay", async () => {
    const fixture = await createFixture();
    fixture.gateway.applyError = new ReviewV2ScmMutationError(
      "github_mutation_http_403",
      ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
      false,
    );
    const proof = vi.spyOn(fixture.application, "proveNoEffect");
    const terminalize = vi.spyOn(fixture.application, "terminalizeUnknown");

    await fixture.executor.execute(executionCommand());

    expect({
      proof: commandIdentity(proof.mock.calls[0]?.[0]),
      terminalize: commandIdentity(terminalize.mock.calls[0]?.[0]),
    }).toMatchInlineSnapshot(`
      {
        "proof": {
          "noEffectProofId": "rr-no-effect-proof-6300dda39828ca975ef2599d1db0c32201d1fa87e95a897b45ca90dd82f00930",
        },
        "terminalize": {
          "claimId": "rr-claim-85971eca8ec6841218667ebc6599bb047822e247cdc207fd6b2f638a2a320a71",
          "publicationAttemptId": "publication-1",
          "publicationOperationId": "operation-1",
          "siblingTombstones": [],
          "tombstoneId": "rr-tombstone-4ddb2c3ac9d95052c06cac634a35f3a51e69fe392925e7d7ccd89f2e19981133",
        },
      }
    `);
  });

  it.each([
    [ReviewV2ScmProvider.GitHub, ReviewPublicationKind.Summary],
    [ReviewV2ScmProvider.GitHub, ReviewPublicationKind.PrDescription],
    [ReviewV2ScmProvider.GitHub, ReviewPublicationKind.ThreadReply],
    [ReviewV2ScmProvider.GitLab, ReviewPublicationKind.Summary],
    [ReviewV2ScmProvider.GitLab, ReviewPublicationKind.SubmittedReview],
    [ReviewV2ScmProvider.GitLab, ReviewPublicationKind.ThreadReply],
  ])(
    "recovers %s %s after process and claim owner change with the same external ID",
    async (provider, publicationKind) => {
      const fixture = await createFixture({
        claimDurationMs: 1_000,
        operations: [
          {
            ...operationPlan(),
            publicationKind,
            effectStrategy:
              publicationKind === ReviewPublicationKind.ThreadReply ||
              publicationKind === ReviewPublicationKind.SubmittedReview
                ? ReviewPublicationEffectStrategy.AppendOnlyCanonicalReceipt
                : ReviewPublicationEffectStrategy.MutableSingleton,
          },
        ],
      });
      const command = { ...executionCommand(), provider };
      fixture.gateway.applyError = new ReviewV2ScmMutationError(
        "scm_timeout",
        ReviewV2ScmMutationFailureOutcome.EffectMayExist,
        true,
      );
      await fixture.executor.execute(command);
      expect(fixture.gateway.applyCalls).toBe(1);
      fixture.clock.set(new Date(initialTime.getTime() + 1_001));
      fixture.gateway.applyError = null;
      fixture.gateway.pages = [
        { objects: [gatewayObject("surviving-external-id")], nextCursor: null },
      ];
      const restarted = fixture.restartExecutor();
      await expect(
        restarted.execute({ ...command, ownerIdHash: hash("9") }),
      ).resolves.toMatchObject({
        status: ReviewV2PublicationExecutionStatus.Completed,
      });
      expect(fixture.gateway.applyCalls).toBe(1);
      const recovered = await fixture.repository.findById("publication-1");
      expect(recovered?.receipts[0]?.canonicalExternalObjectId).toBe(
        "surviving-external-id",
      );
    },
  );

  it("completes the publication lifecycle with explicit operation capabilities", async () => {
    const fixture = await createFixture();

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Completed,
        safeReason: "publication_operation_completed",
        receiptStatus: ReviewPublicationReceiptStatus.Succeeded,
      },
    );
    expect(fixture.gateway.applyCalls).toBe(1);
    expect(fixture.credentials.purposes).toEqual([
      ReviewV2ScmCredentialPurpose.Mutate,
    ]);
    expect(fixture.freshness.reads).toBeGreaterThanOrEqual(6);
    const view = await fixture.repository.findById("publication-1");
    expect(view).toMatchObject({
      attempt: {
        state: "terminal",
        terminalOutcome: "succeeded",
      },
      effects: [
        {
          effectKind: ReviewPublicationExternalEffectKind.MutationAcknowledged,
          externalObjectId: "object-1",
        },
      ],
      receipts: [
        {
          canonicalExternalObjectId: "object-1",
          status: ReviewPublicationReceiptStatus.Succeeded,
        },
      ],
    });

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.AlreadyCompleted,
        safeReason: "publication_operation_already_completed",
        receiptStatus: ReviewPublicationReceiptStatus.Succeeded,
      },
    );
    expect(fixture.gateway.applyCalls).toBe(1);
  });

  it.each([
    ReviewPublicationKind.Summary,
    ReviewPublicationKind.PrDescription,
    ReviewPublicationKind.ThreadReply,
  ])(
    "reconciles every marker page before retry and does not duplicate an ambiguous %s write",
    async (publicationKind) => {
      const fixture = await createFixture({
        operations: [
          {
            ...operationPlan(),
            publicationKind,
            effectStrategy:
              publicationKind === ReviewPublicationKind.ThreadReply
                ? ReviewPublicationEffectStrategy.AppendOnlyCanonicalReceipt
                : ReviewPublicationEffectStrategy.MutableSingleton,
          },
        ],
      });
      fixture.gateway.applyError = new ReviewV2ScmMutationError(
        "scm_timeout",
        ReviewV2ScmMutationFailureOutcome.EffectMayExist,
        true,
      );

      await expect(
        fixture.executor.execute(executionCommand()),
      ).resolves.toEqual({
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "scm_timeout",
      });
      expect(fixture.gateway.applyCalls).toBe(1);

      fixture.gateway.applyError = null;
      fixture.gateway.pages = [
        { objects: [], nextCursor: "page-2" },
        { objects: [gatewayObject("object-recovered")], nextCursor: null },
      ];
      await expect(
        fixture.executor.execute(executionCommand()),
      ).resolves.toEqual({
        status: ReviewV2PublicationExecutionStatus.Completed,
        safeReason: "publication_operation_completed",
        receiptStatus: ReviewPublicationReceiptStatus.Succeeded,
      });
      expect(fixture.gateway.applyCalls).toBe(1);
      expect(fixture.credentials.purposes).toEqual([
        ReviewV2ScmCredentialPurpose.Mutate,
        ReviewV2ScmCredentialPurpose.ReconcileOnly,
      ]);
      expect(fixture.gateway.requestedCursors).toContain("page-2");
    },
  );

  it.each([
    ReviewPublicationKind.PrDescription,
    ReviewPublicationKind.ThreadReply,
  ])(
    "never replays an unknown %s write when marker reconciliation is still empty",
    async (publicationKind) => {
      const fixture = await createFixture({
        operations: [
          {
            ...operationPlan(),
            publicationKind,
            effectStrategy:
              publicationKind === ReviewPublicationKind.ThreadReply
                ? ReviewPublicationEffectStrategy.AppendOnlyCanonicalReceipt
                : ReviewPublicationEffectStrategy.MutableSingleton,
          },
        ],
      });
      fixture.gateway.applyError = new ReviewV2ScmMutationError(
        "scm_timeout",
        ReviewV2ScmMutationFailureOutcome.EffectMayExist,
        true,
      );
      await fixture.executor.execute(executionCommand());
      fixture.gateway.applyError = null;
      await expect(
        fixture.executor.execute(executionCommand()),
      ).resolves.toMatchObject({
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason:
          publicationKind === ReviewPublicationKind.ThreadReply
            ? "verified_reply_write_outcome_unknown"
            : "pr_description_write_outcome_unknown",
      });
      expect(
        (await fixture.repository.findById("publication-1"))?.attempt.state,
      ).not.toBe("terminal");
      expect(fixture.gateway.applyCalls).toBe(1);
      expect(fixture.credentials.purposes).toEqual([
        ReviewV2ScmCredentialPurpose.Mutate,
        ReviewV2ScmCredentialPurpose.ReconcileOnly,
      ]);
    },
  );

  it.each([
    ReviewPublicationKind.Summary,
    ReviewPublicationKind.SubmittedReview,
  ])(
    "does not duplicate an ambiguous GitLab %s discussion when it is not visible yet",
    async (publicationKind) => {
      const fixture = await createFixture({
        operations: [
          {
            ...operationPlan(),
            publicationKind,
            effectStrategy:
              publicationKind === ReviewPublicationKind.Summary
                ? ReviewPublicationEffectStrategy.MutableSingleton
                : ReviewPublicationEffectStrategy.AppendOnlyCanonicalReceipt,
          },
        ],
      });
      const command = {
        ...executionCommand(),
        provider: ReviewV2ScmProvider.GitLab,
      };
      fixture.gateway.applyError = new ReviewV2ScmMutationError(
        "scm_timeout",
        ReviewV2ScmMutationFailureOutcome.EffectMayExist,
        true,
      );
      await fixture.executor.execute(command);
      fixture.gateway.applyError = null;
      await expect(fixture.executor.execute(command)).resolves.toMatchObject({
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "gitlab_discussion_write_outcome_unknown",
      });
      expect(fixture.gateway.applyCalls).toBe(1);
    },
  );

  it.each([
    ReviewPublicationKind.Summary,
    ReviewPublicationKind.SubmittedReview,
    ReviewPublicationKind.ThreadReply,
  ])(
    "publishes a GitLab %s once after temporary failures before the write",
    async (publicationKind) => {
      const fixture = await createFixture({
        operations: [
          {
            ...operationPlan(),
            publicationKind,
            effectStrategy:
              publicationKind === ReviewPublicationKind.Summary
                ? ReviewPublicationEffectStrategy.MutableSingleton
                : ReviewPublicationEffectStrategy.AppendOnlyCanonicalReceipt,
          },
        ],
      });
      const command = {
        ...executionCommand(),
        provider: ReviewV2ScmProvider.GitLab,
      };
      // The client cannot read the live facts right before its write.
      fixture.gateway.applyError = new ReviewV2ScmMutationError(
        "gitlab_publication_freshness_unavailable",
        ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
        true,
      );
      await expect(fixture.executor.execute(command)).resolves.toEqual({
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "gitlab_publication_freshness_unavailable",
      });

      // The next run reaches GitLab, which throttles the write itself.
      fixture.gateway.applyError = new ReviewV2ScmMutationError(
        "gitlab_publication_write_throttled",
        ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
        true,
      );
      await expect(fixture.executor.execute(command)).resolves.toEqual({
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "gitlab_publication_write_throttled",
      });

      fixture.gateway.applyError = null;
      await expect(fixture.executor.execute(command)).resolves.toMatchObject({
        status: ReviewV2PublicationExecutionStatus.Completed,
      });
      expect(fixture.gateway.applyCalls).toBe(3);
      const view = await fixture.repository.findById("publication-1");
      expect(view?.operationAttempts.map(({ state }) => state)).toEqual([
        "no_effect_proven",
        "no_effect_proven",
        "completed",
      ]);
      expect(view?.receipts).toHaveLength(1);
    },
  );

  it("surfaces a PR body readback conflict for manual reconciliation", async () => {
    const fixture = await createFixture({
      operations: [
        {
          ...operationPlan(),
          publicationKind: ReviewPublicationKind.PrDescription,
        },
      ],
    });
    fixture.gateway.applyError = new ReviewV2ScmMutationError(
      "github_pr_description_post_write_conflict",
      ReviewV2ScmMutationFailureOutcome.EffectMayExist,
      false,
    );
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.ManualRequired,
        safeReason: "github_pr_description_post_write_conflict",
      },
    );
    expect(fixture.gateway.applyCalls).toBe(1);
    expect(fixture.gateway.compensationCalls).toBe(0);
  });

  it("keeps completed summary, check and inline publication successful when the optional description conflicts", async () => {
    const required = [
      operationPlan(),
      {
        ...operationPlan(),
        publicationOperationId: "check",
        publicationKind: ReviewPublicationKind.ManagedCheck,
        markerHash: hash("3"),
        bodyHash: hash("4"),
      },
      {
        ...operationPlan(),
        publicationOperationId: "inline",
        publicationKind: ReviewPublicationKind.SubmittedReview,
        effectStrategy:
          ReviewPublicationEffectStrategy.AppendOnlyCanonicalReceipt,
        markerHash: hash("5"),
        bodyHash: hash("6"),
      },
    ];
    const description = {
      ...operationPlan(),
      publicationOperationId: "description",
      publicationKind: ReviewPublicationKind.PrDescription,
      required: false,
      markerHash: hash("7"),
      bodyHash: hash("8"),
    };
    const fixture = await createFixture({
      operations: [...required, description],
    });
    await expect(
      fixture.executor.execute(executionCommand("description")),
    ).resolves.toMatchObject({
      status: ReviewV2PublicationExecutionStatus.Retryable,
      safeReason: "pr_description_awaiting_required_publication",
    });
    expect(fixture.gateway.applyCalls).toBe(0);
    for (const operation of required) {
      fixture.gateway.pages = [{ objects: [], nextCursor: null }];
      await expect(
        fixture.executor.execute(
          executionCommand(operation.publicationOperationId),
        ),
      ).resolves.toMatchObject({
        status: ReviewV2PublicationExecutionStatus.Completed,
      });
    }
    const before = await fixture.repository.findById("publication-1");
    expect(before?.attempt.state).toBe("publishing");
    expect(before?.receipts).toHaveLength(3);
    fixture.gateway.pages = [{ objects: [], nextCursor: null }];
    fixture.gateway.applyError = new ReviewV2ScmMutationError(
      "github_pr_description_body_conflict",
      ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
      false,
    );
    await expect(
      fixture.executor.execute(executionCommand("description")),
    ).resolves.toMatchObject({
      status: ReviewV2PublicationExecutionStatus.Terminalized,
      terminalOutcome: ReviewPublicationTerminalOutcome.Succeeded,
    });
    const after = await fixture.repository.findById("publication-1");
    expect(after?.attempt).toMatchObject({
      state: "terminal",
      terminalOutcome: "succeeded",
    });
    expect(after?.receipts).toEqual(before?.receipts);
    expect(after?.effects).toEqual(before?.effects);
    expect(
      after?.attempt.operations
        .filter((operation) => operation.required)
        .every((operation) => operation.state === "completed"),
    ).toBe(true);
    expect(after?.tombstones).toEqual([
      expect.objectContaining({
        publicationOperationId: "description",
        finalOutcome: "failed_no_effect",
        lastErrorCode: "github_pr_description_body_conflict",
      }),
    ]);
    expect(fixture.gateway.compensationCalls).toBe(0);
    expect(fixture.gateway.applyCalls).toBe(4);
  });

  it("settles proven required review while retaining an unknown optional body without another write", async () => {
    const description = {
      ...operationPlan(),
      publicationOperationId: "description",
      publicationKind: ReviewPublicationKind.PrDescription,
      required: false,
      markerHash: hash("7"),
      bodyHash: hash("8"),
    };
    const fixture = await createFixture({
      operations: [operationPlan(), description],
    });
    expect(await fixture.executor.execute(executionCommand())).toMatchObject({
      status: ReviewV2PublicationExecutionStatus.Completed,
    });
    const before = await fixture.repository.findById("publication-1");
    expect(before?.receipts).toHaveLength(1);
    fixture.gateway.pages = [{ objects: [], nextCursor: null }];
    fixture.gateway.applyError = new ReviewV2ScmMutationError(
      "scm_timeout",
      ReviewV2ScmMutationFailureOutcome.EffectMayExist,
      true,
    );
    expect(
      await fixture.executor.execute(executionCommand("description")),
    ).toMatchObject({
      status: ReviewV2PublicationExecutionStatus.Retryable,
    });
    expect(fixture.gateway.applyCalls).toBe(2);
    fixture.gateway.applyError = null;
    expect(
      await fixture.executor.execute(executionCommand("description")),
    ).toMatchObject({
      status: ReviewV2PublicationExecutionStatus.Terminalized,
      terminalOutcome: ReviewPublicationTerminalOutcome.Succeeded,
    });
    const after = await fixture.repository.findById("publication-1");
    expect(after?.attempt).toMatchObject({
      state: "terminal",
      terminalOutcome: "succeeded",
    });
    expect(after?.receipts).toEqual(before?.receipts);
    expect(
      after?.attempt.operations.find(
        (operation) => operation.publicationOperationId === "description",
      )?.state,
    ).toBe("terminal_unknown");
    expect(after?.tombstones).toEqual([
      expect.objectContaining({
        publicationOperationId: "description",
        finalOutcome: "terminal_unknown",
        lastErrorCode: "pr_description_write_outcome_unknown",
      }),
    ]);
    expect(fixture.gateway.applyCalls).toBe(2);
    expect(fixture.gateway.compensationCalls).toBe(0);
  });

  it("preserves required success when the fresh optional continuation claim is rejected", async () => {
    const description = {
      ...operationPlan(),
      publicationOperationId: "description",
      publicationKind: ReviewPublicationKind.PrDescription,
      required: false,
      markerHash: hash("7"),
      bodyHash: hash("8"),
    };
    const fixture = await createFixture({
      operations: [operationPlan(), description],
    });
    await expect(
      fixture.executor.execute(executionCommand()),
    ).resolves.toMatchObject({
      status: ReviewV2PublicationExecutionStatus.Completed,
    });
    const before = await fixture.repository.findById("publication-1");
    expect(before?.attempt).toMatchObject({
      state: "publishing",
      activeClaimId: null,
    });
    expect(before?.activeClaim).toBeNull();
    const claim = vi
      .spyOn(fixture.application, "claim")
      .mockRejectedValueOnce(new Error("publication_claim_gate_rejected"));
    await expect(
      fixture.executor.execute(executionCommand("description")),
    ).resolves.toMatchObject({
      status: ReviewV2PublicationExecutionStatus.Terminalized,
      terminalOutcome: ReviewPublicationTerminalOutcome.Succeeded,
    });
    expect(claim).toHaveBeenCalledTimes(1);
    const after = await fixture.repository.findById("publication-1");
    expect(after?.attempt).toMatchObject({
      state: "terminal",
      terminalOutcome: "succeeded",
    });
    expect(after?.receipts).toEqual(before?.receipts);
    expect(after?.effects).toEqual(before?.effects);
    expect(after?.tombstones).toEqual([
      expect.objectContaining({
        publicationOperationId: "description",
        finalOutcome: "superseded_no_effect",
        lastErrorCode: "publication_claim_gate_rejected",
      }),
    ]);
    expect(fixture.gateway.applyCalls).toBe(1);
    expect(fixture.gateway.compensationCalls).toBe(0);
  });

  it("settles an acknowledged optional body after authorization closes without another write", async () => {
    const description = {
      ...operationPlan(),
      publicationOperationId: "description",
      publicationKind: ReviewPublicationKind.PrDescription,
      required: false,
      markerHash: hash("7"),
      bodyHash: hash("8"),
    };
    const fixture = await createFixture({
      operations: [operationPlan(), description],
    });
    await fixture.executor.execute(executionCommand());
    const required = await fixture.repository.findById("publication-1");
    fixture.gateway.pages = [{ objects: [], nextCursor: null }];
    fixture.freshness.onRead = () => {
      if (fixture.gateway.applyCalls === 2) {
        fixture.freshness.current = {
          status: ReviewV2PublicationFreshnessReadStatus.Missing,
          safeReason: "publication_live_tuple_not_current",
        };
      }
    };

    await expect(
      fixture.executor.execute(executionCommand("description")),
    ).resolves.toMatchObject({
      status: ReviewV2PublicationExecutionStatus.Terminalized,
      terminalOutcome: ReviewPublicationTerminalOutcome.Succeeded,
    });
    const settled = await fixture.repository.findById("publication-1");
    expect(settled?.attempt).toMatchObject({
      state: "terminal",
      terminalOutcome: "succeeded",
    });
    expect(settled?.receipts).toEqual(required?.receipts);
    expect(settled?.tombstones).toEqual([
      expect.objectContaining({
        publicationOperationId: "description",
        finalOutcome: "stale_visible",
      }),
    ]);
    expect(settled?.operationAttempts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          publicationOperationId: "description",
          state: "stale",
        }),
      ]),
    );
    expect(fixture.gateway.applyCalls).toBe(2);
    expect(fixture.gateway.compensationCalls).toBe(0);
    await fixture.executor.execute(executionCommand("description"));
    expect(fixture.gateway.applyCalls).toBe(2);
  });

  it("settles a persisted optional acknowledgement on retry without reopening completed required effects", async () => {
    const fixture = await createFixture({
      claimDurationMs: 1_000,
      operations: [
        operationPlan(),
        {
          ...operationPlan(),
          publicationOperationId: "required-2",
          chunkIndex: 1,
          markerHash: hash("3"),
          bodyHash: hash("4"),
        },
        {
          ...operationPlan(),
          publicationOperationId: "description",
          publicationKind: ReviewPublicationKind.PrDescription,
          required: false,
          markerHash: hash("7"),
          bodyHash: hash("8"),
        },
      ],
    });
    await fixture.executor.execute(executionCommand());
    fixture.gateway.pages = [{ objects: [], nextCursor: null }];
    await fixture.executor.execute(executionCommand("required-2"));
    const required = await fixture.repository.findById("publication-1");
    expect(required?.receipts).toHaveLength(2);
    fixture.gateway.pages = [{ objects: [], nextCursor: null }];
    fixture.freshness.onRead = () => {
      if (fixture.gateway.applyCalls === 3) {
        fixture.freshness.current = {
          status: ReviewV2PublicationFreshnessReadStatus.Missing,
          safeReason: "publication_live_tuple_not_current",
        };
      }
    };
    const terminalization = vi
      .spyOn(fixture.application, "terminalizeUnknown")
      .mockRejectedValueOnce(new Error("terminalization_ack_lost"));
    await expect(
      fixture.executor.execute(executionCommand("description")),
    ).resolves.toMatchObject({
      status: ReviewV2PublicationExecutionStatus.Retryable,
      safeReason: "publication_terminal_outcome_ack_unknown",
    });
    fixture.clock.set(at("2026-07-23T12:00:02.000Z"));

    await expect(
      fixture.executor.execute(executionCommand("description")),
    ).resolves.toMatchObject({
      status: ReviewV2PublicationExecutionStatus.Terminalized,
      terminalOutcome: ReviewPublicationTerminalOutcome.Succeeded,
    });
    const settled = await fixture.repository.findById("publication-1");
    expect(settled?.attempt.state).toBe("terminal");
    expect(settled?.receipts).toEqual(required?.receipts);
    expect(settled?.effects).toEqual(
      expect.arrayContaining([...required!.effects]),
    );
    expect(settled?.tombstones).toEqual([
      expect.objectContaining({
        publicationOperationId: "description",
        finalOutcome: "stale_visible",
      }),
    ]);
    expect(terminalization).toHaveBeenCalledTimes(2);
    expect(fixture.gateway.applyCalls).toBe(3);
    expect(fixture.gateway.compensationCalls).toBe(0);
  });

  it("keeps an acknowledged optional body ambiguous when its marker is no longer visible", async () => {
    const fixture = await createFixture({
      operations: [
        operationPlan(),
        {
          ...operationPlan(),
          publicationOperationId: "description",
          publicationKind: ReviewPublicationKind.PrDescription,
          required: false,
          markerHash: hash("7"),
          bodyHash: hash("8"),
        },
      ],
    });
    await fixture.executor.execute(executionCommand());
    fixture.gateway.pages = [{ objects: [], nextCursor: null }];
    fixture.freshness.onRead = () => {
      if (fixture.gateway.applyCalls === 2) {
        fixture.freshness.current = {
          status: ReviewV2PublicationFreshnessReadStatus.Missing,
          safeReason: "publication_live_tuple_not_current",
        };
        fixture.gateway.pages = [{ objects: [], nextCursor: null }];
      }
    };

    await expect(
      fixture.executor.execute(executionCommand("description")),
    ).resolves.toMatchObject({
      status: ReviewV2PublicationExecutionStatus.Retryable,
    });
    const pending = await fixture.repository.findById("publication-1");
    expect(pending?.attempt.state).toBe("publishing");
    expect(pending?.tombstones).toHaveLength(0);
    expect(fixture.gateway.applyCalls).toBe(2);
    expect(fixture.gateway.compensationCalls).toBe(0);
  });

  it("publishes the current mutable singleton when stale marker inventory exists", async () => {
    const fixture = await createFixture();
    const staleObject = {
      ...gatewayObject("stale-summary"),
      bodyHash: hash("9"),
      observedObjectHash: hash("4"),
    };
    fixture.gateway.pages = [{ objects: [staleObject], nextCursor: null }];
    fixture.gateway.postApplyObjects = [staleObject];

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Completed,
        safeReason: "publication_operation_completed",
        receiptStatus: ReviewPublicationReceiptStatus.Succeeded,
      },
    );

    expect(fixture.gateway.applyCalls).toBe(1);
    expect(fixture.gateway.compensationCalls).toBe(1);
    expect(await fixture.repository.findById("publication-1")).toMatchObject({
      effects: [{ externalObjectId: "object-1" }],
      receipts: [
        {
          canonicalExternalObjectId: "object-1",
          status: ReviewPublicationReceiptStatus.Succeeded,
        },
      ],
    });
  });

  it("removes an obsolete pending review before creating its replacement", async () => {
    const fixture = await createFixture({
      operations: pendingReviewOperationPlans(),
    });
    fixture.gateway.pages = [
      {
        objects: [
          {
            ...gatewayObject("review:7"),
            bodyHash: hash("9"),
            observedObjectHash: hash("4"),
          },
        ],
        nextCursor: null,
      },
    ];

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Completed,
        safeReason: "publication_operation_completed",
        receiptStatus: ReviewPublicationReceiptStatus.Succeeded,
      },
    );

    expect(fixture.gateway.compensationCalls).toBe(1);
    expect(fixture.gateway.applyCalls).toBe(1);
    expect(fixture.effectGate.calls).toBe(2);
  });

  it("reconciles the current pending review without deleting or recreating it", async () => {
    const fixture = await createFixture({
      operations: pendingReviewOperationPlans(),
    });
    fixture.gateway.pages = [
      { objects: [gatewayObject("review:7")], nextCursor: null },
    ];

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Completed,
        safeReason: "publication_operation_completed",
        receiptStatus: ReviewPublicationReceiptStatus.Succeeded,
      },
    );

    expect(fixture.gateway.compensationCalls).toBe(0);
    expect(fixture.gateway.applyCalls).toBe(0);
  });

  it("does not remove a stale pending review when the effect gate is unavailable", async () => {
    const fixture = await createFixture({
      operations: pendingReviewOperationPlans(),
    });
    fixture.gateway.pages = [
      {
        objects: [{ ...gatewayObject("review:7"), bodyHash: hash("9") }],
        nextCursor: null,
      },
    ];
    fixture.effectGate.decision =
      ReviewV2PublicationEffectGateDecision.Unavailable;

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "publication_effect_gate_unavailable",
      },
    );

    expect(fixture.gateway.compensationCalls).toBe(0);
    expect(fixture.gateway.applyCalls).toBe(0);
  });

  it("does not report no-effect when freshness changes after stale pending cleanup", async () => {
    const fixture = await createFixture({
      operations: pendingReviewOperationPlans(),
    });
    fixture.gateway.pages = [
      {
        objects: [{ ...gatewayObject("review:7"), bodyHash: hash("9") }],
        nextCursor: null,
      },
    ];
    fixture.freshness.sequence = [
      currentFreshness(),
      currentFreshness(),
      currentFreshness(),
      changedFreshness(),
    ];

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "publication_live_facts_changed",
      },
    );
    expect(fixture.gateway.compensationCalls).toBe(1);
    expect(fixture.gateway.applyCalls).toBe(0);
  });

  it("retries instead of reporting no-effect when the create gate closes after cleanup", async () => {
    const fixture = await createFixture({
      operations: pendingReviewOperationPlans(),
    });
    const proof = vi.spyOn(fixture.application, "proveNoEffect");
    fixture.gateway.pages = [
      {
        objects: [{ ...gatewayObject("review:7"), bodyHash: hash("9") }],
        nextCursor: null,
      },
    ];
    fixture.effectGate.decisions = [
      ReviewV2PublicationEffectGateDecision.Allowed,
      ReviewV2PublicationEffectGateDecision.Disabled,
    ];

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "publication_effect_gate_disabled",
      },
    );
    expect(fixture.gateway.compensationCalls).toBe(1);
    expect(fixture.gateway.applyCalls).toBe(0);
    expect(proof).not.toHaveBeenCalled();
    expect(await fixture.repository.findById("publication-1")).toMatchObject({
      attempt: { terminalOutcome: null },
      operationAttempts: [{ noEffectProofId: null }],
      tombstones: [],
    });
  });

  it("recovers cleanup ambiguity from persisted operation state after a worker retry", async () => {
    const fixture = await createFixture({
      operations: pendingReviewOperationPlans(),
    });
    const proof = vi.spyOn(fixture.application, "proveNoEffect");
    fixture.gateway.pages = [
      {
        objects: [{ ...gatewayObject("review:7"), bodyHash: hash("9") }],
        nextCursor: null,
      },
    ];
    fixture.effectGate.decisions = [
      ReviewV2PublicationEffectGateDecision.Allowed,
      ReviewV2PublicationEffectGateDecision.Unavailable,
    ];

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "publication_effect_gate_unavailable",
      },
    );
    expect(fixture.gateway.compensationCalls).toBe(1);
    expect(fixture.gateway.applyCalls).toBe(0);

    fixture.effectGate.decision =
      ReviewV2PublicationEffectGateDecision.Disabled;
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "publication_effect_gate_disabled",
      },
    );
    expect(fixture.gateway.compensationCalls).toBe(1);
    expect(fixture.gateway.applyCalls).toBe(0);
    expect(proof).not.toHaveBeenCalled();
    expect(await fixture.repository.findById("publication-1")).toMatchObject({
      attempt: { terminalOutcome: null },
      operationAttempts: [{ noEffectProofId: null }],
      tombstones: [],
    });
  });

  it("does not report no-effect when credential freshness changes after a persisted mutation attempt", async () => {
    const fixture = await createFixture();
    fixture.gateway.applyError = new ReviewV2ScmMutationError(
      "github_mutation_http_422",
      ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
      true,
    );
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "github_mutation_http_422",
      },
    );

    fixture.gateway.applyError = null;
    fixture.freshness.sequence = [
      currentFreshness(),
      currentFreshness(),
      currentFreshness(),
      changedFreshness(),
    ];
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "publication_live_facts_changed",
      },
    );
    expect(fixture.gateway.applyCalls).toBe(1);
  });

  it("persists no-effect proof before terminalizing a nonretryable definitely-no-effect mutation", async () => {
    const fixture = await createFixture();
    fixture.gateway.applyError = new ReviewV2ScmMutationError(
      "github_mutation_http_422",
      ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
      false,
    );

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Terminalized,
        safeReason: "scm_mutation_rejected_no_effect",
        terminalOutcome: ReviewPublicationTerminalOutcome.FailedNoEffect,
      },
    );
    expect(await fixture.repository.findById("publication-1")).toMatchObject({
      attempt: {
        state: "terminal",
        terminalOutcome: "failed_no_effect",
      },
      operationAttempts: [
        {
          state: "no_effect_proven",
          noEffectProofId: expect.any(String),
          noEffectProofHash: expect.stringMatching(/^[a-f0-9]{64}$/),
          noEffectReason: "definitely_no_effect:github_mutation_http_422",
          noEffectProvenAt: initialTime,
        },
      ],
      tombstones: [
        {
          finalReason: "scm_mutation_rejected_no_effect",
          lastErrorCode: "github_mutation_http_422",
        },
      ],
    });
    expect(fixture.gateway.applyCalls).toBe(1);
  });

  it("bounds denied lifecycle after a completed summary receipt without replay or a false whole-attempt no-effect outcome", async () => {
    const summary = operationPlan(at("2026-07-23T12:00:14.000Z"));
    const lifecycle = {
      ...operationPlan(at("2026-07-23T12:00:12.000Z")),
      publicationOperationId: "denied-lifecycle",
      publicationKind: ReviewPublicationKind.ThreadLifecycle,
      effectStrategy: ReviewPublicationEffectStrategy.ReversibleLifecycle,
      markerHash: hash("3"),
      bodyHash: hash("4"),
    };
    const fixture = await createFixture({
      claimDurationMs: 1_000,
      operations: [summary, lifecycle],
    });
    expect((await fixture.executor.execute(executionCommand())).status).toBe(
      ReviewV2PublicationExecutionStatus.Completed,
    );
    fixture.gateway.pages = [{ objects: [], nextCursor: null }];
    fixture.gateway.applyError = new ReviewV2ScmMutationError(
      "github_mutation_http_403",
      ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
      false,
    );
    expect(
      await fixture.executor.execute(
        executionCommand(lifecycle.publicationOperationId),
      ),
    ).toEqual({
      status: ReviewV2PublicationExecutionStatus.Retryable,
      safeReason: "github_mutation_http_403",
    });
    const denied = await fixture.repository.findById("publication-1");
    const proof = denied!.operationAttempts.find(
      (attempt) =>
        attempt.publicationOperationId === lifecycle.publicationOperationId,
    )!;
    expect(proof).toMatchObject({
      state: "no_effect_proven",
      noEffectReason: "definitely_no_effect:github_mutation_http_403",
    });
    expect(denied!.effects).toHaveLength(1);
    expect(denied!.receipts).toHaveLength(1);
    expect(denied!.attempt.terminalOutcome).toBeNull();
    const nativeCalls = fixture.gateway.applyCalls;
    const credentials = [...fixture.credentials.purposes];
    fixture.clock.set(at("2026-07-23T12:00:13.000Z"));
    expect(
      await fixture.executor.execute(
        executionCommand(lifecycle.publicationOperationId),
      ),
    ).toEqual({
      status: ReviewV2PublicationExecutionStatus.Retryable,
      safeReason: "publication_terminalize_too_early",
    });
    expect(
      (await fixture.repository.findById("publication-1"))!.attempt
        .terminalOutcome,
    ).toBeNull();
    fixture.clock.set(at("2026-07-23T12:00:15.000Z"));
    expect(
      await fixture.executor.execute(
        executionCommand(lifecycle.publicationOperationId),
      ),
    ).toEqual({
      status: ReviewV2PublicationExecutionStatus.TerminalUnknown,
      safeReason: "publication_terminal_unknown_manual_review_required",
    });
    const terminal = (await fixture.repository.findById("publication-1"))!;
    expect(terminal.attempt).toMatchObject({
      state: "terminal",
      terminalOutcome: "terminal_unknown",
    });
    expect(terminal.effects).toEqual(denied!.effects);
    expect(terminal.receipts).toEqual(denied!.receipts);
    expect(
      terminal.operationAttempts.find(
        (attempt) =>
          attempt.publicationOperationId === lifecycle.publicationOperationId,
      ),
    ).toEqual(proof);
    expect(fixture.gateway.applyCalls).toBe(nativeCalls);
    expect(fixture.credentials.purposes).toEqual(credentials);
  });

  it("replays a persisted no-effect proof without repeating the SCM mutation", async () => {
    const fixture = await createFixture({ claimDurationMs: 1_000 });
    fixture.gateway.applyError = new ReviewV2ScmMutationError(
      "github_mutation_http_422",
      ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
      false,
    );
    const terminalization = vi
      .spyOn(fixture.application, "terminalizeUnknown")
      .mockRejectedValueOnce(new Error("terminalization_ack_lost"));

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "publication_terminal_outcome_ack_unknown",
      },
    );
    fixture.gateway.applyError = null;
    fixture.clock.set(at("2026-07-23T12:00:02.000Z"));
    fixture.freshness.current = changedFreshness();
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Terminalized,
        safeReason: "scm_mutation_rejected_no_effect",
        terminalOutcome: ReviewPublicationTerminalOutcome.FailedNoEffect,
      },
    );
    expect(terminalization).toHaveBeenCalledTimes(2);
    expect(fixture.gateway.applyCalls).toBe(1);
  });

  it("does not report no-effect when freshness changes before cleanup after a persisted mutation attempt", async () => {
    const fixture = await createFixture({
      operations: pendingReviewOperationPlans(),
    });
    fixture.gateway.applyError = new ReviewV2ScmMutationError(
      "github_mutation_http_422",
      ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
      true,
    );
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "github_mutation_http_422",
      },
    );

    fixture.gateway.applyError = null;
    fixture.gateway.inventorySnapshots = [
      [],
      [{ ...gatewayObject("review:7"), bodyHash: hash("9") }],
    ];
    fixture.freshness.sequence = [
      currentFreshness(),
      currentFreshness(),
      currentFreshness(),
      currentFreshness(),
      changedFreshness(),
    ];
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "publication_live_facts_changed",
      },
    );
    expect(fixture.gateway.compensationCalls).toBe(0);
    expect(fixture.gateway.applyCalls).toBe(1);
  });

  it("recovers when a stale pending review races replacement creation", async () => {
    const fixture = await createFixture({
      operations: pendingReviewOperationPlans(),
    });
    fixture.gateway.pages = [
      {
        objects: [{ ...gatewayObject("review:7"), bodyHash: hash("9") }],
        nextCursor: null,
      },
    ];
    fixture.gateway.applyError = new ReviewV2ScmMutationError(
      "github_mutation_http_422",
      ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
      true,
    );
    fixture.gateway.objectsOnApplyError = [
      { ...gatewayObject("review:8"), bodyHash: hash("8") },
    ];

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "github_mutation_http_422",
      },
    );

    fixture.gateway.applyError = null;
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Completed,
        safeReason: "publication_operation_completed",
        receiptStatus: ReviewPublicationReceiptStatus.Succeeded,
      },
    );
    expect(fixture.gateway.compensationCalls).toBe(2);
    expect(fixture.gateway.applyCalls).toBe(2);
  });

  it("never acquires an SCM credential when the pre-mutation facts are stale", async () => {
    const fixture = await createFixture();
    fixture.freshness.current = changedFreshness();

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Terminalized,
        safeReason: "publication_live_facts_superseded",
        terminalOutcome: "superseded_no_effect",
      },
    );
    expect(fixture.credentials.purposes).toEqual([]);
    expect(fixture.gateway.applyCalls).toBe(0);
  });

  it("terminalizes a typed begin gate rejection before any possible effect", async () => {
    const fixture = await createFixture();
    const begin = vi
      .spyOn(fixture.application, "beginOperation")
      .mockRejectedValueOnce(
        new ReviewPublicationGateRejectedError(
          ReviewPublicationGateRejectionReason.RevisionNotCurrent,
        ),
      );

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Terminalized,
        safeReason: "publication_begin_gate_rejected",
        terminalOutcome: ReviewPublicationTerminalOutcome.SupersededNoEffect,
      },
    );
    expect(begin).toHaveBeenCalledOnce();
    expect(fixture.credentials.purposes).toEqual([]);
    expect(fixture.gateway.applyCalls).toBe(0);
    expect(await fixture.repository.findById("publication-1")).toMatchObject({
      attempt: {
        state: "terminal",
        terminalOutcome: ReviewPublicationTerminalOutcome.SupersededNoEffect,
      },
      operationAttempts: [],
      effects: [],
      tombstones: [
        {
          finalOutcome: ReviewPublicationTerminalOutcome.SupersededNoEffect,
          finalReason: "publication_begin_gate_rejected",
        },
      ],
    });
  });

  it.each([
    { label: "storage failure", error: new Error("database unavailable") },
    {
      label: "unavailable publication facts",
      error: new ReviewPublicationGateRejectedError(
        ReviewPublicationGateRejectionReason.PublicationFactsUnavailable,
        [CurrentReviewPublicationFact.Lifecycle],
      ),
    },
    {
      label: "untyped gate-shaped failure",
      error: Object.assign(new Error("revision_not_current"), {
        name: "ReviewPublicationGateRejectedError",
        reason: ReviewPublicationGateRejectionReason.RevisionNotCurrent,
      }),
    },
  ])(
    "keeps a before-begin $label retryable and completes the same operation once",
    async ({ error }) => {
      const fixture = await createFixture();
      const begin = vi
        .spyOn(fixture.application, "beginOperation")
        .mockRejectedValueOnce(error);
      const terminalize = vi.spyOn(fixture.application, "terminalizeUnknown");

      await expect(
        fixture.executor.execute(executionCommand()),
      ).resolves.toEqual({
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "publication_begin_unavailable",
      });
      expect(begin).toHaveBeenCalledOnce();
      expect(terminalize).not.toHaveBeenCalled();
      expect(fixture.credentials.purposes).toEqual([]);
      expect(fixture.gateway.applyCalls).toBe(0);
      expect(await fixture.repository.findById("publication-1")).toMatchObject({
        attempt: {
          state: "publishing",
          terminalOutcome: null,
          operations: [
            { publicationOperationId: "operation-1", state: "planned" },
          ],
        },
        operationAttempts: [],
        effects: [],
        tombstones: [],
      });

      fixture.clock.set(new Date(initialTime.getTime() + 100));
      await expect(
        fixture.executor.execute(executionCommand()),
      ).resolves.toMatchObject({
        status: ReviewV2PublicationExecutionStatus.Completed,
        safeReason: "publication_operation_completed",
      });
      expect(begin).toHaveBeenCalledTimes(2);
      expect(begin.mock.calls[1]?.[0]).toEqual(begin.mock.calls[0]?.[0]);
      expect(fixture.gateway.applyCalls).toBe(1);
      expect(terminalize).not.toHaveBeenCalled();
      const completed = await fixture.repository.findById("publication-1");
      expect(completed?.operationAttempts).toHaveLength(1);
      expect(completed?.receipts).toHaveLength(1);
      expect(completed?.attempt.terminalOutcome).toBe(
        ReviewPublicationTerminalOutcome.Succeeded,
      );
    },
  );

  it("reconciles a committed begin with a lost ACK using the same attempt and deadlines", async () => {
    const fixture = await createFixture();
    const originalBegin = fixture.application.beginOperation.bind(
      fixture.application,
    );
    const begin = vi
      .spyOn(fixture.application, "beginOperation")
      .mockImplementationOnce(async (command) => {
        await originalBegin(command);
        throw new Error("begin_commit_ack_lost");
      });
    const terminalize = vi.spyOn(fixture.application, "terminalizeUnknown");
    const inventory = vi.spyOn(fixture.gateway, "findAllByMarker");
    const mutate = vi.spyOn(fixture.gateway, "applyOperation");

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "publication_begin_unavailable",
      },
    );
    const committed = await fixture.repository.findById("publication-1");
    const originalAttempt = committed?.operationAttempts[0];
    if (!originalAttempt) throw new Error("fixture_begin_did_not_commit");
    expect(committed?.operationAttempts).toHaveLength(1);
    expect(committed?.attempt.terminalOutcome).toBeNull();
    expect(committed?.attempt.operations[0]?.state).toBe("in_flight");
    expect(originalAttempt.state).toBe("active");
    expect(fixture.credentials.purposes).toEqual([]);
    expect(inventory).not.toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();
    expect(terminalize).not.toHaveBeenCalled();

    fixture.clock.set(new Date(initialTime.getTime() + 100));
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Completed,
        safeReason: "publication_operation_completed",
        receiptStatus: ReviewPublicationReceiptStatus.Succeeded,
      },
    );
    expect(begin).toHaveBeenCalledOnce();
    expect(fixture.credentials.purposes).toEqual([
      ReviewV2ScmCredentialPurpose.ReconcileOnly,
      ReviewV2ScmCredentialPurpose.Mutate,
    ]);
    expect(inventory.mock.invocationCallOrder[0]).toBeLessThan(
      mutate.mock.invocationCallOrder[0]!,
    );
    expect(mutate).toHaveBeenCalledOnce();
    expect(terminalize).not.toHaveBeenCalled();
    const completed = await fixture.repository.findById("publication-1");
    expect(completed?.operationAttempts).toHaveLength(1);
    expect(completed?.operationAttempts[0]).toMatchObject({
      operationAttemptId: originalAttempt.operationAttemptId,
      publicationOperationId: originalAttempt.publicationOperationId,
      claimId: originalAttempt.claimId,
      operationCapabilityId: originalAttempt.operationCapabilityId,
      effectReportId: originalAttempt.effectReportId,
      claimFencingToken: originalAttempt.claimFencingToken,
      startedAt: originalAttempt.startedAt,
      effectReportUntil: originalAttempt.effectReportUntil,
      retainUntil: originalAttempt.retainUntil,
      state: "completed",
    });
    expect(completed?.attempt.retainUntil).toEqual(
      committed?.attempt.retainUntil,
    );
    expect(completed?.attempt.operations[0]?.reconcileUntil).toEqual(
      committed?.attempt.operations[0]?.reconcileUntil,
    );
    expect(completed?.receipts).toHaveLength(1);

    await expect(
      fixture.executor.execute(executionCommand()),
    ).resolves.toMatchObject({
      status: ReviewV2PublicationExecutionStatus.AlreadyCompleted,
    });
    expect(begin).toHaveBeenCalledOnce();
    expect(mutate).toHaveBeenCalledOnce();
  });

  it("persists no-effect proof when the initial effect gate is disabled and restores terminal retries", async () => {
    const fixture = await createFixture();
    fixture.effectGate.decision =
      ReviewV2PublicationEffectGateDecision.Disabled;
    const proof = vi.spyOn(fixture.application, "proveNoEffect");
    const terminalization = vi.spyOn(fixture.application, "terminalizeUnknown");

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Terminalized,
        safeReason: "publication_effect_gate_disabled",
        terminalOutcome: ReviewPublicationTerminalOutcome.FailedNoEffect,
      },
    );
    const view = await fixture.repository.findById("publication-1");
    expect(view).toMatchObject({
      attempt: { state: "terminal", terminalOutcome: "failed_no_effect" },
      operationAttempts: [
        {
          state: "no_effect_proven",
          noEffectProofId: expect.any(String),
          noEffectProofHash: expect.stringMatching(/^[a-f0-9]{64}$/),
          noEffectReason:
            "definitely_no_effect:publication_effect_gate_disabled",
          noEffectProvenAt: initialTime,
        },
      ],
      effects: [],
      tombstones: [
        {
          finalOutcome: ReviewPublicationTerminalOutcome.FailedNoEffect,
          finalReason: "publication_effect_gate_disabled",
          lastErrorCode: "publication_effect_gate_disabled",
        },
      ],
    });
    expect(proof).toHaveBeenCalledTimes(1);
    expect(terminalization).toHaveBeenCalledTimes(1);
    expect(proof.mock.invocationCallOrder[0]).toBeLessThan(
      terminalization.mock.invocationCallOrder[0]!,
    );

    fixture.effectGate.decision = ReviewV2PublicationEffectGateDecision.Allowed;
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Terminalized,
        safeReason: "publication_failed_no_effect",
        terminalOutcome: ReviewPublicationTerminalOutcome.FailedNoEffect,
      },
    );
    expect(await fixture.repository.findById("publication-1")).toEqual(view);
    expect(proof).toHaveBeenCalledTimes(1);
    expect(terminalization).toHaveBeenCalledTimes(1);
    expect(fixture.effectGate.calls).toBe(1);
    expect(fixture.gateway.applyCalls).toBe(0);
    expect(fixture.gateway.compensationCalls).toBe(0);
  });

  it("replays durable disabled-gate proof after terminalization fails without reopening SCM", async () => {
    const fixture = await createFixture({ claimDurationMs: 1_000 });
    fixture.effectGate.decision =
      ReviewV2PublicationEffectGateDecision.Disabled;
    const proof = vi.spyOn(fixture.application, "proveNoEffect");
    const terminalization = vi
      .spyOn(fixture.application, "terminalizeUnknown")
      .mockRejectedValueOnce(new Error("terminalization_unavailable"));

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "publication_terminal_outcome_ack_unknown",
      },
    );
    const beforeRetry = await fixture.repository.findById("publication-1");
    expect(beforeRetry).toMatchObject({
      attempt: { terminalOutcome: null },
      operationAttempts: [
        {
          state: "no_effect_proven",
          noEffectReason:
            "definitely_no_effect:publication_effect_gate_disabled",
        },
      ],
      effects: [],
      tombstones: [],
    });
    const credentialsBeforeRetry = [...fixture.credentials.purposes];
    fixture.clock.set(at("2026-07-23T12:00:02.000Z"));
    fixture.effectGate.decision = ReviewV2PublicationEffectGateDecision.Allowed;
    fixture.freshness.current = changedFreshness();

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Terminalized,
        safeReason: "scm_mutation_rejected_no_effect",
        terminalOutcome: ReviewPublicationTerminalOutcome.FailedNoEffect,
      },
    );
    const afterRetry = await fixture.repository.findById("publication-1");
    expect(afterRetry?.operationAttempts).toEqual(
      beforeRetry?.operationAttempts,
    );
    expect(afterRetry).toMatchObject({
      attempt: { state: "terminal", terminalOutcome: "failed_no_effect" },
      effects: [],
      tombstones: [{ lastErrorCode: "publication_effect_gate_disabled" }],
    });
    expect(proof).toHaveBeenCalledTimes(1);
    expect(terminalization).toHaveBeenCalledTimes(2);
    expect(fixture.credentials.purposes).toEqual(credentialsBeforeRetry);
    expect(fixture.effectGate.calls).toBe(1);
    expect(fixture.gateway.applyCalls).toBe(0);
    expect(fixture.gateway.compensationCalls).toBe(0);
  });

  it("preserves prior mutation ambiguity when the effect gate becomes disabled", async () => {
    const fixture = await createFixture();
    fixture.gateway.applyError = new ReviewV2ScmMutationError(
      "scm_timeout",
      ReviewV2ScmMutationFailureOutcome.EffectMayExist,
      true,
    );
    const proof = vi.spyOn(fixture.application, "proveNoEffect");
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "scm_timeout",
      },
    );
    fixture.gateway.applyError = null;
    fixture.effectGate.decision =
      ReviewV2PublicationEffectGateDecision.Disabled;
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "publication_effect_gate_disabled",
      },
    );
    expect(proof).not.toHaveBeenCalled();
    expect(await fixture.repository.findById("publication-1")).toMatchObject({
      attempt: { terminalOutcome: null },
      operationAttempts: [{ noEffectProofId: null }],
      tombstones: [],
    });
    expect(fixture.effectGate.calls).toBe(2);
    expect(fixture.gateway.applyCalls).toBe(1);
    expect(fixture.gateway.compensationCalls).toBe(0);
  });

  it("fails closed without retrying internally when the effect gate is unavailable", async () => {
    const unavailable = await createFixture();
    const unavailableProof = vi.spyOn(unavailable.application, "proveNoEffect");
    unavailable.effectGate.decision =
      ReviewV2PublicationEffectGateDecision.Unavailable;

    await expect(
      unavailable.executor.execute(executionCommand()),
    ).resolves.toEqual({
      status: ReviewV2PublicationExecutionStatus.Retryable,
      safeReason: "publication_effect_gate_unavailable",
    });
    expect(unavailable.effectGate.calls).toBe(1);
    expect(unavailable.gateway.applyCalls).toBe(0);

    const rejected = await createFixture();
    const rejectedProof = vi.spyOn(rejected.application, "proveNoEffect");
    rejected.effectGate.error = new Error("rollout_store_unavailable");
    await expect(
      rejected.executor.execute(executionCommand()),
    ).resolves.toEqual({
      status: ReviewV2PublicationExecutionStatus.Retryable,
      safeReason: "publication_effect_gate_unavailable",
    });
    expect(rejected.effectGate.calls).toBe(1);
    expect(rejected.gateway.applyCalls).toBe(0);
    expect(unavailableProof).not.toHaveBeenCalled();
    expect(rejectedProof).not.toHaveBeenCalled();
    for (const fixture of [unavailable, rejected]) {
      expect(fixture.gateway.compensationCalls).toBe(0);
      expect(await fixture.repository.findById("publication-1")).toMatchObject({
        attempt: { terminalOutcome: null },
        operationAttempts: [{ noEffectProofId: null }],
        effects: [],
        tombstones: [],
      });
      fixture.effectGate.decision =
        ReviewV2PublicationEffectGateDecision.Allowed;
      fixture.effectGate.error = null;
      await expect(
        fixture.executor.execute(executionCommand()),
      ).resolves.toMatchObject({
        status: ReviewV2PublicationExecutionStatus.Completed,
      });
      expect(fixture.gateway.applyCalls).toBe(1);
    }
  });

  it("re-reads the effect gate immediately before duplicate cleanup", async () => {
    const fixture = await createFixture();
    const staleObject = {
      ...gatewayObject("stale-summary"),
      bodyHash: hash("9"),
      observedObjectHash: hash("4"),
    };
    fixture.gateway.pages = [{ objects: [staleObject], nextCursor: null }];
    fixture.gateway.postApplyObjects = [staleObject];
    fixture.effectGate.decisions = [
      ReviewV2PublicationEffectGateDecision.Allowed,
      ReviewV2PublicationEffectGateDecision.Unavailable,
    ];

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "publication_effect_gate_unavailable",
      },
    );

    expect(fixture.effectGate.calls).toBe(2);
    expect(fixture.gateway.applyCalls).toBe(1);
    expect(fixture.gateway.compensationCalls).toBe(0);
  });

  it("re-reads the effect gate immediately before stale-effect compensation", async () => {
    const fixture = await createFixture();
    fixture.freshness.sequence = [
      currentFreshness(),
      currentFreshness(),
      currentFreshness(),
      changedFreshness(),
      changedFreshness(),
    ];
    fixture.compensation.decision =
      ReviewV2PublicationCompensationDecision.Allowed;
    fixture.effectGate.decisions = [
      ReviewV2PublicationEffectGateDecision.Allowed,
      ReviewV2PublicationEffectGateDecision.Unavailable,
    ];

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "publication_effect_gate_unavailable",
      },
    );

    expect(fixture.effectGate.calls).toBe(2);
    expect(fixture.gateway.applyCalls).toBe(1);
    expect(fixture.gateway.compensationCalls).toBe(0);
  });

  it("records an acknowledged late effect, compensates by policy, and persists the exact terminal outcome", async () => {
    const reconcileUntil = at("2026-07-23T12:00:30.000Z");
    const fixture = await createFixture({ reconcileUntil });
    fixture.freshness.sequence = [
      currentFreshness(),
      currentFreshness(),
      currentFreshness(),
      changedFreshness(),
      changedFreshness(),
      changedFreshness(),
    ];
    fixture.compensation.decision =
      ReviewV2PublicationCompensationDecision.Allowed;
    fixture.freshness.onRead = (readCount) => {
      if (readCount === 4) fixture.clock.set(reconcileUntil);
    };

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Terminalized,
        safeReason: "stale_effect_compensated",
        terminalOutcome: "stale_compensated",
      },
    );
    expect(fixture.gateway.compensationCalls).toBe(1);
    expect(await fixture.repository.findById("publication-1")).toMatchObject({
      attempt: { terminalOutcome: "stale_compensated" },
      effects: [{ externalObjectId: "object-1" }],
      tombstones: [
        {
          finalOutcome: "stale_compensated",
          lastErrorCode: "post_mutation_freshness_changed",
        },
      ],
    });
  });

  it("terminalizes an unproven outcome after owner expiry without reopening SCM past the reconcile window", async () => {
    const fixture = await createFixture({
      reconcileUntil: at("2026-07-23T12:05:00.000Z"),
      claimDurationMs: 1_000,
    });
    fixture.gateway.applyError = new ReviewV2ScmMutationError(
      "scm_timeout",
      ReviewV2ScmMutationFailureOutcome.EffectMayExist,
      true,
    );
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "scm_timeout",
      },
    );

    fixture.clock.set(at("2026-07-23T12:06:00.000Z"));
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.TerminalUnknown,
        safeReason: "publication_terminal_unknown_manual_review_required",
      },
    );
    expect(fixture.gateway.applyCalls).toBe(1);
    expect(fixture.credentials.purposes).toEqual([
      ReviewV2ScmCredentialPurpose.Mutate,
    ]);
  });

  it("fails closed on marker identity conflicts and pagination cursor cycles", async () => {
    const markerConflict = await createFixture();
    markerConflict.gateway.pages = [
      {
        objects: [{ ...gatewayObject("foreign"), markerHash: hash("9") }],
        nextCursor: null,
      },
    ];
    await expect(
      markerConflict.executor.execute(executionCommand()),
    ).resolves.toEqual({
      status: ReviewV2PublicationExecutionStatus.ManualRequired,
      safeReason: "publication_marker_inventory_invalid",
    });
    expect(markerConflict.gateway.applyCalls).toBe(0);

    const cursorCycle = await createFixture();
    cursorCycle.gateway.pages = [
      { objects: [], nextCursor: "same" },
      { objects: [], nextCursor: "same" },
    ];
    await expect(
      cursorCycle.executor.execute(executionCommand()),
    ).resolves.toEqual({
      status: ReviewV2PublicationExecutionStatus.ManualRequired,
      safeReason: "publication_marker_inventory_invalid",
    });
    expect(cursorCycle.gateway.applyCalls).toBe(0);
  });

  it("retries only a temporary GitLab inventory failure", async () => {
    const command = {
      ...executionCommand(),
      provider: ReviewV2ScmProvider.GitLab,
    };
    const operations = [
      {
        ...operationPlan(),
        publicationKind: ReviewPublicationKind.Summary,
        effectStrategy: ReviewPublicationEffectStrategy.MutableSingleton,
      },
    ];
    const throttled = await createFixture({ operations });
    throttled.gateway.inventoryError = new ReviewV2ScmInventoryReadError(
      "gitlab_publication_read_unavailable",
      true,
    );
    await expect(throttled.executor.execute(command)).resolves.toEqual({
      status: ReviewV2PublicationExecutionStatus.Retryable,
      safeReason: "publication_marker_inventory_unavailable",
    });

    const refused = await createFixture({ operations });
    refused.gateway.inventoryError = new ReviewV2ScmInventoryReadError(
      "gitlab_publication_read_rejected",
      false,
    );
    await expect(refused.executor.execute(command)).resolves.toEqual({
      status: ReviewV2PublicationExecutionStatus.ManualRequired,
      safeReason: "publication_marker_inventory_invalid",
    });
    expect(refused.gateway.applyCalls).toBe(0);
  });

  it("fences a claim takeover immediately before apply", async () => {
    const fixture = await createFixture();
    fixture.freshness.onRead = (readCount) => {
      if (readCount === 3) {
        fixture.clock.set(at("2026-07-23T12:02:00.000Z"));
      }
    };

    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Busy,
        safeReason: "publication_claim_fenced_before_mutation",
      },
    );
    expect(fixture.gateway.applyCalls).toBe(0);
  });

  it("starts a current operation attempt after reconciling work from an expired claim", async () => {
    const fixture = await createFixture({ claimDurationMs: 1_000 });
    fixture.gateway.applyError = new ReviewV2ScmMutationError(
      "scm_timeout",
      ReviewV2ScmMutationFailureOutcome.EffectMayExist,
      true,
    );
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "scm_timeout",
      },
    );

    fixture.clock.set(at("2026-07-23T12:00:02.000Z"));
    fixture.gateway.applyError = null;
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Completed,
        safeReason: "publication_operation_completed",
        receiptStatus: ReviewPublicationReceiptStatus.Succeeded,
      },
    );

    const view = await fixture.repository.findById("publication-1");
    expect(view?.operationAttempts.map(({ state }) => state).sort()).toEqual([
      "completed",
      "stale",
    ]);
    expect(fixture.gateway.applyCalls).toBe(2);
  });

  it("does not report no-effect when takeover cannot begin its current operation attempt", async () => {
    const fixture = await createFixture({ claimDurationMs: 1_000 });
    fixture.gateway.applyError = new ReviewV2ScmMutationError(
      "scm_timeout",
      ReviewV2ScmMutationFailureOutcome.EffectMayExist,
      true,
    );
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "scm_timeout",
      },
    );

    fixture.clock.set(at("2026-07-23T12:00:02.000Z"));
    vi.spyOn(fixture.application, "beginOperation").mockRejectedValueOnce(
      new Error("begin unavailable"),
    );
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "publication_begin_gate_rejected",
      },
    );

    const view = await fixture.repository.findById("publication-1");
    expect(view?.attempt.terminalOutcome).toBeNull();
    expect(fixture.gateway.applyCalls).toBe(1);
  });

  it("keeps sibling no-effect terminalization retryable after an ambiguous operation", async () => {
    const fixture = await createFixture({
      claimDurationMs: 1_000,
      operations: pendingReviewOperationPlans(),
    });
    fixture.gateway.applyError = new ReviewV2ScmMutationError(
      "scm_timeout",
      ReviewV2ScmMutationFailureOutcome.EffectMayExist,
      true,
    );
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Retryable,
        safeReason: "scm_timeout",
      },
    );

    fixture.clock.set(at("2026-07-23T12:00:02.000Z"));
    fixture.freshness.current = changedFreshness();
    await expect(
      fixture.executor.execute(executionCommand("operation-2")),
    ).resolves.toEqual({
      status: ReviewV2PublicationExecutionStatus.Retryable,
      safeReason: "publication_live_facts_changed",
    });

    expect(await fixture.repository.findById("publication-1")).toMatchObject({
      attempt: {
        state: "publishing",
        terminalOutcome: null,
        operations: [
          { publicationOperationId: "operation-1", state: "reconciling" },
          { publicationOperationId: "operation-2", state: "planned" },
        ],
      },
      tombstones: [],
    });
  });

  it("executes the requested planned operation when a completed sibling is still current", async () => {
    const fixture = await createFixture({
      operations: independentOperationPlans(),
    });
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Completed,
        safeReason: "publication_operation_completed",
        receiptStatus: ReviewPublicationReceiptStatus.Succeeded,
      },
    );
    fixture.gateway.pages = [{ objects: [], nextCursor: null }];

    await expect(
      fixture.executor.execute(executionCommand("operation-2")),
    ).resolves.toEqual({
      status: ReviewV2PublicationExecutionStatus.Completed,
      safeReason: "publication_operation_completed",
      receiptStatus: ReviewPublicationReceiptStatus.Succeeded,
    });
    expect(fixture.gateway.applyCalls).toBe(2);
    expect(await fixture.repository.findById("publication-1")).toMatchObject({
      attempt: {
        state: "terminal",
        terminalOutcome: "succeeded",
        operations: [
          { publicationOperationId: "operation-1", state: "completed" },
          { publicationOperationId: "operation-2", state: "completed" },
        ],
      },
      receipts: [
        { publicationOperationId: "operation-1" },
        { publicationOperationId: "operation-2" },
      ],
    });
  });

  it("keeps a planned operation untouched when freshness changes after aggregate routing", async () => {
    const fixture = await createFixture({
      operations: pendingReviewOperationPlans(),
    });
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Completed,
        safeReason: "publication_operation_completed",
        receiptStatus: ReviewPublicationReceiptStatus.Succeeded,
      },
    );
    fixture.freshness.sequence = [currentFreshness(), changedFreshness()];

    await expect(
      fixture.executor.execute(executionCommand("operation-2")),
    ).resolves.toEqual({
      status: ReviewV2PublicationExecutionStatus.Retryable,
      safeReason: "publication_live_facts_changed",
    });
    expect(await fixture.repository.findById("publication-1")).toMatchObject({
      attempt: {
        state: "publishing",
        terminalOutcome: null,
        operations: [
          { publicationOperationId: "operation-1", state: "completed" },
          { publicationOperationId: "operation-2", state: "planned" },
        ],
      },
      tombstones: [],
    });
    expect(fixture.gateway.applyCalls).toBe(1);
  });

  it("reconciles and compensates a completed sibling before closing the attempt", async () => {
    const fixture = await createFixture({
      operations: pendingReviewOperationPlans(),
    });
    await expect(fixture.executor.execute(executionCommand())).resolves.toEqual(
      {
        status: ReviewV2PublicationExecutionStatus.Completed,
        safeReason: "publication_operation_completed",
        receiptStatus: ReviewPublicationReceiptStatus.Succeeded,
      },
    );

    fixture.compensation.decision =
      ReviewV2PublicationCompensationDecision.Allowed;
    fixture.freshness.current = changedFreshness();
    await expect(
      fixture.executor.execute(executionCommand("operation-2")),
    ).resolves.toEqual({
      status: ReviewV2PublicationExecutionStatus.Terminalized,
      safeReason: "stale_effect_compensated",
      terminalOutcome: ReviewPublicationTerminalOutcome.StaleCompensated,
    });

    expect(await fixture.repository.findById("publication-1")).toMatchObject({
      attempt: {
        state: "terminal",
        terminalOutcome: "stale_compensated",
        operations: [
          { publicationOperationId: "operation-1", state: "stale_compensated" },
          {
            publicationOperationId: "operation-2",
            state: "superseded_no_effect",
          },
        ],
      },
      tombstones: [
        {
          publicationOperationId: "operation-1",
          finalOutcome: "stale_compensated",
        },
        {
          publicationOperationId: "operation-2",
          finalOutcome: "superseded_no_effect",
        },
      ],
      operationAttempts: [
        {
          publicationOperationId: "operation-1",
          state: "completed",
        },
      ],
    });
    expect(fixture.gateway.compensationCalls).toBe(1);
    expect(fixture.credentials.purposes.at(-1)).toBe(
      ReviewV2ScmCredentialPurpose.ReconcileOnly,
    );
    expect(fixture.gateway.applyCalls).toBe(1);
    const aggregateReplay = {
      status: ReviewV2PublicationExecutionStatus.Terminalized,
      safeReason: "publication_stale_compensated",
      terminalOutcome: ReviewPublicationTerminalOutcome.StaleCompensated,
    } as const;
    await expect(
      fixture.executor.execute(executionCommand("operation-1")),
    ).resolves.toEqual(aggregateReplay);
    await expect(
      fixture.executor.execute(executionCommand("operation-2")),
    ).resolves.toEqual(aggregateReplay);
  });

  it("terminalizes completed sibling ambiguity after the reconcile deadline", async () => {
    const fixture = await createFixture({
      operations: pendingReviewOperationPlans().map((operation) => ({
        ...operation,
        reconcileUntil: at("2026-07-23T12:00:11.000Z"),
      })),
    });
    await fixture.executor.execute(executionCommand());
    fixture.clock.set(at("2026-07-23T12:00:12.000Z"));
    fixture.freshness.current = changedFreshness();

    await expect(
      fixture.executor.execute(executionCommand("operation-2")),
    ).resolves.toEqual({
      status: ReviewV2PublicationExecutionStatus.TerminalUnknown,
      safeReason: "publication_terminal_unknown_manual_review_required",
    });
    expect(await fixture.repository.findById("publication-1")).toMatchObject({
      attempt: {
        state: "terminal",
        terminalOutcome: "terminal_unknown",
        operations: [
          { publicationOperationId: "operation-1", state: "terminal_unknown" },
          {
            publicationOperationId: "operation-2",
            state: "superseded_no_effect",
          },
        ],
      },
      tombstones: [
        {
          publicationOperationId: "operation-1",
          finalOutcome: "terminal_unknown",
        },
        {
          publicationOperationId: "operation-2",
          finalOutcome: "superseded_no_effect",
        },
      ],
    });
  });

  it("keeps a sibling retryable while another replica owns the active claim", async () => {
    const fixture = await createFixture({
      operations: pendingReviewOperationPlans(),
    });
    fixture.gateway.applyError = new ReviewV2ScmMutationError(
      "scm_timeout",
      ReviewV2ScmMutationFailureOutcome.EffectMayExist,
      true,
    );
    await fixture.executor.execute(executionCommand());

    await expect(
      fixture.executor.execute(executionCommand("operation-2", hash("9"))),
    ).resolves.toEqual({
      status: ReviewV2PublicationExecutionStatus.Busy,
      safeReason: "publication_claim_owned_elsewhere",
    });
    expect(await fixture.repository.findById("publication-1")).toMatchObject({
      attempt: { state: "publishing", terminalOutcome: null },
      tombstones: [],
    });
  });
});

async function createFixture(
  input: {
    readonly reconcileUntil?: Date;
    readonly claimDurationMs?: number;
    readonly operations?: readonly ReviewPublicationOperationPlan[];
  } = {},
) {
  const permit = permitIdentity();
  const repository = new InMemoryReviewPublicationRepository();
  const clock = new MutableReviewPublicationClock(initialTime);
  const application = createReviewPublicationV2Application({
    clock,
    decisions: allowingReviewPublicationDecisionPorts(permit),
    attempts: repository,
    idempotency: repository,
    adjudicationEvidence: {
      async resolve() {
        return {
          status: ReviewPublicationAdjudicationEvidenceStatus.Unavailable,
          reason: "operator_adjudication_requires_live_inventory",
        } as const;
      },
    },
    commands: {
      requests: repository,
      claims: repository,
      claimRenewals: repository,
      operationBegins: repository,
      effects: repository,
      completions: repository,
      terminalizations: repository,
      adjudications: repository,
    },
    enabledCapabilities: new Set([
      ReviewPublicationCapability.Request,
      ReviewPublicationCapability.Claim,
      ReviewPublicationCapability.ClaimReconciliation,
      ReviewPublicationCapability.BeginOperation,
    ]),
  });
  const requested = await application.request({
    publicationAttemptId: "publication-1",
    requestIdHash: hash("1"),
    requestHash: hash("2"),
    permit,
    operations: input.operations ?? [operationPlan(input.reconcileUntil)],
    createdAt: initialTime,
    retainUntil: at("2026-08-23T12:00:00.000Z"),
  });
  if (requested.status !== RequestReviewPublicationStatus.Applied) {
    throw new Error("fixture_publication_request_failed");
  }
  const freshness = new MutableFreshness(currentFreshness());
  const gateway = new FakeGateway();
  const credentials = new FakeCredentials(gateway);
  const compensation = {
    decision: ReviewV2PublicationCompensationDecision.ManualOnly,
    async decide() {
      return this.decision;
    },
  };
  const effectGate = new MutableEffectGate();
  const restartExecutor = () =>
    new ExecuteReviewV2PublicationOperation(
      {
        digestUtf8: (value) =>
          createHash("sha256").update(value, "utf8").digest("hex"),
        attempts: repository,
        application,
        freshness,
        compensation,
        operationCapabilities: {
          async issue({ capability }) {
            return {
              token: "test-signed-operation-capability",
              capabilityId: capability.capabilityId,
              signingKeyId: capability.capabilitySigningKeyId,
              expiresAt: capability.effectReportUntil,
            };
          },
        },
        credentials,
        capabilityIdentity: {
          async activeSigningKeyId() {
            return "test-signing-key";
          },
        },
        effectGate,
        clock,
      },
      {
        claimDurationMs: input.claimDurationMs ?? 60_000,
        minimumMutationLeaseMs: Math.min(500, input.claimDurationMs ?? 60_000),
        maxMarkerPages: 10,
      },
    );
  return {
    application,
    clock,
    compensation,
    credentials,
    effectGate,
    executor: restartExecutor(),
    restartExecutor,
    freshness,
    gateway,
    permit,
    repository,
  };
}

class MutableFreshness {
  reads = 0;
  sequence: ReviewV2PublicationFreshnessRead[] = [];
  onRead: ((readCount: number) => void) | null = null;

  constructor(public current: ReviewV2PublicationFreshnessRead) {}

  async read(): Promise<ReviewV2PublicationFreshnessRead> {
    this.reads += 1;
    this.onRead?.(this.reads);
    return this.sequence.shift() ?? this.current;
  }
}

class MutableEffectGate {
  calls = 0;
  decision = ReviewV2PublicationEffectGateDecision.Allowed;
  decisions: ReviewV2PublicationEffectGateDecision[] = [];
  error: Error | null = null;

  async authorize(): Promise<ReviewV2PublicationEffectGateDecision> {
    this.calls += 1;
    if (this.error) throw this.error;
    return this.decisions.shift() ?? this.decision;
  }
}

class FakeCredentials {
  readonly purposes: ReviewV2ScmCredentialPurpose[] = [];

  constructor(private readonly gateway: FakeGateway) {}

  async acquire(input: { readonly purpose: ReviewV2ScmCredentialPurpose }) {
    this.purposes.push(input.purpose);
    if (input.purpose === ReviewV2ScmCredentialPurpose.Mutate) {
      return {
        purpose: input.purpose,
        gateway: this.gateway,
        async close() {},
      } as const;
    }
    return {
      purpose: input.purpose,
      gateway: {
        findAllByMarker: this.gateway.findAllByMarker.bind(this.gateway),
        markStaleOrDelete: this.gateway.markStaleOrDelete.bind(this.gateway),
      },
      async close() {},
    } as const;
  }
}

class FakeGateway implements ReviewV2ProviderPublicationClientPort {
  pages: Array<{
    readonly objects: readonly ReviewPublicationGatewayObject[];
    readonly nextCursor: string | null;
  }> = [{ objects: [], nextCursor: null }];
  inventoryError: Error | null = null;
  applyError: Error | null = null;
  objectsOnApplyError: readonly ReviewPublicationGatewayObject[] = [];
  postApplyObjects: readonly ReviewPublicationGatewayObject[] = [];
  inventorySnapshots: Array<readonly ReviewPublicationGatewayObject[]> = [];
  applyCalls = 0;
  compensationCalls = 0;
  readonly requestedCursors: Array<string | null> = [];

  async findAllByMarker(input: { readonly cursor: string | null }) {
    this.requestedCursors.push(input.cursor);
    if (this.inventoryError) throw this.inventoryError;
    if (input.cursor === null && this.inventorySnapshots.length > 0) {
      return {
        objects: this.inventorySnapshots.shift() ?? [],
        nextCursor: null,
      };
    }
    const index = input.cursor === null ? 0 : 1;
    return this.pages[index] ?? { objects: [], nextCursor: null };
  }

  async applyOperation(input: {
    readonly operation: ReviewPublicationOperationPlan;
  }) {
    this.applyCalls += 1;
    if (this.applyError) {
      this.pages = [{ objects: this.objectsOnApplyError, nextCursor: null }];
      throw this.applyError;
    }
    const object = {
      ...gatewayObject("object-1"),
      markerHash: input.operation.markerHash,
      bodyHash: input.operation.bodyHash,
    };
    this.pages = [
      { objects: [...this.postApplyObjects, object], nextCursor: null },
    ];
    return object;
  }

  async markStaleOrDelete(input: { readonly compensateCanonical: boolean }) {
    this.compensationCalls += 1;
    if (input.compensateCanonical) {
      this.pages = [{ objects: [], nextCursor: null }];
    }
    return ReviewPublicationReceiptStatus.Succeeded;
  }
}

function executionCommand(
  publicationOperationId = "operation-1",
  commandOwnerIdHash = ownerIdHash,
) {
  return {
    publicationAttemptId: "publication-1",
    publicationOperationId,
    provider: ReviewV2ScmProvider.GitHub,
    ownerIdHash: commandOwnerIdHash,
  } as const;
}

function permitIdentity(): ReviewPublicationPermitIdentity {
  return {
    workspaceId: "workspace-1",
    repositoryConnectionId: "repository-connection-1",
    scmRepositoryIdentityId: "scm-repository-1",
    pullRequestNumber: 42,
    executionId: "execution-1",
    generation: 1n,
    authorizationId: "authorization-1",
    producerReleaseId: "release-1",
    reviewedHeadSha: hash("a"),
    reviewRevisionHash: hash("b"),
    projectionHash: hash("c"),
    lifecycleStateHash: hash("d"),
    commandLedgerWatermark: 2n,
    permitEpoch: 7n,
    publicationSafetyDecisionHash: hash("f"),
    publicationNotAfter: at("2026-07-23T12:00:10.000Z"),
  };
}

function operationPlan(reconcileUntil?: Date): ReviewPublicationOperationPlan {
  return {
    publicationOperationId: "operation-1",
    publicationKind: ReviewPublicationKind.Summary,
    chunkIndex: 0,
    effectStrategy: ReviewPublicationEffectStrategy.MutableSingleton,
    role: ReviewPublicationOperationRole.Standalone,
    markerHash: hash("1"),
    bodyHash: hash("2"),
    renderPolicyVersion: 1,
    targetCommitId: hash("a"),
    reviewRevisionHash: hash("b"),
    required: true,
    dependsOnOperationId: null,
    reconcileUntil: reconcileUntil ?? at("2026-07-23T12:30:00.000Z"),
  };
}

function pendingReviewOperationPlans(): readonly ReviewPublicationOperationPlan[] {
  const create: ReviewPublicationOperationPlan = {
    ...operationPlan(),
    publicationKind: ReviewPublicationKind.PendingReviewCreate,
    effectStrategy: ReviewPublicationEffectStrategy.PendingThenSubmit,
    role: ReviewPublicationOperationRole.PendingReviewCreate,
  };
  return [
    create,
    {
      ...create,
      publicationOperationId: "operation-2",
      publicationKind: ReviewPublicationKind.PendingReviewSubmit,
      role: ReviewPublicationOperationRole.PendingReviewSubmit,
      markerHash: hash("5"),
      bodyHash: hash("6"),
      dependsOnOperationId: create.publicationOperationId,
    },
  ];
}

function independentOperationPlans(): readonly ReviewPublicationOperationPlan[] {
  const first = operationPlan();
  return [
    first,
    {
      ...first,
      publicationOperationId: "operation-2",
      chunkIndex: 1,
      markerHash: hash("5"),
      bodyHash: hash("6"),
    },
  ];
}

function gatewayObject(
  externalObjectId: string,
): ReviewPublicationGatewayObject {
  return {
    externalObjectId,
    effectKind: ReviewPublicationExternalEffectKind.MutationAcknowledged,
    markerHash: hash("1"),
    bodyHash: hash("2"),
    observedObjectHash: hash("3"),
    observedAt: initialTime,
  };
}

function currentFreshness(): ReviewV2PublicationFreshnessRead {
  return {
    status: ReviewV2PublicationFreshnessReadStatus.Available,
    snapshot: {
      baseSha: hash("1"),
      mergeBaseSha: hash("2"),
      reviewedHeadSha: hash("a"),
      reviewRevisionHash: hash("b"),
      lifecycleStateHash: hash("d"),
      commandLedgerWatermark: 2n,
      authorizationId: "authorization-1",
      producerReleaseId: "release-1",
      permitEpoch: 7n,
      publicationSafetyDecisionHash: hash("f"),
      publicationNotAfter: at("2026-07-23T12:00:10.000Z"),
    },
  };
}

function changedFreshness(): ReviewV2PublicationFreshnessRead {
  return {
    status: ReviewV2PublicationFreshnessReadStatus.Available,
    snapshot: {
      baseSha: hash("1"),
      mergeBaseSha: hash("2"),
      reviewedHeadSha: hash("9"),
      reviewRevisionHash: hash("8"),
      lifecycleStateHash: hash("7"),
      commandLedgerWatermark: 3n,
      authorizationId: "authorization-1",
      producerReleaseId: "release-1",
      permitEpoch: 7n,
      publicationSafetyDecisionHash: hash("f"),
      publicationNotAfter: at("2026-07-23T12:00:10.000Z"),
    },
  };
}

function hash(character: string): string {
  return character.repeat(64);
}

function at(value: string): Date {
  return new Date(value);
}

/** Frozen from the pre-extraction worker to protect durable replay preimages. */
function commandIdentity(command: object | undefined) {
  if (!command) throw new Error("expected_publication_command");
  return Object.fromEntries(
    Object.entries(command).filter(([key]) =>
      /(?:Id|Hash|Fence|Tombstones)$/.test(key),
    ),
  );
}
