import { describe, expect, it, vi } from "vitest";
import { progressCommentMinEditIntervalMs } from "@reviewrouter/features-review-progress";
import { PrismaReviewProgressPublicationStore } from "./review-progress-store";

const now = new Date("2026-08-12T12:00:00.000Z");

it("schedules a fenced, nonterminal partial status only while a matching publication is uncertain", async () => {
  let snapshot: Record<string, unknown> = {
    schemaVersion: 1,
    phase: "assembling",
    terminal: "none",
    counts: {
      requiredTotal: 1,
      requiredCompleted: 0,
      requiredExhausted: 1,
      requiredCancelled: 0,
    },
  };
  let head = "a".repeat(40);
  let settled = false;
  let uncertain = false;
  const progressUpdate = vi.fn(
    async ({ data }: { data: { snapshotJson: Record<string, unknown> } }) => {
      snapshot = data.snapshotJson;
    },
  );
  const publicationUpdate = vi.fn(async () => ({}));
  const transaction = {
    reviewExecutionV2: {
      findUnique: async () => ({
        executionId: "execution-1",
        state: "partial",
      }),
    },
    reviewCompletionProcess: {
      findUnique: async () => ({ publicationAttemptId: "attempt-1" }),
    },
    reviewPublicationAttemptV2: {
      findUnique: async () => ({
        executionId: "execution-1",
        generation: 7n,
        reviewedHeadSha: head,
        state: settled ? "terminal" : "publishing",
        terminalOutcome: settled ? "succeeded" : null,
      }),
    },
    reviewPublicationOperationV2: {
      count: async () => (!settled && uncertain ? 1 : 0),
    },
    reviewExecutionProgressV1: {
      findUnique: async () => ({
        executionId: "execution-1",
        workspaceId: "w",
        repositoryConnectionId: "r",
        scmRepositoryIdentityId: "i",
        pullRequestNumber: 1,
        generation: 7n,
        headSha: "a".repeat(40),
        planHash: "b".repeat(64),
        terminalOutcome: null,
        snapshotJson: snapshot,
      }),
      update: progressUpdate,
    },
    reviewProgressPublicationV1: {
      findUnique: async () => ({
        activeExecutionId: "execution-1",
        activeGeneration: 7n,
        activeHeadSha: "a".repeat(40),
        activePlanHash: "b".repeat(64),
        desiredVersion: 73n,
      }),
      update: publicationUpdate,
    },
  };
  const store = new PrismaReviewProgressPublicationStore({
    $transaction: async (fn: (tx: unknown) => unknown) => fn(transaction),
  } as never);
  const input = { executionIds: ["execution-1"], now };
  await expect(store.promoteSettledExecutions(input)).resolves.toBe(0);
  expect(snapshot).not.toHaveProperty("publicationChecking");
  expect(publicationUpdate).not.toHaveBeenCalled();
  uncertain = true;
  head = "c".repeat(40);
  await expect(store.promoteSettledExecutions(input)).resolves.toBe(0);
  head = "a".repeat(40);
  await expect(store.promoteSettledExecutions(input)).resolves.toBe(1);
  expect(snapshot).toMatchObject({
    phase: "assembling",
    terminal: "none",
    publicationChecking: true,
  });
  expect(publicationUpdate).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ desiredVersion: 74n }),
    }),
  );
  await expect(store.promoteSettledExecutions(input)).resolves.toBe(0);
  expect(publicationUpdate).toHaveBeenCalledTimes(1);
  settled = true;
  await expect(store.promoteSettledExecutions(input)).resolves.toBe(1);
  expect(progressUpdate).toHaveBeenLastCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        phase: "terminal",
        terminalOutcome: "complete_with_gaps",
      }),
    }),
  );
  expect(snapshot).not.toHaveProperty("publicationChecking");
});

function settledAttempt(outcome: "succeeded" | "failed_no_effect") {
  return {
    publicationAttemptId: "attempt-1",
    executionId: "execution-1",
    generation: 7n,
    reviewedHeadSha: "a".repeat(40),
    state: "terminal",
    terminalOutcome: outcome,
  };
}

/** The finalized artifact whose projection the summary was rendered from. */
function publishedArtifact(
  summary: "complete" | "incomplete",
  overrides: { generation?: bigint } = {},
) {
  return {
    generation: overrides.generation ?? 7n,
    reviewedHeadSha: "a".repeat(40),
    coverageState: "completed",
    projectionEnvelope: {
      coverage: { state: summary === "complete" ? "complete" : "partial" },
      publishing: {
        summary: {
          body: `<!-- reviewrouter:review-status:${summary} -->\nReview ${summary}`,
        },
      },
    },
  };
}

/** One completed execution whose publication succeeded. */
function settledCompletedReview(
  artifact: ReturnType<typeof publishedArtifact>,
  counts: Readonly<{
    requiredTotal: number;
    requiredCompleted: number;
    requiredExhausted: number;
    requiredCancelled: number;
  }> = {
    requiredTotal: 2,
    requiredCompleted: 2,
    requiredExhausted: 0,
    requiredCancelled: 0,
  },
) {
  const progressUpdate = vi.fn(async () => ({}));
  const publicationUpdate = vi.fn(async () => ({}));
  const store = new PrismaReviewProgressPublicationStore({
    $transaction: async (operation: (transaction: unknown) => unknown) =>
      operation({
        reviewExecutionV2: {
          findUnique: async () => ({
            executionId: "execution-1",
            state: "completed",
          }),
        },
        finalizedReviewProjectionArtifactV2: {
          findUnique: async () => artifact,
        },
        reviewCompletionProcess: {
          findUnique: async () => ({ publicationAttemptId: "attempt-1" }),
        },
        reviewPublicationAttemptV2: {
          findUnique: async () => settledAttempt("succeeded"),
        },
        reviewPublicationOperationV2: { count: async () => 0 },
        reviewExecutionProgressV1: {
          findUnique: async () => ({
            executionId: "execution-1",
            workspaceId: "workspace-1",
            repositoryConnectionId: "repository-1",
            scmRepositoryIdentityId: "identity-1",
            pullRequestNumber: 42,
            generation: 7n,
            headSha: "a".repeat(40),
            planHash: "b".repeat(64),
            terminalOutcome: null,
            snapshotJson: { schemaVersion: 1, phase: "assembling", counts },
          }),
          update: progressUpdate,
        },
        reviewProgressPublicationV1: {
          findUnique: async () => ({
            activeExecutionId: "execution-1",
            activeGeneration: 7n,
            activeHeadSha: "a".repeat(40),
            activePlanHash: "b".repeat(64),
            desiredVersion: 73n,
          }),
          update: publicationUpdate,
        },
      }),
  } as never);
  return { store, progressUpdate, publicationUpdate };
}

describe("Progress terminal outcome follows the published summary", () => {
  it.each([
    {
      name: "a complete review",
      summary: "complete" as const,
      terminal: "complete",
      counts: undefined,
    },
    {
      // Every part finished, but native spans could not be verified.
      name: "unverified spans with every part finished",
      summary: "incomplete" as const,
      terminal: "complete_with_gaps",
      counts: undefined,
    },
    {
      // Ordered fallback: the second reviewer was not needed.
      name: "an ordered fallback whose summary is complete",
      summary: "complete" as const,
      terminal: "complete",
      counts: {
        requiredTotal: 2,
        requiredCompleted: 1,
        requiredExhausted: 0,
        requiredCancelled: 1,
      },
    },
    {
      // Quota skip covered by another reviewer, but spans were unverified.
      name: "a quota skip whose summary is incomplete",
      summary: "incomplete" as const,
      terminal: "complete_with_gaps",
      counts: {
        requiredTotal: 2,
        requiredCompleted: 1,
        requiredExhausted: 1,
        requiredCancelled: 0,
      },
    },
  ])("promotes $name to $terminal", async ({ summary, terminal, counts }) => {
    const review = settledCompletedReview(publishedArtifact(summary), counts);
    await expect(
      review.store.promoteSettledExecutions({
        executionIds: ["execution-1"],
        now,
      }),
    ).resolves.toBe(1);
    expect(review.progressUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          terminalOutcome: terminal,
          snapshotJson: expect.objectContaining({
            terminal,
            // The server covered every required part either way.
            requiredCoverageComplete: true,
          }),
        }),
      }),
    );
  });

  it("waits while the finalized artifact belongs to another generation", async () => {
    const review = settledCompletedReview(
      publishedArtifact("complete", { generation: 6n }),
    );
    await expect(
      review.store.promoteSettledExecutions({
        executionIds: ["execution-1"],
        now,
      }),
    ).resolves.toBe(0);
    expect(review.progressUpdate).not.toHaveBeenCalled();
    expect(review.publicationUpdate).not.toHaveBeenCalled();
  });
});

