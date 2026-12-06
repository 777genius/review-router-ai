import { Prisma, type PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import {
  BeginReviewPublicationOperationStatus,
  ReviewPublicationGateRejectedError,
  ReviewPublicationGateRejectionReason,
  type BeginReviewPublicationOperationCommand,
} from "../application/ports/review-publication-ports";
import { PrismaReviewPublicationRepository } from "../infrastructure/prisma/prisma-review-publication-repository";

describe("publication SQL transaction retries", () => {
  it.each([
    { label: "P2034", error: prismaFailure("P2034") },
    {
      label: "raw serialization",
      error: prismaFailure("P2010", { code: "40001" }),
    },
    {
      label: "raw deadlock",
      error: prismaFailure("P2010", { code: "40P01" }),
    },
    {
      label: "nested adapter serialization",
      error: prismaFailure("P2010", {
        driverAdapterError: { cause: { originalCode: "40001" } },
      }),
    },
    {
      label: "nested adapter with N/A outer code",
      error: prismaFailure("P2010", {
        code: "N/A",
        driverAdapterError: { cause: { originalCode: "40001" } },
      }),
    },
    {
      label: "nested adapter deadlock",
      error: prismaFailure("P2010", {
        driverAdapterError: { cause: { originalCode: "40P01" } },
      }),
    },
    {
      label: "ORM deadlock",
      error: prismaFailure("P2039", {
        driverAdapterError: {
          cause: { kind: "postgres", originalCode: "40P01" },
        },
      }),
    },
    {
      label: "direct adapter serialization",
      error: adapterFailure({
        kind: "TransactionWriteConflict",
        originalCode: "40001",
      }),
    },
    {
      label: "direct adapter deadlock",
      error: adapterFailure({
        kind: "TransactionWriteConflict",
        originalCode: "40P01",
      }),
    },
    {
      label: "direct adapter write conflict without SQLSTATE",
      error: adapterFailure({ kind: "TransactionWriteConflict" }),
    },
  ])(
    "reloads the persisted version after a rolled-back $label without changing begin identity",
    async ({ error }) => {
      const fixture = beginFixture([error]);
      const command = beginCommand();
      const originalCommand = structuredClone(command);

      await expect(fixture.repository.begin(command)).resolves.toEqual({
        status: BeginReviewPublicationOperationStatus.VersionConflict,
        currentVersion: 2n,
      });
      expect(fixture.transact).toHaveBeenCalledTimes(2);
      expect(fixture.transact).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
      expect(fixture.lock).toHaveBeenCalledTimes(2);
      for (const [query] of fixture.lock.mock.calls)
        expect(query.values).toEqual([command.publicationAttemptId]);
      expect(fixture.findBegin).toHaveBeenCalledTimes(2);
      expect(fixture.findBegin).toHaveBeenNthCalledWith(1, {
        where: {
          publicationOperationId_claimId_acquireRequestIdHash: {
            publicationOperationId: command.publicationOperationId,
            claimId: command.claimId,
            acquireRequestIdHash: command.acquireRequestIdHash,
          },
        },
      });
      expect(fixture.findBegin.mock.calls[1]).toEqual(
        fixture.findBegin.mock.calls[0],
      );
      expect(fixture.readAttempt).toHaveBeenCalledTimes(2);
      expect(fixture.createBegin).not.toHaveBeenCalled();
      expect(command).toEqual(originalCommand);
    },
  );

  it("allows the existing third SQL attempt after two proven rollbacks", async () => {
    const fixture = beginFixture([
      prismaFailure("P2034"),
      prismaFailure("P2034"),
    ]);
    await expect(fixture.repository.begin(beginCommand())).resolves.toEqual({
      status: BeginReviewPublicationOperationStatus.VersionConflict,
      currentVersion: 2n,
    });
    expect(fixture.transact).toHaveBeenCalledTimes(3);
    expect(fixture.readAttempt).toHaveBeenCalledTimes(3);
    expect(fixture.createBegin).not.toHaveBeenCalled();
  });

  it("exhausts exactly three SQL attempts and preserves the final rollback error", async () => {
    const finalError = prismaFailure("P2039", {
      driverAdapterError: { cause: { originalCode: "40P01" } },
    });
    const fixture = beginFixture([
      prismaFailure("P2034"),
      prismaFailure("P2010", { code: "40001" }),
      finalError,
    ]);
    await expect(fixture.repository.begin(beginCommand())).rejects.toBe(
      finalError,
    );
    expect(fixture.transact).toHaveBeenCalledTimes(3);
    expect(fixture.readAttempt).toHaveBeenCalledTimes(3);
    expect(fixture.createBegin).not.toHaveBeenCalled();
  });

  it.each([
    { label: "transaction timeout", error: prismaFailure("P2028") },
    { label: "unique violation", error: prismaFailure("P2002") },
    {
      label: "ORM connection failure with deadlock text",
      error: prismaFailure("P2039", {
        driverAdapterError: { cause: { originalCode: "08006" } },
        message: "deadlock detected 40P01",
      }),
    },
    {
      label: "ORM wrapper without driver SQLSTATE",
      error: prismaFailure("P2039", { code: "40P01" }),
    },
    {
      label: "ORM wrapper with contradictory SQLSTATE",
      error: prismaFailure("P2039", {
        code: "40001",
        driverAdapterError: { cause: { originalCode: "40P01" } },
      }),
    },
    {
      label: "ORM wrapper without a deadlock",
      error: prismaFailure("P2039", {
        driverAdapterError: { cause: { originalCode: "40001" } },
      }),
    },
    {
      label: "untyped ORM error",
      error: Object.assign(new Error("40P01"), {
        code: "P2039",
        meta: { driverAdapterError: { cause: { originalCode: "40P01" } } },
      }),
    },
    {
      label: "permission failure",
      error: prismaFailure("P2010", { code: "42501" }),
    },
    {
      label: "SQLSTATE only in diagnostic metadata",
      error: prismaFailure("P2010", {
        code: "23505",
        message: "duplicate key 40001",
      }),
    },
    {
      label: "SQLSTATE only in the error message",
      error: new Prisma.PrismaClientKnownRequestError("40001", {
        code: "P2010",
        clientVersion: "7.9.0",
      }),
    },
    {
      label: "contradictory SQLSTATE metadata",
      error: prismaFailure("P2010", {
        code: "23505",
        driverAdapterError: { cause: { originalCode: "40001" } },
      }),
    },
    {
      label: "adapter write conflict with connection failure SQLSTATE",
      error: adapterFailure({
        kind: "TransactionWriteConflict",
        originalCode: "08006",
      }),
    },
    {
      label: "adapter without a write conflict kind",
      error: adapterFailure({ originalCode: "40001" }),
    },
    {
      label: "untyped error code",
      error: Object.assign(new Error("P2034"), { code: "P2034" }),
    },
    {
      label: "network failure with unknown commit outcome",
      error: Object.assign(new Error("socket closed"), { code: "ECONNRESET" }),
    },
    {
      label: "typed domain rejection",
      error: new ReviewPublicationGateRejectedError(
        ReviewPublicationGateRejectionReason.RevisionNotCurrent,
      ),
    },
  ])("does not retry $label", async ({ error }) => {
    const fixture = beginFixture([error]);
    await expect(fixture.repository.begin(beginCommand())).rejects.toBe(error);
    expect(fixture.transact).toHaveBeenCalledOnce();
    expect(fixture.readAttempt).toHaveBeenCalledOnce();
    expect(fixture.createBegin).not.toHaveBeenCalled();
  });
});

function beginFixture(failures: readonly unknown[]) {
  const pendingFailures = [...failures];
  const lock = vi
    .fn<
      (
        query: Prisma.Sql,
      ) => Promise<readonly { publicationAttemptId: string }[]>
    >()
    .mockResolvedValue([{ publicationAttemptId: "publication-1" }]);
  const findBegin = vi
    .fn<(query: unknown) => Promise<null>>()
    .mockResolvedValue(null);
  const readAttempt = vi.fn(async () => {
    if (pendingFailures.length > 0) throw pendingFailures.shift();
    // A competing transaction has advanced the version. Every retried begin
    // must reload this fence and stop before creating an operation attempt.
    return { state: "publishing", version: 2n };
  });
  const createBegin = vi.fn();
  const transaction = {
    $queryRaw: lock,
    reviewPublicationOperationAttemptV2: {
      findUnique: findBegin,
      create: createBegin,
    },
    reviewPublicationAttemptV2: { findUniqueOrThrow: readAttempt },
  } as unknown as Prisma.TransactionClient;
  const transact = vi.fn(
    async (operation: (client: Prisma.TransactionClient) => Promise<unknown>) =>
      operation(transaction),
  );
  return {
    repository: new PrismaReviewPublicationRepository({
      $transaction: transact,
    } as unknown as PrismaClient),
    transact,
    lock,
    findBegin,
    readAttempt,
    createBegin,
  };
}

function beginCommand(): BeginReviewPublicationOperationCommand {
  return {
    publicationAttemptId: "publication-1",
    publicationOperationId: "operation-1",
    expectedAttemptVersion: 1n,
    claimId: "claim-1",
    claimFencingToken: 1n,
    acquireRequestIdHash: "a".repeat(64),
    requestHash: "b".repeat(64),
    operationAttemptId: "operation-attempt-1",
    operationCapabilityId: "operation-capability-1",
    capabilitySigningKeyId: "signing-key-1",
    effectReportId: "effect-report-1",
    startedAt: new Date("2026-07-23T12:00:00.000Z"),
    effectReportUntil: new Date("2026-07-23T12:01:00.000Z"),
    retainUntil: new Date("2026-08-23T12:00:00.000Z"),
  };
}

function prismaFailure(code: string, meta?: Record<string, unknown>) {
  return new Prisma.PrismaClientKnownRequestError("transaction failed", {
    code,
    clientVersion: "7.9.0",
    ...(meta === undefined ? {} : { meta }),
  });
}

function adapterFailure(cause: Record<string, unknown>): Error {
  return Object.assign(new Error("adapter transaction failed"), {
    name: "DriverAdapterError",
    cause,
  });
}
