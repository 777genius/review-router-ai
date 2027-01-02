import { describe, expect, it, vi } from "vitest";
import { ProviderNeutralReviewV2ScmCredentialRouter } from "../infrastructure/scm/review-publication-credential-router";
import {
  ReviewPublicationKind,
  ReviewPublicationEffectStrategy,
  ReviewPublicationOperationRole,
  ReviewPublicationOperationState,
  ReviewPublicationReceiptStatus,
  type ReviewPublicationOperation,
} from "../domain/review-publication-attempt";
import {
  ReviewV2ScmCredentialPurpose,
  ReviewV2ScmProvider,
} from "../application/ports/review-publication-execution-ports";

const operation: ReviewPublicationOperation = {
  publicationOperationId: "summary-1",
  publicationAttemptId: "attempt-1",
  publicationKind: ReviewPublicationKind.Summary,
  chunkIndex: 0,
  effectStrategy: ReviewPublicationEffectStrategy.MutableSingleton,
  role: ReviewPublicationOperationRole.Standalone,
  state: ReviewPublicationOperationState.Planned,
  markerHash: "a".repeat(64),
  bodyHash: "b".repeat(64),
  renderPolicyVersion: 1,
  targetCommitId: "c".repeat(40),
  reviewRevisionHash: "d".repeat(64),
  required: true,
  dependsOnOperationId: null,
  reconcileUntil: new Date("2026-12-26T12:00:00Z"),
};

function fixture(
  provider: string = "summary-only-test",
  kinds?: readonly ReviewPublicationKind[],
) {
  const client = {
    findAllByMarker: vi.fn(async () => ({ objects: [], nextCursor: null })),
    applyOperation: vi.fn(
      async () => ({ externalObjectId: "note-1" }) as never,
    ),
    markStaleOrDelete: vi.fn(
      async () => ReviewPublicationReceiptStatus.Succeeded,
    ),
  };
  const close = vi.fn(async () => {});
  const acquireClient = vi.fn(async () => ({ client, close }));
  const verify = vi.fn(async () => {});
  const router = new ProviderNeutralReviewV2ScmCredentialRouter(
    [
      {
        provider,
        ...(kinds === undefined ? {} : { supportedPublicationKinds: kinds }),
        acquireClient,
      },
    ],
    { verify },
  );
  // Opaque authority facts are delegated to the verifier, which this unit replaces.
  const input = {
    provider,
    purpose: ReviewV2ScmCredentialPurpose.Mutate,
    operation,
    permit: {} as never,
    capability: {} as never,
    claim: {} as never,
    signedCapability: {} as never,
  };
  return { client, close, acquireClient, verify, router, input };
}

describe("publication adapter capabilities", () => {
  it("publishes a test-only source's single final note without inline, pending review, or checks", async () => {
    const f = fixture("summary-only-test", [ReviewPublicationKind.Summary]);
    const session = await f.router.acquire(f.input);
    expect(f.verify).toHaveBeenCalledOnce();
    expect(session.purpose).toBe(ReviewV2ScmCredentialPurpose.Mutate);
    if (session.purpose !== ReviewV2ScmCredentialPurpose.Mutate)
      throw new Error("scope");
    await expect(
      session.gateway.applyOperation({
        operation,
        capability: f.input.capability,
      }),
    ).resolves.toMatchObject({ externalObjectId: "note-1" });
    expect(f.client.applyOperation).toHaveBeenCalledOnce();
    await session.close();
    expect(f.close).toHaveBeenCalledOnce();
  });

  it.each(
    Object.values(ReviewPublicationKind).filter(
      (kind) => kind !== ReviewPublicationKind.Summary,
    ),
  )("refuses unsupported %s before credentials", async (publicationKind) => {
    const f = fixture("summary-only-test", [ReviewPublicationKind.Summary]);
    await expect(
      f.router.acquire({
        ...f.input,
        operation: { ...operation, publicationKind },
      }),
    ).rejects.toThrow("operation_unsupported");
    expect(f.acquireClient).not.toHaveBeenCalled();
    expect(f.verify).not.toHaveBeenCalled();
  });

  it("does not infer capabilities for unregistered extension semantics", async () => {
    const f = fixture();
    await expect(f.router.acquire(f.input)).rejects.toThrow(
      "operation_unsupported",
    );
    expect(f.acquireClient).not.toHaveBeenCalled();
  });

  it.each([
    ReviewPublicationKind.PendingReviewCreate,
    ReviewPublicationKind.ManagedCheck,
    ReviewPublicationKind.PrDescription,
  ])("refuses GitLab %s before credentials", async (publicationKind) => {
    const f = fixture(ReviewV2ScmProvider.GitLab);
    await expect(
      f.router.acquire({
        ...f.input,
        operation: { ...operation, publicationKind },
      }),
    ).rejects.toThrow("operation_unsupported");
    expect(f.acquireClient).not.toHaveBeenCalled();
  });

  it("keeps marker reads and mutations bound to the verified operation", async () => {
    const f = fixture("summary-only-test", [ReviewPublicationKind.Summary]);
    const session = await f.router.acquire(f.input);
    if (session.purpose !== ReviewV2ScmCredentialPurpose.Mutate)
      throw new Error("scope");
    const changed = { ...operation, markerHash: "e".repeat(64) };
    expect(() =>
      session.gateway.findAllByMarker({ operation: changed, cursor: null }),
    ).toThrow("operation_mismatch");
    expect(() =>
      session.gateway.applyOperation({
        operation: changed,
        capability: f.input.capability,
      }),
    ).toThrow("operation_mismatch");
    expect(f.client.findAllByMarker).not.toHaveBeenCalled();
    expect(f.client.applyOperation).not.toHaveBeenCalled();
  });

  it("does not acquire credentials after authority verification fails", async () => {
    const f = fixture("summary-only-test", [ReviewPublicationKind.Summary]);
    f.verify.mockRejectedValueOnce(new Error("revoked"));
    await expect(f.router.acquire(f.input)).rejects.toThrow("revoked");
    expect(f.acquireClient).not.toHaveBeenCalled();
  });
});