describe("PrismaReviewProgressPublicationStore fencing", () => {
  it("does not complete a stale claim after a newer generation wins the scope", async () => {
    const updateMany = vi.fn(async () => ({ count: 0 }));
    const repair = vi.fn<(query: unknown) => Promise<number>>(async () => 1);
    const store = new PrismaReviewProgressPublicationStore({
      reviewProgressPublicationV1: { updateMany },
      $executeRaw: repair,
    } as never);

    await expect(
      store.complete({
        publication: claimed(),
        commentId: 42n,
        bodyHash: "c".repeat(64),
        now,
      }),
    ).resolves.toBe(false);
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          activeExecutionId: "execution-1",
          activeGeneration: 7n,
          activeHeadSha: "a".repeat(40),
          activePlanHash: "b".repeat(64),
          desiredVersion: 73n,
          claimId: "claim-1",
        }),
      }),
    );
    expect(repair).toHaveBeenCalledTimes(1);
    const sql = repair.mock.calls[0]![0] as {
      strings: readonly string[];
      values: readonly unknown[];
    };
    const statement = sql.strings.join(" ");
    expect(statement).toContain('"publishedVersion" = CASE');
    expect(statement).toContain('"publishedVersion" - 1');
    expect(statement).toContain('"lastErrorCode" = ');
    expect(statement).toContain('"claimId" = CASE');
    expect(statement).toContain('"claimOwnerIdHash" = CASE');
    expect(statement).toContain('"claimUntil" = CASE');
    expect(statement).toContain('WHEN "claimUntil" > CURRENT_TIMESTAMP');
    expect(statement).toContain('THEN "claimId"');
    expect(statement).toContain('THEN "claimOwnerIdHash"');
    expect(statement).toContain('THEN "claimUntil"');
    expect(sql.values).toEqual([
      expect.stringMatching(/^review_progress_repair_[0-9a-f]{32}$/u),
      now,
      now,
      "workspace-1",
      "repository-1",
      "identity-1",
      42,
    ]);
  });

  it("retries a transient stale scope repair after a write conflict", async () => {
    const updateMany = vi.fn(async () => ({ count: 0 }));
    const repair = vi.fn<(query: unknown) => Promise<number>>(async () => 1);
    repair.mockRejectedValueOnce(
      Object.assign(new Error("transient_conflict"), { code: "P2034" }),
    );
    const store = new PrismaReviewProgressPublicationStore({
      reviewProgressPublicationV1: { updateMany },
      $executeRaw: repair,
    } as never);

    await expect(
      store.complete({
        publication: claimed(),
        commentId: 42n,
        bodyHash: "c".repeat(64),
        now,
      }),
    ).resolves.toBe(false);
    expect(updateMany).toHaveBeenCalledOnce();
    expect(repair).toHaveBeenCalledTimes(2);
    expect(repair.mock.calls[0]?.[0]).toBe(repair.mock.calls[1]?.[0]);
  });

  it.each([
    { code: "P2034", attempts: 3 },
    { code: "P2002", attempts: 1 },
  ])("bounds $code scope-repair retries", async ({ code, attempts }) => {
    const updateMany = vi.fn(async () => ({ count: 0 }));
    const conflict = Object.assign(new Error("repair_failed"), { code });
    const repair = vi.fn<(query: unknown) => Promise<number>>(async () => {
      throw conflict;
    });
    const store = new PrismaReviewProgressPublicationStore({
      reviewProgressPublicationV1: { updateMany },
      $executeRaw: repair,
    } as never);

    await expect(
      store.complete({
        publication: claimed(),
        commentId: 42n,
        bodyHash: "c".repeat(64),
        now,
      }),
    ).rejects.toBe(conflict);
    expect(updateMany).toHaveBeenCalledOnce();
    expect(repair).toHaveBeenCalledTimes(attempts);
  });

  it.each([
    { name: "serialization", sqlState: "40001", nested: true, attempts: 3 },
    { name: "deadlock", sqlState: "40P01", nested: false, attempts: 3 },
    { name: "other error", sqlState: "23505", nested: true, attempts: 1 },
  ])("bounds raw $name retries", async ({ sqlState, nested, attempts }) => {
    const updateMany = vi.fn(async () => ({ count: 0 }));
    const rawError = Object.assign(new Error("raw_repair_failed"), {
      code: "P2010",
      meta: nested
        ? { driverAdapterError: { cause: { originalCode: sqlState } } }
        : { code: sqlState },
    });
    const repair = vi.fn<(query: unknown) => Promise<number>>(async () => {
      throw rawError;
    });
    const store = new PrismaReviewProgressPublicationStore({
      reviewProgressPublicationV1: { updateMany },
      $executeRaw: repair,
    } as never);

    await expect(
      store.complete({
        publication: claimed(),
        commentId: 42n,
        bodyHash: "c".repeat(64),
        now,
      }),
    ).rejects.toBe(rawError);
    expect(updateMany).toHaveBeenCalledOnce();
    expect(repair).toHaveBeenCalledTimes(attempts);
  });

  it("requeues an ambiguous write without a stored comment ID", async () => {
    const updateMany = vi.fn();
    const repair = vi.fn<(query: unknown) => Promise<number>>(async () => 1);
    const store = new PrismaReviewProgressPublicationStore({
      reviewProgressPublicationV1: { updateMany },
      $executeRaw: repair,
    } as never);

    await expect(
      store.requeueAfterClaimLoss({ scope: claimed().scope, now }),
    ).resolves.toBeUndefined();

    expect(updateMany).not.toHaveBeenCalled();
    expect(repair).toHaveBeenCalledOnce();
    const sql = repair.mock.calls[0]![0] as {
      strings: readonly string[];
      values: readonly unknown[];
    };
    const statement = sql.strings.join(" ");
    expect(statement).toContain('"claimId" = CASE');
    expect(statement).toContain('WHEN "claimUntil" > CURRENT_TIMESTAMP');
    expect(statement).toContain('THEN "claimId"');
    expect(sql.values).toEqual([
      expect.stringMatching(/^review_progress_repair_[0-9a-f]{32}$/u),
      now,
      now,
      "workspace-1",
      "repository-1",
      "identity-1",
      42,
    ]);
  });

  it("fences an in-flight successor against an intervening repair marker", async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const store = new PrismaReviewProgressPublicationStore({
      reviewProgressPublicationV1: { updateMany },
    } as never);
    const publication = { ...claimed(), lastErrorCode: null };

    await store.complete({
      publication,
      commentId: 42n,
      bodyHash: "c".repeat(64),
      now,
    });
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ lastErrorCode: null }),
      }),
    );
  });

  it("releases only its own stale no-write lease without repairing another version", async () => {
    const updateMany = vi.fn(async () => ({ count: 0 }));
    const repair = vi.fn(async () => 1);
    const store = new PrismaReviewProgressPublicationStore({
      reviewProgressPublicationV1: { updateMany },
      $executeRaw: repair,
    } as never);
    const publication = claimed();

    await expect(
      store.complete({
        publication,
        commentId: 42n,
        bodyHash: "c".repeat(64),
        now,
        repairOnFenceLoss: false,
      }),
    ).resolves.toBe(false);
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(updateMany).toHaveBeenNthCalledWith(2, {
      where: {
        ...publication.scope,
        claimId: publication.claim.claimId,
        claimOwnerIdHash: publication.claim.ownerIdHash,
      },
      data: {
        claimId: null,
        claimOwnerIdHash: null,
        claimUntil: null,
        updatedAt: now,
      },
    });
    expect(repair).not.toHaveBeenCalled();
  });

  it("releases only the original claim after a stale suppression", async () => {
    const updateMany = vi.fn(async () => ({ count: 0 }));
    const repair = vi.fn();
    const store = new PrismaReviewProgressPublicationStore({
      reviewProgressPublicationV1: { updateMany },
      $executeRaw: repair,
    } as never);
    const publication = claimed();

    await expect(
      store.suppress({ publication, safeCode: "snapshot_invalid", now }),
    ).resolves.toBe(false);
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(updateMany).toHaveBeenNthCalledWith(2, {
      where: {
        ...publication.scope,
        claimId: publication.claim.claimId,
        claimOwnerIdHash: publication.claim.ownerIdHash,
      },
      data: {
        claimId: null,
        claimOwnerIdHash: null,
        claimUntil: null,
        updatedAt: now,
      },
    });
    expect(repair).not.toHaveBeenCalled();
  });

  it("preserves deferred publication when stale no-write claim cleanup fails", async () => {
    let updateCalls = 0;
    const updateMany = vi.fn(async () => {
      if (updateCalls++ === 0) return { count: 0 };
      throw new Error("database_unavailable");
    });
    const repair = vi.fn(async () => 1);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = new PrismaReviewProgressPublicationStore({
      reviewProgressPublicationV1: { updateMany },
      $executeRaw: repair,
    } as never);

    try {
      await expect(
        store.complete({
          publication: claimed(),
          commentId: 42n,
          bodyHash: "c".repeat(64),
          now,
          repairOnFenceLoss: false,
        }),
      ).resolves.toBe(false);
      expect(updateMany).toHaveBeenCalledTimes(2);
      expect(repair).not.toHaveBeenCalled();
      expect(warning).toHaveBeenCalledWith(
        "review_progress_stale_claim_cleanup_failed",
      );
    } finally {
      warning.mockRestore();
    }
  });

  it.each([
    {
      mode: "ongoing",
      terminal: false,
      delayMs: progressCommentMinEditIntervalMs,
    },
    { mode: "terminal", terminal: true, delayMs: 0 },
  ])("settles $mode claims", async ({ terminal, delayMs }) => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const store = new PrismaReviewProgressPublicationStore({
      reviewProgressPublicationV1: { updateMany },
    } as never);
    const publication = { ...claimed(), terminal };
    const bodyHash = "c".repeat(64);

    await expect(
      store.complete({ publication, commentId: 42n, bodyHash, now }),
    ).resolves.toBe(true);
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        ...publication.scope,
        activeExecutionId: publication.executionId,
        activeGeneration: publication.generation,
        activeHeadSha: publication.headSha,
        activePlanHash: publication.planHash,
        desiredVersion: publication.desiredVersion,
        claimId: publication.claim.claimId,
        claimOwnerIdHash: publication.claim.ownerIdHash,
      },
      data: {
        publishedVersion: publication.desiredVersion,
        commentId: 42n,
        publishedBodyHash: bodyHash,
        lastPublishedAt: now,
        nextPublishAt: new Date(now.getTime() + delayMs),
        claimId: null,
        claimOwnerIdHash: null,
        claimUntil: null,
        failureCount: 0,
        lastErrorCode: null,
        updatedAt: now,
      },
    });
  });

  it("fences every progress mutation to the same claim identity", async () => {
    const publication = claimed();
    const whereClauses: unknown[] = [];
    const updateMany = vi.fn(async ({ where }: { readonly where: unknown }) => {
      whereClauses.push(where);
      return { count: 1 };
    });
    const count = vi.fn(async ({ where }: { readonly where: unknown }) => {
      whereClauses.push(where);
      return 1;
    });
    const prisma = {
      reviewProgressPublicationV1: { updateMany },
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          $executeRaw: async () => 1,
          $queryRaw: async () => [{ lockedAt: now }],
          reviewProgressPublicationV1: { updateMany, count },
          reviewProgressInstallationBudgetV1: {
            findUniqueOrThrow: async () => ({
              nextMutationAt: now,
              cooldownUntil: null,
            }),
            update: async () => ({}),
          },
        }),
    };
    const store = new PrismaReviewProgressPublicationStore(prisma as never);

    await expect(
      store.reserveInstallationMutation({
        publication,
        now,
        minimumIntervalMs: 1_000,
      }),
    ).resolves.toEqual({ allowed: true });
    await store.complete({
      publication,
      commentId: 42n,
      bodyHash: "c".repeat(64),
      now,
    });
    await store.retry({
      publication,
      safeCode: "retryable",
      retryAt: new Date(now.getTime() + 1_000),
      now,
      maxFailures: 3,
    });
    await store.suppress({ publication, safeCode: "suppressed", now });

    const fence = {
      ...publication.scope,
      activeExecutionId: publication.executionId,
      activeGeneration: publication.generation,
      activeHeadSha: publication.headSha,
      activePlanHash: publication.planHash,
      desiredVersion: publication.desiredVersion,
      claimId: publication.claim.claimId,
      claimOwnerIdHash: publication.claim.ownerIdHash,
    };
    expect(whereClauses).toEqual([
      { ...fence, claimUntil: { gt: now } },
      fence,
      fence,
      fence,
    ]);
  });

  it("locks the installation budget before reserving it", async () => {
    const calls: string[] = [];
    const store = new PrismaReviewProgressPublicationStore({
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          $executeRaw: async () => {
            calls.push("insert");
            return 1;
          },
          $queryRaw: async (query: { strings: readonly string[] }) => {
            const isClock = query.strings
              .join(" ")
              .includes("clock_timestamp()");
            calls.push(isClock ? "clock" : "lock");
            return isClock ? [{ lockedAt: now }] : [];
          },
          reviewProgressInstallationBudgetV1: {
            findUniqueOrThrow: async () => {
              calls.push("read");
              return { nextMutationAt: now, cooldownUntil: null };
            },
            update: async () => {
              calls.push("reserve");
              return {};
            },
          },
          reviewProgressPublicationV1: {
            count: async () => {
              calls.push("fence");
              return 1;
            },
          },
        }),
    } as never);

    await expect(
      store.reserveInstallationMutation({
        publication: claimed(),
        now,
        minimumIntervalMs: 1_000,
      }),
    ).resolves.toEqual({ allowed: true });
    expect(calls).toEqual([
      "insert",
      "lock",
      "clock",
      "read",
      "fence",
      "reserve",
    ]);
  });

  it("uses fresh database time after a delayed installation lock", async () => {
    const lockedAt = new Date(now.getTime() + 1_500);
    const reserve = vi.fn(async () => ({}));
    const count = vi.fn(async () => 1);
    const store = new PrismaReviewProgressPublicationStore({
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          $executeRaw: async () => 1,
          $queryRaw: async (query: { strings: readonly string[] }) =>
            query.strings.join(" ").includes("clock_timestamp()")
              ? [{ lockedAt }]
              : [],
          reviewProgressInstallationBudgetV1: {
            findUniqueOrThrow: async () => ({
              nextMutationAt: now,
              cooldownUntil: null,
            }),
            update: reserve,
          },
          reviewProgressPublicationV1: { count },
        }),
    } as never);

    await expect(
      store.reserveInstallationMutation({
        publication: claimed(),
        now,
        minimumIntervalMs: 1_000,
      }),
    ).resolves.toEqual({ allowed: true });
    expect(count).toHaveBeenCalledWith({
      where: expect.objectContaining({ claimUntil: { gt: lockedAt } }),
    });
    expect(reserve).toHaveBeenCalledWith({
      where: { githubInstallationId: 17n },
      data: {
        nextMutationAt: new Date(lockedAt.getTime() + 1_000),
        updatedAt: lockedAt,
      },
    });
  });

  it("fails closed when the database clock cannot be read after locking", async () => {
    const reserve = vi.fn();
    const store = new PrismaReviewProgressPublicationStore({
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          $executeRaw: async () => 1,
          $queryRaw: async () => [],
          reviewProgressInstallationBudgetV1: {
            findUniqueOrThrow: vi.fn(),
            update: reserve,
          },
        }),
    } as never);

    await expect(
      store.reserveInstallationMutation({
        publication: claimed(),
        now,
        minimumIntervalMs: 1_000,
      }),
    ).rejects.toThrow("review_progress_installation_clock_invalid");
    expect(reserve).not.toHaveBeenCalled();
  });

  it("does not consume installation budget after losing the claim fence", async () => {
    const budgetUpdate = vi.fn();
    const prisma = {
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          $executeRaw: async () => 1,
          $queryRaw: async () => [{ lockedAt: now }],
          reviewProgressInstallationBudgetV1: {
            findUniqueOrThrow: async () => ({
              nextMutationAt: now,
              cooldownUntil: null,
            }),
            update: budgetUpdate,
          },
          reviewProgressPublicationV1: { count: async () => 0 },
        }),
    };
    const store = new PrismaReviewProgressPublicationStore(prisma as never);

    await expect(
      store.reserveInstallationMutation({
        publication: claimed(),
        now,
        minimumIntervalMs: 1_000,
      }),
    ).resolves.toEqual({ allowed: false, retryAt: now });
    expect(budgetUpdate).not.toHaveBeenCalled();
  });

  it("persists installation cooldown with monotonic database GREATEST", async () => {
    const rawQueries: unknown[] = [];
    const prisma = {
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          reviewProgressPublicationV1: {
            updateMany: vi.fn(async () => ({ count: 1 })),
          },
          $executeRaw: async (query: unknown) => {
            rawQueries.push(query);
            return 1;
          },
        }),
    };
    const store = new PrismaReviewProgressPublicationStore(prisma as never);

    const cooldownUntil = new Date(now.getTime() + 60_000);
    await store.retry({
      publication: claimed(),
      safeCode: "review_progress_rate_limited",
      retryAt: new Date(now.getTime() + 1_000),
      installationCooldownUntil: cooldownUntil,
      now,
      maxFailures: 10,
    });

    const query = rawQueries[0] as {
      strings: readonly string[];
      values: readonly unknown[];
    };
    expect(query.strings.join(" ")).toContain('"nextMutationAt" = GREATEST');
    expect(query.strings.join(" ")).toContain('"cooldownUntil" = GREATEST');
    expect(query.values).toEqual([17n, cooldownUntil, cooldownUntil, now]);
  });

  it("fails retry when installation cooldown persistence fails", async () => {
    const calls: string[] = [];
    const prisma = {
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          reviewProgressPublicationV1: {
            updateMany: async () => {
              calls.push("publication");
              return { count: 1 };
            },
          },
          $executeRaw: async () => {
            calls.push("cooldown");
            throw new Error("cooldown_failed");
          },
        }),
    };
    const store = new PrismaReviewProgressPublicationStore(prisma as never);

    await expect(
      store.retry({
        publication: claimed(),
        safeCode: "review_progress_rate_limited",
        retryAt: new Date(now.getTime() + 1_000),
        installationCooldownUntil: new Date(now.getTime() + 60_000),
        now,
        maxFailures: 3,
      }),
    ).rejects.toThrow("cooldown_failed");
    expect(calls).toEqual(["publication", "cooldown"]);
  });

  it("reports a stale retry fence at the failure limit and preserves rate-limit cooldown", async () => {
    const updateMany = vi.fn(async () => ({ count: 0 }));
    const cooldownQueries: unknown[] = [];
    const cooldownWrite = vi.fn(async (query: unknown) => {
      cooldownQueries.push(query);
      return 1;
    });
    const prisma = {
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          reviewProgressPublicationV1: { updateMany },
          $executeRaw: cooldownWrite,
        }),
    };
    const store = new PrismaReviewProgressPublicationStore(prisma as never);
    const publication = { ...claimed(), failureCount: 2 };
    const cooldownUntil = new Date(now.getTime() + 60_000);

    await expect(
      store.retry({
        publication,
        safeCode: "review_progress_rate_limited",
        retryAt: new Date(now.getTime() + 1_000),
        installationCooldownUntil: cooldownUntil,
        now,
        maxFailures: 3,
      }),
    ).resolves.toBe("stale");
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ claimId: "claim-1" }),
      }),
    );
    expect(cooldownWrite).toHaveBeenCalledOnce();
    const query = cooldownQueries[0] as { values: readonly unknown[] };
    expect(query.values).toEqual([17n, cooldownUntil, cooldownUntil, now]);
  });

  it("orders terminal snapshots before ordinary due progress", async () => {
    const rawQueries: unknown[] = [];
    const publicationLookup = vi.fn();
    const prisma = {
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          $queryRaw: async (query: unknown) => {
            rawQueries.push(query);
            return [];
          },
          reviewProgressPublicationV1: { findUniqueOrThrow: publicationLookup },
        }),
    };
    const store = new PrismaReviewProgressPublicationStore(prisma as never);

    await expect(
      store.claimNext({
        ownerIdHash: "d".repeat(64),
        now,
        claimDurationMs: 60_000,
      }),
    ).resolves.toBeNull();
    expect(publicationLookup).not.toHaveBeenCalled();
    const query = rawQueries[0] as { strings: readonly string[] };
    expect(query.strings.join(" ")).toContain(
      'progress."terminalOutcome" IS NOT NULL',
    );
    expect(query.strings.join(" ")).toContain("THEN 0 ELSE 1 END");
    expect(query.strings.join(" ")).toContain("FOR UPDATE SKIP LOCKED");
  });

  it.each([
    { caseName: "missing progress", mismatch: "missing" },
    { caseName: "changed generation", mismatch: "generation" },
    { caseName: "changed desired version", mismatch: "desiredVersion" },
  ] as const)(
    "defers a stale projection ($caseName) without retaining claims or spending failure budget",
    async ({ mismatch }) => {
      const scope = {
        workspaceId: "workspace-1",
        repositoryConnectionId: "repository-1",
        scmRepositoryIdentityId: "identity-1",
        pullRequestNumber: 42,
      };
      const deferUpdate = vi.fn(async () => ({}));
      const repositoryLookup = vi.fn();
      const prisma = {
        $transaction: async (operation: (transaction: unknown) => unknown) =>
          operation({
            $queryRaw: async () => [scope],
            reviewProgressPublicationV1: {
              findUniqueOrThrow: async () => ({
                ...scope,
                activeExecutionId: "execution-1",
                activeGeneration: 7n,
                activeHeadSha: "a".repeat(40),
                activePlanHash: "b".repeat(64),
                desiredVersion: 73n,
                failureCount: 9,
                claimId: "expired-claim",
                claimOwnerIdHash: "e".repeat(64),
                claimUntil: new Date(now.getTime() - 1_000),
              }),
              update: deferUpdate,
            },
            reviewExecutionProgressV1: {
              findUnique: async () =>
                mismatch === "missing"
                  ? null
                  : {
                      generation: mismatch === "generation" ? 8n : 7n,
                      headSha: "a".repeat(40),
                      planHash: "b".repeat(64),
                      desiredVersion: mismatch === "desiredVersion" ? 74n : 73n,
                    },
            },
            repositoryConnection: { findUnique: repositoryLookup },
          }),
      };
      const store = new PrismaReviewProgressPublicationStore(prisma as never);

      await expect(
        store.claimNext({
          ownerIdHash: "d".repeat(64),
          now,
          claimDurationMs: 60_000,
        }),
      ).resolves.toEqual({ deferred: true });
      expect(repositoryLookup).not.toHaveBeenCalled();
      expect(deferUpdate).toHaveBeenCalledWith({
        where: {
          workspaceId_repositoryConnectionId_scmRepositoryIdentityId_pullRequestNumber:
            scope,
        },
        data: {
          claimId: null,
          claimOwnerIdHash: null,
          claimUntil: null,
          lastErrorCode: "review_progress_projection_identity_corrupted",
          nextPublishAt: new Date(now.getTime() + 60_000),
          updatedAt: now,
        },
      });
    },
  );

  it.each([
    {
      name: "an inactive GitHub installation",
      status: "suspended",
      workspaceId: "workspace-1",
      identityId: "identity-1",
    },
    {
      name: "a cross-workspace GitHub repository",
      status: "active",
      workspaceId: "other-workspace",
      identityId: "identity-1",
    },
    {
      name: "a mismatched GitHub repository identity",
      status: "active",
      workspaceId: "workspace-1",
      identityId: "other-identity",
    },
  ])(
    "defers $name without retaining claims or spending failure budget",
    async ({ status, workspaceId, identityId }) => {
      const scope = {
        workspaceId: "workspace-1",
        repositoryConnectionId: "repository-1",
        scmRepositoryIdentityId: "identity-1",
        pullRequestNumber: 42,
      };
      const publicationUpdate = vi.fn(async () => ({}));
      const prisma = {
        $transaction: async (operation: (transaction: unknown) => unknown) =>
          operation({
            $queryRaw: async () => [scope],
            reviewProgressPublicationV1: {
              findUniqueOrThrow: async () => ({
                ...scope,
                activeExecutionId: "execution-1",
                activeGeneration: 7n,
                activeHeadSha: "a".repeat(40),
                activePlanHash: "b".repeat(64),
                desiredVersion: 73n,
                failureCount: 9,
                claimId: "expired-claim",
                claimOwnerIdHash: "e".repeat(64),
                claimUntil: new Date(now.getTime() - 1_000),
              }),
              update: publicationUpdate,
            },
            reviewExecutionProgressV1: {
              findUnique: async () => ({
                generation: 7n,
                headSha: "a".repeat(40),
                planHash: "b".repeat(64),
                desiredVersion: 73n,
              }),
            },
            repositoryConnection: {
              findUnique: async () => ({
                workspaceId,
                scmRepositoryIdentityId: identityId,
                selected: true,
                archived: false,
                provider: "github",
                installation: {
                  githubInstallationId: 112n,
                  status,
                },
              }),
            },
          }),
      };
      const store = new PrismaReviewProgressPublicationStore(prisma as never);

      await expect(
        store.claimNext({
          ownerIdHash: "d".repeat(64),
          now,
          claimDurationMs: 60_000,
        }),
      ).resolves.toEqual({ deferred: true });
      expect(publicationUpdate).toHaveBeenCalledTimes(1);
      expect(publicationUpdate).toHaveBeenCalledWith({
        where: {
          workspaceId_repositoryConnectionId_scmRepositoryIdentityId_pullRequestNumber:
            scope,
        },
        data: {
          claimId: null,
          claimOwnerIdHash: null,
          claimUntil: null,
          lastErrorCode: "review_progress_github_repository_unavailable",
          nextPublishAt: new Date(now.getTime() + 60_000),
          updatedAt: now,
        },
      });
    },
  );

  it("writes a fenced claim before returning the matching publication", async () => {
    const scope = {
      workspaceId: "workspace-1",
      repositoryConnectionId: "repository-1",
      scmRepositoryIdentityId: "identity-1",
      pullRequestNumber: 42,
    };
    const claimUpdate = vi.fn(async () => ({}));
    const prisma = {
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          $queryRaw: async () => [scope],
          reviewProgressPublicationV1: {
            findUniqueOrThrow: async () => ({
              ...scope,
              activeExecutionId: "execution-1",
              activeGeneration: 7n,
              activeHeadSha: "a".repeat(40),
              activePlanHash: "b".repeat(64),
              desiredVersion: 73n,
              publishedVersion: 72n,
              commentId: 99n,
              publishedBodyHash: "c".repeat(64),
              failureCount: 0,
            }),
            update: claimUpdate,
          },
          reviewExecutionProgressV1: {
            findUnique: async () => ({
              executionId: "execution-1",
              generation: 7n,
              headSha: "a".repeat(40),
              planHash: "b".repeat(64),
              desiredVersion: 73n,
              snapshotJson: { phase: "running" },
              terminalOutcome: null,
            }),
          },
          repositoryConnection: {
            findUnique: async () => ({
              workspaceId: "workspace-1",
              scmRepositoryIdentityId: "identity-1",
              selected: true,
              archived: false,
              provider: "github",
              owner: "acme",
              name: "rocket",
              installation: { githubInstallationId: 112n, status: "active" },
            }),
          },
        }),
    };
    const store = new PrismaReviewProgressPublicationStore(prisma as never);

    const publication = await store.claimNext({
      ownerIdHash: "d".repeat(64),
      now,
      claimDurationMs: 60_000,
    });

    if (!publication || "deferred" in publication) {
      throw new Error("expected a claimed review progress publication");
    }

    expect(publication).toMatchObject({
      scope,
      executionId: "execution-1",
      generation: 7n,
      headSha: "a".repeat(40),
      planHash: "b".repeat(64),
      desiredVersion: 73n,
      publishedVersion: 72n,
      commentId: 99n,
      publishedBodyHash: "c".repeat(64),
      failureCount: 0,
      snapshot: { phase: "running" },
      terminal: false,
      repository: {
        owner: "acme",
        name: "rocket",
        githubInstallationId: 112n,
      },
      claim: {
        claimId: expect.any(String),
        ownerIdHash: "d".repeat(64),
        claimUntil: new Date(now.getTime() + 60_000),
      },
    });
    expect(claimUpdate).toHaveBeenCalledWith({
      where: {
        workspaceId_repositoryConnectionId_scmRepositoryIdentityId_pullRequestNumber:
          scope,
      },
      data: {
        claimId: publication?.claim.claimId,
        claimOwnerIdHash: "d".repeat(64),
        claimUntil: new Date(now.getTime() + 60_000),
      },
    });
  });

  it("suppresses when the desired version reaches its retry bound", async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const prisma = {
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          reviewProgressPublicationV1: { updateMany },
          $executeRaw: vi.fn(),
        }),
    };
    const store = new PrismaReviewProgressPublicationStore(prisma as never);
    await expect(
      store.retry({
        publication: { ...claimed(), failureCount: 2 },
        safeCode: "review_progress_publish_failed",
        retryAt: new Date(now.getTime() + 1_000),
        now,
        maxFailures: 3,
      }),
    ).resolves.toBe("suppressed");
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          publishedVersion: 73n,
          lastErrorCode: "review_progress_retry_limit_reached",
        }),
      }),
    );
  });

  it("does not exhaust a claim or increment failures for budget deferrals", async () => {
    const recorded: Record<string, unknown>[] = [];
    const prisma = {
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          reviewProgressPublicationV1: {
            updateMany: async (input: { data: Record<string, unknown> }) => {
              recorded.push(input.data);
              return { count: 1 };
            },
          },
        }),
    };
    const store = new PrismaReviewProgressPublicationStore(prisma as never);

    await expect(
      store.retry({
        publication: { ...claimed(), failureCount: 2 },
        safeCode: "review_progress_installation_budget_wait",
        retryAt: new Date(now.getTime() + 5_000),
        now,
        maxFailures: 3,
        countFailure: false,
      }),
    ).resolves.toBe("retried");
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      lastErrorCode: "review_progress_installation_budget_wait",
    });
    expect(recorded[0]).not.toHaveProperty("publishedVersion");
    expect(recorded[0]).not.toHaveProperty("failureCount");
  });

  it("does not add a cohort restriction for an unrestricted publisher", async () => {
    const rawQueries: unknown[] = [];
    const prisma = {
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          $queryRaw: async (query: unknown) => {
            rawQueries.push(query);
            return [];
          },
        }),
    };
    const store = new PrismaReviewProgressPublicationStore(prisma as never);

    await expect(
      store.claimNext({
        ownerIdHash: "d".repeat(64),
        now,
        claimDurationMs: 60_000,
      }),
    ).resolves.toBeNull();
    const query = rawQueries[0] as { strings: readonly string[] };
    expect(query.strings.join(" ")).not.toContain(
      'LOWER(repository."fullName") IN',
    );
  });

  it("rejects an explicitly empty repository cohort without an invalid SQL join", async () => {
    const rawQueries: unknown[] = [];
    const prisma = {
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          $queryRaw: async (query: unknown) => {
            rawQueries.push(query);
            return [];
          },
        }),
    };
    const store = new PrismaReviewProgressPublicationStore(prisma as never, {
      allowedRepositoryFullNames: new Set<string>(),
    });

    await expect(
      store.claimNext({
        ownerIdHash: "d".repeat(64),
        now,
        claimDurationMs: 60_000,
      }),
    ).resolves.toBeNull();
    const query = rawQueries[0] as { strings: readonly string[] };
    expect(query.strings.join(" ")).toContain("AND FALSE");
    expect(query.strings.join(" ")).not.toContain(
      'LOWER(repository."fullName") IN',
    );
  });

  it("limits hosted claims to the explicit repository cohort", async () => {
    const rawQueries: unknown[] = [];
    const prisma = {
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          $queryRaw: async (query: unknown) => {
            rawQueries.push(query);
            return [];
          },
        }),
    };
    const store = new PrismaReviewProgressPublicationStore(prisma as never, {
      allowedRepositoryFullNames: new Set(["acme/rocket"]),
    });

    await store.claimNext({
      ownerIdHash: "d".repeat(64),
      now,
      claimDurationMs: 60_000,
    });

    const query = rawQueries[0] as { strings: readonly string[] };
    expect(query.strings.join(" ")).toContain(
      'LOWER(repository."fullName") IN',
    );
  });

  it.each([
    { name: "execution ID", override: { activeExecutionId: "execution-2" } },
    { name: "generation", override: { activeGeneration: 8n } },
    { name: "head SHA", override: { activeHeadSha: "c".repeat(40) } },
    { name: "plan hash", override: { activePlanHash: "d".repeat(64) } },
  ])("rejects mismatched $name fence", async ({ override }) => {
    const progressUpdate = vi.fn();
    const publicationUpdate = vi.fn();
    const prisma = {
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          reviewExecutionV2: {
            findUnique: async () => ({
              executionId: "execution-1",
              state: "completed",
            }),
          },
          reviewExecutionProgressV1: {
            findUnique: async () => ({
              executionId: "execution-1",
              workspaceId: "workspace-1",
              repositoryConnectionId: "repository-1",
              scmRepositoryIdentityId: "identity-1",
              pullRequestNumber: 42,
              generation: 7n,
              headSha: "a".repeat(40),
              planHash: "b".repeat(64),
              terminalOutcome: null,
            }),
            update: progressUpdate,
          },
          reviewProgressPublicationV1: {
            findUnique: async () => ({
              activeExecutionId: "execution-1",
              activeGeneration: 7n,
              activeHeadSha: "a".repeat(40),
              activePlanHash: "b".repeat(64),
              ...override,
            }),
            update: publicationUpdate,
          },
        }),
    };
    const store = new PrismaReviewProgressPublicationStore(prisma as never);

    await expect(
      store.promoteSettledExecutions({
        executionIds: ["execution-1"],
        now,
      }),
    ).resolves.toBe(0);
    expect(progressUpdate).not.toHaveBeenCalled();
    expect(publicationUpdate).not.toHaveBeenCalled();
  });

  it("keeps terminal writes ordered when progress update fails", async () => {
    const mutationOrder: string[] = [];
    const progressUpdate = vi.fn(async () => {
      mutationOrder.push("progress");
      return {};
    });
    const publicationUpdate = vi.fn(async () => {
      mutationOrder.push("publication");
      return {};
    });
    const prisma = {
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          reviewExecutionV2: {
            findUnique: async () => ({
              executionId: "execution-1",
              state: "completed",
            }),
          },
          reviewCompletionProcess: {
            findUnique: async () => ({ publicationAttemptId: "attempt-1" }),
          },
          reviewPublicationAttemptV2: {
            findUnique: async () => settledAttempt("failed_no_effect"),
          },
          reviewPublicationOperationV2: {
            count: async () => 0,
          },
          reviewExecutionProgressV1: {
            findUnique: async () => ({
              executionId: "execution-1",
              workspaceId: "workspace-1",
              repositoryConnectionId: "repository-1",
              scmRepositoryIdentityId: "identity-1",
              pullRequestNumber: 42,
              generation: 7n,
              headSha: "a".repeat(40),
              planHash: "b".repeat(64),
              terminalOutcome: null,
              snapshotJson: {
                schemaVersion: 1,
                phase: "publishing",
                counts: {
                  requiredTotal: 1,
                  requiredCompleted: 1,
                  requiredExhausted: 0,
                  requiredCancelled: 0,
                },
              },
            }),
            update: progressUpdate,
          },
          reviewProgressPublicationV1: {
            findUnique: async () => ({
              activeExecutionId: "execution-1",
              activeGeneration: 7n,
              activeHeadSha: "a".repeat(40),
              activePlanHash: "b".repeat(64),
              desiredVersion: 73n,
              failureCount: 2,
              lastErrorCode: "review_progress_publish_failed",
            }),
            update: publicationUpdate,
          },
        }),
    };
    const store = new PrismaReviewProgressPublicationStore(prisma as never);

    await expect(
      store.promoteSettledExecutions({
        executionIds: ["execution-1"],
        now,
      }),
    ).resolves.toBe(1);
    expect(mutationOrder).toEqual(["progress", "publication"]);
    expect(progressUpdate).toHaveBeenCalledWith({
      where: { executionId: "execution-1" },
      data: {
        phase: "terminal",
        terminalOutcome: "failed",
        snapshotJson: {
          schemaVersion: 1,
          phase: "terminal",
          terminal: "failed",
          counts: {
            requiredTotal: 1,
            requiredCompleted: 1,
            requiredExhausted: 0,
            requiredCancelled: 0,
          },
          updatedAt: now.toISOString(),
        },
        snapshotHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        desiredVersion: 74n,
        updatedAt: now,
      },
    });
    expect(publicationUpdate).toHaveBeenCalledWith({
      where: {
        workspaceId_repositoryConnectionId_scmRepositoryIdentityId_pullRequestNumber:
          {
            workspaceId: "workspace-1",
            repositoryConnectionId: "repository-1",
            scmRepositoryIdentityId: "identity-1",
            pullRequestNumber: 42,
          },
      },
      data: {
        version: { increment: 1n },
        desiredVersion: 74n,
        nextPublishAt: now,
        failureCount: 0,
        lastErrorCode: null,
        updatedAt: now,
      },
    });
    progressUpdate.mockRejectedValueOnce(new Error("progress-update-failed"));
    publicationUpdate.mockClear();
    await expect(
      store.promoteSettledExecutions({
        executionIds: ["execution-1"],
        now,
      }),
    ).rejects.toThrow("progress-update-failed");
    expect(publicationUpdate).not.toHaveBeenCalled();
  });
  it.each([
    {
      name: "with a negative required count",
      values: [-1, 2],
      error: "review_progress_snapshot_invalid",
    },
    {
      name: "with a fractional required count",
      values: [0.5, 0.5],
      error: "review_progress_snapshot_invalid",
    },
    {
      name: "with an unsafe required count",
      values: [Number.MAX_SAFE_INTEGER + 1, 0],
      error: "review_progress_snapshot_invalid",
    },
  ])("rejects partial terminal $name", async ({ values, error }) => {
    const progressUpdate = vi.fn();
    const publicationUpdate = vi.fn();
    const prisma = {
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          reviewExecutionV2: {
            findUnique: async () => ({
              executionId: "execution-1",
              state: "partial",
            }),
          },
          reviewCompletionProcess: {
            findUnique: async () => ({ publicationAttemptId: "attempt-1" }),
          },
          reviewPublicationAttemptV2: {
            findUnique: async () => settledAttempt("succeeded"),
          },
          reviewPublicationOperationV2: {
            count: async () => 0,
          },
          reviewExecutionProgressV1: {
            findUnique: async () => ({
              executionId: "execution-1",
              workspaceId: "workspace-1",
              repositoryConnectionId: "repository-1",
              scmRepositoryIdentityId: "identity-1",
              pullRequestNumber: 42,
              generation: 7n,
              headSha: "a".repeat(40),
              planHash: "b".repeat(64),
              terminalOutcome: null,
              snapshotJson: {
                schemaVersion: 1,
                phase: "publishing",
                counts: {
                  requiredTotal: 1,
                  requiredCompleted: 1,
                  requiredExhausted: values[0],
                  requiredCancelled: values[1],
                },
              },
            }),
            update: progressUpdate,
          },
          reviewProgressPublicationV1: {
            findUnique: async () => ({
              activeExecutionId: "execution-1",
              activeGeneration: 7n,
              activeHeadSha: "a".repeat(40),
              activePlanHash: "b".repeat(64),
              desiredVersion: 73n,
            }),
            update: publicationUpdate,
          },
        }),
    };
    const store = new PrismaReviewProgressPublicationStore(prisma as never);

    await expect(
      store.promoteSettledExecutions({
        executionIds: ["execution-1"],
        now,
      }),
    ).rejects.toThrow(error);
    expect(progressUpdate).not.toHaveBeenCalled();
    expect(publicationUpdate).not.toHaveBeenCalled();
  });

  it("defers partial settlement and ignores a stale outcome hint", async () => {
    let pendingRequired = 1;
    const progressUpdate = vi.fn(async () => ({}));
    const publicationUpdate = vi.fn(async () => ({}));
    const store = new PrismaReviewProgressPublicationStore({
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          reviewExecutionV2: {
            findUnique: async () => ({
              executionId: "execution-1",
              state: "completed",
            }),
          },
          reviewCompletionProcess: {
            findUnique: async () => ({ publicationAttemptId: "attempt-1" }),
          },
          reviewPublicationAttemptV2: {
            findUnique: async () => settledAttempt("failed_no_effect"),
          },
          reviewPublicationOperationV2: {
            count: async () => pendingRequired,
          },
          reviewExecutionProgressV1: {
            findUnique: async () => ({
              executionId: "execution-1",
              workspaceId: "workspace-1",
              repositoryConnectionId: "repository-1",
              scmRepositoryIdentityId: "identity-1",
              pullRequestNumber: 42,
              generation: 7n,
              headSha: "a".repeat(40),
              planHash: "b".repeat(64),
              terminalOutcome: null,
              snapshotJson: {
                schemaVersion: 1,
                phase: "publishing",
                counts: {
                  requiredTotal: 1,
                  requiredCompleted: 1,
                  requiredExhausted: 0,
                  requiredCancelled: 0,
                },
              },
            }),
            update: progressUpdate,
          },
          reviewProgressPublicationV1: {
            findUnique: async () => ({
              activeExecutionId: "execution-1",
              activeGeneration: 7n,
              activeHeadSha: "a".repeat(40),
              activePlanHash: "b".repeat(64),
              desiredVersion: 73n,
            }),
            update: publicationUpdate,
          },
        }),
    } as never);

    const settlement = {
      executionIds: ["execution-1"],
      now,
    };
    await expect(store.promoteSettledExecutions(settlement)).resolves.toBe(0);
    expect(progressUpdate).not.toHaveBeenCalled();
    expect(publicationUpdate).not.toHaveBeenCalled();

    pendingRequired = 0;
    await expect(store.promoteSettledExecutions(settlement)).resolves.toBe(1);
    expect(progressUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ terminalOutcome: "failed" }),
      }),
    );
    expect(publicationUpdate).toHaveBeenCalledTimes(1);
  });

  it("deduplicates settlement IDs while keeping serializable transactions", async () => {
    const transaction = vi.fn(async () => true);
    const store = new PrismaReviewProgressPublicationStore({
      $transaction: transaction,
    } as never);

    await expect(
      store.promoteSettledExecutions({
        executionIds: ["execution-1", "execution-1", "execution-2"],
        now,
      }),
    ).resolves.toBe(2);
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(transaction).toHaveBeenNthCalledWith(
      1,
      expect.any(Function),
      expect.objectContaining({ isolationLevel: "Serializable" }),
    );
    expect(transaction).toHaveBeenNthCalledWith(
      2,
      expect.any(Function),
      expect.objectContaining({ isolationLevel: "Serializable" }),
    );
  });

  it("attempts later independent settlements after a failed transaction", async () => {
    const firstFailure = new Error("first_settlement_failed");
    const transaction = vi
      .fn()
      .mockRejectedValueOnce(firstFailure)
      .mockResolvedValueOnce(true);
    const store = new PrismaReviewProgressPublicationStore({
      $transaction: transaction,
    } as never);

    await expect(
      store.promoteSettledExecutions({
        executionIds: ["execution-1", "execution-2"],
        now,
      }),
    ).rejects.toBe(firstFailure);
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it("reports multiple failed settlements without hiding later failures", async () => {
    const firstFailure = new Error("first_settlement_failed");
    const secondFailure = new Error("second_settlement_failed");
    const transaction = vi
      .fn()
      .mockRejectedValueOnce(firstFailure)
      .mockRejectedValueOnce(secondFailure);
    const store = new PrismaReviewProgressPublicationStore({
      $transaction: transaction,
    } as never);

    await expect(
      store.promoteSettledExecutions({
        executionIds: ["execution-1", "execution-2"],
        now,
      }),
    ).rejects.toMatchObject({
      message: "review_progress_settlements_failed",
      errors: [firstFailure, secondFailure],
    });
    expect(transaction).toHaveBeenCalledTimes(2);
  });
});

