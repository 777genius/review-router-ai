import { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import {
  ReviewExecutionAdmissionStatus,
  ReviewExecutionAdmissionVerdict,
  ReviewExecutionFinalizeStatus,
  ReviewExecutionPrepareStatus,
  ReviewInvocationLeaseAcquireStatus,
  ReviewObservationAttachmentStatus,
} from "../application/ports/review-execution-ports";
import { PrismaReviewExecutionStore } from "../infrastructure/prisma/prisma-review-execution-store";
import {
  isRetryableTransactionConflictError,
  isTransactionConflictError,
} from "../infrastructure/prisma/prisma-review-execution-utils";
import { ReviewInvocationLeasePurpose } from "../domain/review-execution";
import { ReviewExecutionState } from "../domain/review-execution";

describe("Prisma review execution transaction retries", () => {
  it.each([
    ["Prisma serialization abort", serializationConflict()],
    ["raw serialization abort", finalizationSqlFailure({ code: "40001" })],
    ["raw deadlock abort", finalizationSqlFailure({ code: "40P01" })],
    [
      "adapter raw serialization abort",
      finalizationSqlFailure({
        code: "N/A",
        driverAdapterError: { cause: { originalCode: "40001" } },
      }),
    ],
    [
      "ORM deadlock abort",
      finalizationOrmFailure({
        driverAdapterError: {
          cause: { kind: "postgres", originalCode: "40P01" },
        },
      }),
    ],
    ["typed adapter write conflict", driverAdapterWriteConflict()],
    [
      "typed adapter deadlock",
      Object.assign(driverAdapterWriteConflict(), {
        cause: { kind: "TransactionWriteConflict", originalCode: "40P01" },
      }),
    ],
  ])("retries finalization after a proven %s", async (_label, failure) => {
    const finalized = { status: ReviewExecutionFinalizeStatus.Finalized };
    const prisma = {
      $transaction: vi
        .fn()
        .mockRejectedValueOnce(failure)
        .mockResolvedValueOnce(finalized),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);

    await expect(store.finalizeExecution({ scope } as never)).resolves.toEqual(
      finalized,
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expectIsolationCalls(
      prisma.$transaction.mock.calls,
      Prisma.TransactionIsolationLevel.Serializable,
      2,
    );
  });

  it.each([
    [
      "unknown transaction outcome",
      new Prisma.PrismaClientKnownRequestError("transaction outcome unknown", {
        code: "P2028",
        clientVersion: "test",
      }),
    ],
    ["message-only SQL state", finalizationSqlFailure({ code: "N/A" })],
    [
      "contradictory SQL states",
      finalizationSqlFailure({
        code: "40001",
        driverAdapterError: { cause: { originalCode: "08006" } },
      }),
    ],
    [
      "adapter connection failure",
      Object.assign(driverAdapterWriteConflict(), {
        cause: { kind: "TransactionWriteConflict", originalCode: "08006" },
      }),
    ],
  ])("does not retry finalization after %s", async (_label, failure) => {
    const prisma = { $transaction: vi.fn().mockRejectedValue(failure) };
    const store = new PrismaReviewExecutionStore(prisma as never);

    // Preserve the existing terminal result, without treating it as rollback
    // proof that would authorize another transaction.
    await expect(store.finalizeExecution({ scope } as never)).resolves.toEqual({
      status: ReviewExecutionFinalizeStatus.Conflict,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["connection failure", new Error("connection lost during commit")],
    ["untyped code", { code: "P2034" }],
    [
      "ORM connection failure",
      finalizationOrmFailure({
        driverAdapterError: { cause: { originalCode: "08006" } },
      }),
    ],
    [
      "ORM wrapper without driver SQLSTATE",
      finalizationOrmFailure({ code: "40P01" }),
    ],
    [
      "ORM contradictory SQLSTATE",
      finalizationOrmFailure({
        code: "40001",
        driverAdapterError: { cause: { originalCode: "40P01" } },
      }),
    ],
    [
      "ORM wrapper without a deadlock",
      finalizationOrmFailure({
        driverAdapterError: { cause: { originalCode: "40001" } },
      }),
    ],
    [
      "untyped ORM error",
      Object.assign(new Error("40P01"), {
        code: "P2039",
        meta: { driverAdapterError: { cause: { originalCode: "40P01" } } },
      }),
    ],
  ])("propagates finalization %s without retrying", async (_label, failure) => {
    const prisma = { $transaction: vi.fn().mockRejectedValue(failure) };
    const store = new PrismaReviewExecutionStore(prisma as never);

    await expect(store.finalizeExecution({ scope } as never)).rejects.toBe(
      failure,
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["serialization", serializationConflict()],
    [
      "ORM deadlock",
      finalizationOrmFailure({
        driverAdapterError: {
          cause: { kind: "postgres", originalCode: "40P01" },
        },
      }),
    ],
  ])(
    "bounds finalization %s retries and preserves terminal domain conflicts",
    async (_label, failure) => {
      const prisma = {
        $transaction: vi.fn().mockRejectedValue(failure),
      };
      const store = new PrismaReviewExecutionStore(prisma as never);
      await expect(
        store.finalizeExecution({ scope } as never),
      ).resolves.toEqual({
        status: ReviewExecutionFinalizeStatus.Conflict,
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(5);
      expectIsolationCalls(
        prisma.$transaction.mock.calls,
        Prisma.TransactionIsolationLevel.Serializable,
        5,
      );

      prisma.$transaction.mockReset().mockResolvedValue({
        status: ReviewExecutionFinalizeStatus.Conflict,
      });
      await expect(
        store.finalizeExecution({ scope } as never),
      ).resolves.toEqual({
        status: ReviewExecutionFinalizeStatus.Conflict,
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    {
      activated: false,
      expectedIdentity: { providerVoteIdentityHash: "vote-identity" },
    },
    {
      activated: true,
      expectedIdentity: {
        ...scope,
        providerInvocationKey: "provider-invocation",
      },
    },
  ])(
    "selects the $activated production flight observation identity",
    async ({ activated, expectedIdentity }) => {
      const findMany = vi.fn().mockResolvedValue([]);
      const transaction = {
        $queryRaw: vi
          .fn()
          .mockResolvedValueOnce([{ epochMs: 1_775_203_200_000n }])
          .mockResolvedValueOnce([{ locked: true }])
          .mockResolvedValueOnce([{ activated }]),
        reviewInvocationLeaseV2: { findMany },
      };
      const prisma = {
        $transaction: vi.fn(
          async (operation: (client: typeof transaction) => unknown) =>
            operation(transaction),
        ),
      };
      const store = new PrismaReviewExecutionStore(prisma as never);

      await expect(
        store.observeActiveInvocationFlight({
          scope,
          providerInvocationKey: "provider-invocation",
          providerVoteIdentityHash: "vote-identity",
          requestedAt: new Date("2026-04-02T00:00:00.000Z"),
        }),
      ).resolves.toMatchObject({ flight: null });

      expect(findMany).toHaveBeenCalledWith({
        where: {
          ...expectedIdentity,
          purpose: "provider_execution",
          state: "active",
        },
        orderBy: { leaseId: "asc" },
        take: 2,
      });
    },
  );

  it("fences the rollout-state read behind the shared fleet cutover lock", async () => {
    let releaseCutoverFence!: () => void;
    const cutoverFence = new Promise<void>((resolve) => {
      releaseCutoverFence = resolve;
    });
    const findMany = vi.fn().mockResolvedValue([]);
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([{ epochMs: 1_775_203_200_000n }])
      .mockImplementationOnce((query: TemplateStringsArray) => {
        expect(query.join(" ")).toContain(
          "pg_advisory_xact_lock_shared(1381126735, 1381192279)",
        );
        return cutoverFence;
      })
      .mockResolvedValueOnce([{ activated: true }]);
    const transaction = {
      $queryRaw: queryRaw,
      reviewInvocationLeaseV2: { findMany },
    };
    const prisma = {
      $transaction: vi.fn(
        async (operation: (client: typeof transaction) => unknown) =>
          operation(transaction),
      ),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);

    const observation = store.observeActiveInvocationFlight({
      scope,
      providerInvocationKey: "provider-invocation",
      providerVoteIdentityHash: "vote-identity",
      requestedAt: new Date("2026-04-02T00:00:00.000Z"),
    });
    await vi.waitFor(() => expect(queryRaw).toHaveBeenCalledTimes(2));

    expect(findMany).not.toHaveBeenCalled();
    releaseCutoverFence();
    await expect(observation).resolves.toMatchObject({ flight: null });
    expect(queryRaw).toHaveBeenCalledTimes(3);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          ...scope,
          providerInvocationKey: "provider-invocation",
        }),
      }),
    );
  });

  it("uses read committed for scope-local preparation and admission but serializable for lease fencing", async () => {
    const prisma = {
      $transaction: vi
        .fn()
        .mockResolvedValueOnce({
          status: ReviewExecutionPrepareStatus.Prepared,
        })
        .mockResolvedValueOnce({
          status: ReviewExecutionAdmissionStatus.Admitted,
        })
        .mockResolvedValueOnce({
          status: ReviewInvocationLeaseAcquireStatus.Acquired,
        }),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);

    await store.prepareExecution({ scope } as never);
    await store.confirmAdmission({ scope } as never);
    await store.acquireLease({ scope } as never);

    expect(prisma.$transaction.mock.calls.map((call) => call[1])).toEqual([
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    ]);
  });

  it("retries admission transaction write conflicts with a fresh transaction", async () => {
    const prisma = {
      $transaction: vi
        .fn()
        .mockRejectedValueOnce(driverAdapterWriteConflict())
        .mockResolvedValueOnce({
          status: ReviewExecutionAdmissionStatus.Admitted,
        }),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);

    await expect(store.confirmAdmission({ scope } as never)).resolves.toEqual({
      status: ReviewExecutionAdmissionStatus.Admitted,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it("reconciles an exact admission after bounded conflicts are exhausted", async () => {
    const prisma = {
      $transaction: vi.fn().mockRejectedValue(serializationConflict()),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);
    const snapshot = {
      execution: {
        ...scope,
        executionId: "execution-1",
        authorizationId: "authorization-1",
        mutationEpoch: 1n,
        revision,
        state: ReviewExecutionState.Running,
      },
      stream: { activeExecutionId: "execution-1" },
    };
    vi.spyOn(store, "findExecution").mockResolvedValue(snapshot as never);

    await expect(store.confirmAdmission(admissionCommand())).resolves.toEqual({
      status: ReviewExecutionAdmissionStatus.Restored,
      snapshot,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(5);
    expectIsolationCalls(
      prisma.$transaction.mock.calls,
      Prisma.TransactionIsolationLevel.ReadCommitted,
      5,
    );
  });

  it("fails admission closed when exhausted conflicts cannot be reconciled", async () => {
    const prisma = {
      $transaction: vi.fn().mockRejectedValue(driverAdapterWriteConflict()),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);
    vi.spyOn(store, "findExecution").mockResolvedValue(null);

    await expect(store.confirmAdmission(admissionCommand())).resolves.toEqual({
      status: ReviewExecutionAdmissionStatus.ConcurrencyConflict,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(5);
    expectIsolationCalls(
      prisma.$transaction.mock.calls,
      Prisma.TransactionIsolationLevel.ReadCommitted,
      5,
    );
  });

  it("propagates non-serialization admission failures without retrying", async () => {
    const failure = new Error("database unavailable");
    const prisma = {
      $transaction: vi.fn().mockRejectedValue(failure),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);

    await expect(store.confirmAdmission({} as never)).rejects.toBe(failure);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it("retries prepare serialization conflicts with a fresh transaction", async () => {
    const scheduledDelays: number[] = [];
    const timeout = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      callback: () => void,
      delay?: number,
    ) => {
      scheduledDelays.push(delay ?? 0);
      callback();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout);
    const prisma = {
      $transaction: vi
        .fn()
        .mockRejectedValueOnce(serializationConflict())
        .mockRejectedValueOnce(serializationConflict())
        .mockResolvedValueOnce({
          status: ReviewExecutionPrepareStatus.Prepared,
        }),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);

    await expect(store.prepareExecution({ scope } as never)).resolves.toEqual({
      status: ReviewExecutionPrepareStatus.Prepared,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
    expect(scheduledDelays).toHaveLength(2);
    expect(scheduledDelays[0]).toBeGreaterThanOrEqual(16);
    expect(scheduledDelays[0]).toBeLessThan(32);
    expect(scheduledDelays[1]).toBeGreaterThanOrEqual(32);
    expect(scheduledDelays[1]).toBeLessThan(64);
    timeout.mockRestore();
  });

  it("reconciles prepare after bounded serialization retries are exhausted", async () => {
    const prisma = {
      $transaction: vi
        .fn()
        .mockRejectedValueOnce(serializationConflict())
        .mockRejectedValueOnce(serializationConflict())
        .mockRejectedValueOnce(serializationConflict())
        .mockRejectedValueOnce(serializationConflict())
        .mockRejectedValueOnce(serializationConflict())
        .mockResolvedValueOnce(null),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);

    await expect(store.prepareExecution({ scope } as never)).resolves.toEqual({
      status: ReviewExecutionPrepareStatus.ConcurrencyConflict,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(6);
    expectIsolationCalls(
      prisma.$transaction.mock.calls,
      Prisma.TransactionIsolationLevel.ReadCommitted,
      5,
    );
    expect(prisma.$transaction.mock.calls[5]?.[1]).toBeUndefined();
  });

  it("retries acquire serialization conflicts before returning the result", async () => {
    const prisma = {
      $transaction: vi
        .fn()
        .mockRejectedValueOnce(serializationConflict())
        .mockRejectedValueOnce(serializationConflict())
        .mockResolvedValueOnce({
          status: ReviewInvocationLeaseAcquireStatus.Acquired,
        }),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);

    await expect(store.acquireLease({ scope } as never)).resolves.toEqual({
      status: ReviewInvocationLeaseAcquireStatus.Acquired,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
  });

  it("retries the Prisma adapter transaction write conflict shape", async () => {
    const prisma = {
      $transaction: vi
        .fn()
        .mockRejectedValueOnce(driverAdapterWriteConflict())
        .mockResolvedValueOnce({
          status: ReviewInvocationLeaseAcquireStatus.Acquired,
        }),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);

    await expect(store.acquireLease({ scope } as never)).resolves.toEqual({
      status: ReviewInvocationLeaseAcquireStatus.Acquired,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it("reconciles acquire after bounded serialization retries are exhausted", async () => {
    const scheduledDelays: number[] = [];
    const timeout = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      callback: () => void,
      delay?: number,
    ) => {
      scheduledDelays.push(delay ?? 0);
      callback();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout);
    const prisma = {
      $transaction: vi.fn().mockRejectedValue(serializationConflict()),
      reviewInvocationLeaseV2: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    const store = new PrismaReviewExecutionStore(prisma as never);
    vi.spyOn(store, "findExecution").mockResolvedValue({
      execution: { generation: 1n },
    } as never);

    await expect(
      store.acquireLease({
        scope,
        purpose: ReviewInvocationLeasePurpose.ProviderExecution,
      } as never),
    ).resolves.toEqual({ status: ReviewInvocationLeaseAcquireStatus.Busy });
    expect(prisma.$transaction).toHaveBeenCalledTimes(10);
    expectIsolationCalls(
      prisma.$transaction.mock.calls,
      Prisma.TransactionIsolationLevel.Serializable,
      10,
    );
    expect(scheduledDelays).toHaveLength(9);
    expect(scheduledDelays.every((delay) => delay <= 512)).toBe(true);
    expect(
      scheduledDelays.reduce((total, delay) => total + delay, 0),
    ).toBeLessThanOrEqual(3_035);
    timeout.mockRestore();
  });

  it("propagates non-serialization acquire failures without retrying", async () => {
    const failure = new Error("database unavailable");
    const prisma = {
      $transaction: vi.fn().mockRejectedValue(failure),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);

    await expect(store.acquireLease({ scope } as never)).rejects.toBe(failure);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it("retries serialization conflicts before returning the attachment result", async () => {
    const prisma = {
      $transaction: vi
        .fn()
        .mockRejectedValueOnce(serializationConflict())
        .mockRejectedValueOnce(serializationConflict())
        .mockResolvedValueOnce({
          status: ReviewObservationAttachmentStatus.Attached,
        }),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);

    await expect(store.attachObservation({} as never)).resolves.toEqual({
      status: ReviewObservationAttachmentStatus.Attached,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
  });

  it("does not misreport an exhausted serialization conflict as a domain conflict", async () => {
    const conflict = serializationConflict();
    const prisma = {
      $transaction: vi.fn().mockRejectedValue(conflict),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);

    await expect(store.attachObservation({} as never)).rejects.toBe(conflict);
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
  });

  it("throws after exhausting Prisma adapter transaction write conflict retries", async () => {
    const conflict = driverAdapterWriteConflict();
    const prisma = {
      $transaction: vi.fn().mockRejectedValue(conflict),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);

    await expect(store.attachObservation({} as never)).rejects.toBe(conflict);
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
  });

  it("accepts only proven Prisma transaction rollback conflicts", () => {
    expect(
      isTransactionConflictError(
        new Prisma.PrismaClientKnownRequestError(
          "transaction outcome unknown",
          {
            code: "P2028",
            clientVersion: "test",
          },
        ),
      ),
    ).toBe(false);
    expect(isTransactionConflictError(driverAdapterWriteConflict())).toBe(true);
    expect(isTransactionConflictError(serializationConflict())).toBe(true);
    expect(
      isTransactionConflictError(
        Object.assign(new Error("TransactionWriteConflict"), {
          name: "DriverAdapterError",
          cause: { kind: "ConnectionError" },
        }),
      ),
    ).toBe(false);
    expect(
      isTransactionConflictError(
        Object.assign(new Error("TransactionWriteConflict"), {
          cause: { kind: "TransactionWriteConflict" },
        }),
      ),
    ).toBe(false);
    expect(
      isTransactionConflictError({
        name: "DriverAdapterError",
        cause: { kind: "TransactionWriteConflict" },
      }),
    ).toBe(false);
    expect(
      isTransactionConflictError(
        Object.assign(new Error("TransactionWriteConflict"), {
          name: "DriverAdapterError",
          cause: "TransactionWriteConflict",
        }),
      ),
    ).toBe(false);
  });

  it("authorizes retries only from structured SQL rollback evidence", () => {
    expect(isRetryableTransactionConflictError(serializationConflict())).toBe(
      true,
    );
    expect(
      isRetryableTransactionConflictError(
        finalizationSqlFailure({ code: "40001" }),
      ),
    ).toBe(true);
    expect(
      isRetryableTransactionConflictError(
        finalizationSqlFailure({
          code: "N/A",
          driverAdapterError: { cause: { originalCode: "40P01" } },
        }),
      ),
    ).toBe(true);
    expect(
      isRetryableTransactionConflictError(
        finalizationSqlFailure({ code: "N/A" }),
      ),
    ).toBe(false);
    expect(
      isRetryableTransactionConflictError(
        finalizationSqlFailure({
          code: "23505",
          message: "duplicate key 40001",
        }),
      ),
    ).toBe(false);
    expect(
      isRetryableTransactionConflictError(
        finalizationSqlFailure({
          code: "23505",
          driverAdapterError: { cause: { originalCode: "40001" } },
        }),
      ),
    ).toBe(false);
    expect(
      isRetryableTransactionConflictError(
        finalizationOrmFailure({
          driverAdapterError: {
            cause: { kind: "postgres", originalCode: "40P01" },
          },
        }),
      ),
    ).toBe(true);
    expect(
      isRetryableTransactionConflictError(
        finalizationOrmFailure({
          driverAdapterError: { cause: { originalCode: "40001" } },
        }),
      ),
    ).toBe(false);
    expect(
      isRetryableTransactionConflictError(
        new Prisma.PrismaClientKnownRequestError(
          "transaction outcome unknown",
          {
            code: "P2028",
            clientVersion: "test",
          },
        ),
      ),
    ).toBe(false);
    expect(
      isRetryableTransactionConflictError(driverAdapterWriteConflict()),
    ).toBe(true);
    expect(
      isRetryableTransactionConflictError(
        Object.assign(driverAdapterWriteConflict(), {
          cause: { kind: "TransactionWriteConflict", originalCode: "08006" },
        }),
      ),
    ).toBe(false);
  });

  it("maps the retired vote-lane index P2002 to busy while a live incumbent holds the lane", async () => {
    const prisma = {
      $transaction: vi
        .fn()
        .mockRejectedValueOnce(legacyProviderLaneConflict())
        .mockResolvedValueOnce(false),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);

    await expect(
      store.acquireLease({
        purpose: ReviewInvocationLeasePurpose.ProviderExecution,
      } as never),
    ).resolves.toEqual({ status: ReviewInvocationLeaseAcquireStatus.Busy });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it("retries after reclaiming a stale incumbent behind the retired vote-lane index P2002", async () => {
    const prisma = {
      $transaction: vi
        .fn()
        .mockRejectedValueOnce(legacyProviderLaneConflict())
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce({
          status: ReviewInvocationLeaseAcquireStatus.Acquired,
        }),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);

    await expect(
      store.acquireLease({
        purpose: ReviewInvocationLeasePurpose.ProviderExecution,
      } as never),
    ).resolves.toEqual({ status: ReviewInvocationLeaseAcquireStatus.Acquired });
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
  });

  it("does not map an unverified single-column P2002 directly to legacy busy", async () => {
    const prisma = {
      $transaction: vi
        .fn()
        .mockRejectedValueOnce(unverifiedUniqueConflict())
        .mockResolvedValueOnce(null),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);

    await expect(
      store.acquireLease({
        purpose: ReviewInvocationLeasePurpose.ProviderExecution,
      } as never),
    ).resolves.toEqual({ status: ReviewInvocationLeaseAcquireStatus.Missing });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });
});

function expectIsolationCalls(
  calls: readonly unknown[][],
  isolationLevel: Prisma.TransactionIsolationLevel,
  count: number,
) {
  expect(calls.slice(0, count).map((call) => call[1])).toEqual(
    Array.from({ length: count }, () => ({ isolationLevel })),
  );
}

function serializationConflict() {
  return new Prisma.PrismaClientKnownRequestError("serialization conflict", {
    code: "P2034",
    clientVersion: "test",
  });
}

function finalizationSqlFailure(meta: Record<string, unknown>) {
  return new Prisma.PrismaClientKnownRequestError("raw query error 40001", {
    code: "P2010",
    clientVersion: "test",
    meta,
  });
}

function finalizationOrmFailure(meta: Record<string, unknown>) {
  return new Prisma.PrismaClientKnownRequestError("database error 40P01", {
    code: "P2039",
    clientVersion: "7.9.0",
    meta,
  });
}

function driverAdapterWriteConflict() {
  return Object.assign(new Error("TransactionWriteConflict"), {
    name: "DriverAdapterError",
    cause: { kind: "TransactionWriteConflict" },
  });
}

function legacyProviderLaneConflict() {
  return new Prisma.PrismaClientKnownRequestError("legacy lane conflict", {
    code: "P2002",
    clientVersion: "test",
    meta: {
      target: "ReviewInvocationLeaseV2_one_active_provider_vote_lane",
    },
  });
}

function unverifiedUniqueConflict() {
  return new Prisma.PrismaClientKnownRequestError("some unique conflict", {
    code: "P2002",
    clientVersion: "test",
    meta: { target: ["providerVoteIdentityHash"] },
  });
}

const scope = {
  workspaceId: "workspace-1",
  repositoryConnectionId: "repository-connection-1",
  scmRepositoryIdentityId: "repository-1",
  pullRequestNumber: 1,
};

const revision = {
  baseSha: "base",
  mergeBaseSha: "merge-base",
  headSha: "head",
  reviewRevisionHash: "revision",
};

function admissionCommand() {
  return {
    scope,
    executionId: "execution-1",
    expectedStreamVersion: 1n,
    authorizationId: "authorization-1",
    mutationEpoch: 1n,
    requestedRevision: revision,
    observedRevision: revision,
    verdict: ReviewExecutionAdmissionVerdict.Current,
    checkedAt: new Date(),
  };
}

describe("staged pair input admission", () => {
  it("fails before any SQL when a legacy input admission adapter is configured", async () => {
    const lock = vi.fn();
    const admit = vi.fn();
    const query = vi.fn();
    const store = new PrismaReviewExecutionStore({} as never, {
      inputAdmission: { lock, admit },
    });
    await expect(
      store.acquireStagedPairLeaseWithinTransaction(
        { $queryRaw: query } as never,
        {} as never,
      ),
    ).rejects.toThrow("staged_pair_input_admission_unsupported");
    expect(lock).not.toHaveBeenCalled();
    expect(admit).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });
});

describe("staged per-invocation lease guards", () => {
  it("isolates overlapping uses of the same raw command and clears each guard", async () => {
    const tx = {} as never;
    const prisma = {
      $transaction: vi.fn(async (body: (tx: never) => Promise<unknown>) =>
        body(tx),
      ),
    };
    const store = new PrismaReviewExecutionStore(prisma as never);
    const raw = {
      scope: { ...scope },
      limits: { profileId: "profile" },
      purpose: ReviewInvocationLeasePurpose.ProviderExecution,
      now: new Date("2026-01-01T00:00:00Z"),
      expiresAt: new Date("2026-01-01T00:01:00Z"),
      resultReportUntil: new Date("2026-01-01T00:02:00Z"),
      retainUntil: new Date("2026-01-02T00:00:00Z"),
    } as never;
    const snapshots: any[] = [];
    const seen: string[] = [];
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const body = vi
      .spyOn(store as any, "acquireLeaseBodyWithinTransaction")
      .mockImplementation(async (_tx, command: any) => {
        snapshots.push(command);
        await wait;
        expect(command.scope.workspaceId).toBe("workspace-1");
        expect(command.now.toISOString()).toBe("2026-01-01T00:00:00.000Z");
        return { status: ReviewInvocationLeaseAcquireStatus.Busy };
      });
    const makeGuard = (name: string) => ({
      lock: vi.fn(async () => ({
        validate: async () => {
          seen.push(name);
        },
        close: () => {
          seen.push(name + "-closed");
        },
      })),
    });
    const a = makeGuard("a"),
      b = makeGuard("b");
    const first = store.acquireLease(raw, { guard: a });
    const second = store.acquireLease(raw, { guard: b });
    release();
    await Promise.all([first, second]);
    expect(snapshots).toHaveLength(2);
    expect(snapshots[0]).toBe(snapshots[1]);
    expect(seen.sort()).toEqual(["a", "a-closed", "b", "b-closed"]);
    await store.acquireLease(snapshots[0]);
    expect(a.lock).toHaveBeenCalledTimes(1);
    expect(b.lock).toHaveBeenCalledTimes(1);
    body.mockRestore();
  });
});