describe("PrismaReviewProgressPublicationStore recovery", () => {
  const conflict = () =>
    Object.assign(new Error("serialization_conflict"), { code: "P2034" });

  it.each([
    {
      step: "claim",
      run: (store: PrismaReviewProgressPublicationStore) =>
        store.claimNext({
          ownerIdHash: "d".repeat(64),
          now,
          claimDurationMs: 25_000,
        }),
    },
    {
      step: "reservation",
      run: (store: PrismaReviewProgressPublicationStore) =>
        store.reserveInstallationMutation({
          publication: claimed(),
          now,
          minimumIntervalMs: 1_000,
        }),
    },
    {
      step: "retry",
      run: (store: PrismaReviewProgressPublicationStore) =>
        store.retry({
          publication: claimed(),
          safeCode: "review_progress_publish_failed",
          retryAt: now,
          now,
          maxFailures: 3,
        }),
    },
  ])(
    "reruns the whole $step transaction after a serialization conflict",
    async ({ run }) => {
      const transaction = vi
        .fn()
        .mockRejectedValueOnce(conflict())
        .mockResolvedValueOnce(null);
      const store = new PrismaReviewProgressPublicationStore({
        $transaction: transaction,
      } as never);

      await expect(run(store)).resolves.toBeNull();
      expect(transaction).toHaveBeenCalledTimes(2);
    },
  );

  it("stops after bounded serialization retries and never retries other errors", async () => {
    const persistent = conflict();
    const conflicted = vi.fn(async () => {
      throw persistent;
    });
    await expect(
      new PrismaReviewProgressPublicationStore({
        $transaction: conflicted,
      } as never).claimNext({
        ownerIdHash: "d".repeat(64),
        now,
        claimDurationMs: 25_000,
      }),
    ).rejects.toBe(persistent);
    expect(conflicted).toHaveBeenCalledTimes(3);

    const unique = Object.assign(new Error("unique"), { code: "P2002" });
    const failed = vi.fn(async () => {
      throw unique;
    });
    await expect(
      new PrismaReviewProgressPublicationStore({
        $transaction: failed,
      } as never).claimNext({
        ownerIdHash: "d".repeat(64),
        now,
        claimDurationMs: 25_000,
      }),
    ).rejects.toBe(unique);
    expect(failed).toHaveBeenCalledOnce();
  });

  it("promotes a settlement whose first promotion hit a serialization conflict", async () => {
    const transaction = vi
      .fn()
      .mockRejectedValueOnce(conflict())
      .mockResolvedValueOnce(true);
    const store = new PrismaReviewProgressPublicationStore({
      $transaction: transaction,
    } as never);

    await expect(
      store.promoteSettledExecutions({ executionIds: ["execution-1"], now }),
    ).resolves.toBe(1);
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(transaction).toHaveBeenLastCalledWith(
      expect.any(Function),
      expect.objectContaining({ isolationLevel: "Serializable" }),
    );
  });

  it("clears earlier failures when only duplicate cleanup remains", async () => {
    const recorded: Record<string, unknown>[] = [];
    const store = new PrismaReviewProgressPublicationStore({
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          reviewProgressPublicationV1: {
            updateMany: async (input: { data: Record<string, unknown> }) => {
              recorded.push(input.data);
              return { count: 1 };
            },
          },
        }),
    } as never);

    await expect(
      store.retry({
        // One more counted failure would suppress this version.
        publication: { ...claimed(), failureCount: 2 },
        safeCode: "review_progress_duplicate_cleanup_pending",
        retryAt: new Date(now.getTime() + 1_000),
        now,
        maxFailures: 3,
        resetFailureCount: true,
      }),
    ).resolves.toBe("retried");
    expect(recorded[0]).toMatchObject({
      failureCount: 0,
      lastErrorCode: "review_progress_duplicate_cleanup_pending",
    });
    expect(recorded[0]).not.toHaveProperty("publishedVersion");
  });

  it("gives a repaired scope a fresh failure budget and keeps GitHub's retry deadline", async () => {
    const repair = vi.fn<(query: unknown) => Promise<number>>(async () => 1);
    const store = new PrismaReviewProgressPublicationStore({
      $executeRaw: repair,
    } as never);
    const retryAt = new Date(now.getTime() + 7_200_000);

    await store.requeueAfterClaimLoss({ scope: claimed().scope, now });
    await store.requeueAfterClaimLoss({ scope: claimed().scope, now, retryAt });

    const [immediate, deferred] = repair.mock.calls.map(
      ([query]) => query as { strings: readonly string[]; values: unknown[] },
    );
    for (const sql of [immediate!, deferred!]) {
      expect(sql.strings.join(" ")).toContain('"failureCount" = 0');
    }
    expect(immediate!.values.slice(1, 3)).toEqual([now, now]);
    expect(deferred!.values.slice(1, 3)).toEqual([retryAt, now]);
  });

  it("starts a new installation budget on the database clock", async () => {
    const statements: string[] = [];
    const store = new PrismaReviewProgressPublicationStore({
      $transaction: async (operation: (transaction: unknown) => unknown) =>
        operation({
          $executeRaw: async (query: {
            strings: readonly string[];
            values: readonly unknown[];
          }) => {
            statements.push(query.strings.join("?"));
            expect(query.values).toEqual([17n]);
            return 1;
          },
          $queryRaw: async (query: { strings: readonly string[] }) =>
            query.strings.join(" ").includes("clock_timestamp()")
              ? [{ lockedAt: now }]
              : [],
          reviewProgressInstallationBudgetV1: {
            findUniqueOrThrow: async () => ({
              nextMutationAt: now,
              cooldownUntil: null,
            }),
            update: async () => ({}),
          },
          reviewProgressPublicationV1: { count: async () => 1 },
        }),
    } as never);

    await expect(
      store.reserveInstallationMutation({
        // A worker clock ahead of the database must not read as a cooldown.
        publication: claimed(),
        now: new Date(now.getTime() + 30_000),
        minimumIntervalMs: 1_000,
      }),
    ).resolves.toEqual({ allowed: true });
    expect(statements[0]).toMatch(
      /VALUES \(\s*\?,\s*date_trunc\('milliseconds', clock_timestamp\(\) AT TIME ZONE 'UTC'\),\s*clock_timestamp\(\) AT TIME ZONE 'UTC'\s*\)/u,
    );
  });

  it("pages scopes in key order and keeps only posted comments still assembling", async () => {
    const scope = (pullRequestNumber: number) => ({
      workspaceId: "workspace-1",
      repositoryConnectionId: "repository-1",
      scmRepositoryIdentityId: "identity-1",
      pullRequestNumber,
      activeExecutionId: `execution-${pullRequestNumber}`,
      commentId: BigInt(pullRequestNumber) as bigint | null,
    });
    const findScopes = vi
      .fn()
      .mockResolvedValueOnce([
        scope(1),
        scope(2),
        { ...scope(4), commentId: null },
      ])
      .mockResolvedValueOnce([scope(3)])
      .mockResolvedValueOnce([]);
    const findProgress = vi
      .fn()
      .mockResolvedValueOnce([{ executionId: "execution-2" }])
      .mockResolvedValueOnce([]);
    const store = new PrismaReviewProgressPublicationStore({
      reviewProgressPublicationV1: { findMany: findScopes },
      reviewExecutionProgressV1: { findMany: findProgress },
    } as never);

    const first = await store.scanPromotionCandidates({
      after: null,
      limit: 3,
    });
    expect(first).toEqual({
      executionIds: ["execution-2"],
      nextCursor: {
        workspaceId: "workspace-1",
        repositoryConnectionId: "repository-1",
        scmRepositoryIdentityId: "identity-1",
        pullRequestNumber: 4,
      },
    });
    expect(findScopes.mock.calls[0]?.[0]).not.toHaveProperty("cursor");
    expect(findProgress).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          executionId: { in: ["execution-1", "execution-2"] },
          phase: { in: ["assembling", "publishing"] },
          terminalOutcome: null,
        },
      }),
    );

    // A short page ends the pass, so the next sweep starts from the first key.
    await expect(
      store.scanPromotionCandidates({ after: first.nextCursor, limit: 3 }),
    ).resolves.toEqual({ executionIds: [], nextCursor: null });
    expect(findScopes.mock.calls[1]?.[0]).toMatchObject({
      cursor: {
        workspaceId_repositoryConnectionId_scmRepositoryIdentityId_pullRequestNumber:
          first.nextCursor,
      },
      skip: 1,
      take: 3,
    });

    await expect(
      store.scanPromotionCandidates({ after: null, limit: 3 }),
    ).resolves.toEqual({ executionIds: [], nextCursor: null });
    expect(findProgress).toHaveBeenCalledTimes(2);
  });
});

function claimed() {
  return {
    scope: {
      workspaceId: "workspace-1",
      repositoryConnectionId: "repository-1",
      scmRepositoryIdentityId: "identity-1",
      pullRequestNumber: 42,
    },
    executionId: "execution-1",
    generation: 7n,
    headSha: "a".repeat(40),
    planHash: "b".repeat(64),
    desiredVersion: 73n,
    publishedVersion: 72n,
    commentId: 9n,
    publishedBodyHash: null,
    failureCount: 0,
    snapshot: {},
    terminal: false,
    repository: { owner: "acme", name: "rocket", githubInstallationId: 17n },
    claim: {
      claimId: "claim-1",
      ownerIdHash: "d".repeat(64),
      claimUntil: new Date(now.getTime() + 60_000),
    },
  } as const;
}
