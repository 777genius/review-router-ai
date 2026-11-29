import { describe, expect, it, vi } from "vitest";
import {
  InMemoryOutboxEventRepository,
  OutboxHandlerError,
  processOutboxBatch,
  type OutboxEvent,
  type OutboxHandler,
} from "@reviewrouter/features-outbox";
import {
  type ConflictReviewGitHubGatewayPort,
  type ConflictReviewRepositoryPort,
  type ConflictReviewRepository,
} from "@reviewrouter/features-conflict-review";
import { createConflictReviewDetectionRequestedHandler } from "@reviewrouter/features-conflict-review/outbox";
import { createOutboxFailureDiagnostics } from "./outbox-failure-diagnostics";

const now = new Date("2026-11-29T12:00:00.000Z");
const clock = { now: () => now };
const secret = "private_prompt_github_pat_do_not_emit";
const repository: ConflictReviewRepository = {
  workspaceId: "workspace_1",
  repositoryId: "repository_1",
  githubRepositoryId: "123",
  githubInstallationId: "456",
  owner: "fixture",
  name: "example",
  fullName: "fixture/example",
  defaultBranch: "main",
  selected: true,
  installationStatus: "active",
};

describe("outbox failure diagnostics through real orchestration", () => {
  it.each([true, false])(
    "preserves retryable=%s and safe durable summaries",
    async (retryable) => {
      const fixture = failureFixture(
        new OutboxHandlerError(secret, "test_retry", retryable),
      );
      const result = await fixture.run();
      expect(result.retried).toBe(retryable ? 1 : 0);
      expect(result.deadLettered).toBe(retryable ? 0 : 1);
      expect(fixture.records).toMatchObject([
        {
          event: "outbox.handler_failed",
          intendedDisposition: retryable ? "retry" : "dead_letter",
        },
        {
          event: "outbox.failure_settled",
          settlement: retryable ? "retry_wait" : "dead_letter",
        },
      ]);
      const saved = [...fixture.outbox.events.values()][0]!;
      expect(saved.lastErrorCode).toBe("test_retry");
      expect(saved.safeLastErrorSummary).toBe("outbox_application_failure");
      expect(JSON.stringify(fixture.records)).not.toContain(secret);
      expect(
        fixture.records.every((record) => record.outboxEventId === "event_1"),
      ).toBe(true);
    },
  );

  it("preserves reconciliation beyond the ordinary attempt limit", async () => {
    const error = Object.assign(
      new OutboxHandlerError(secret, "test_retry", true),
      {
        preserveReconciliation: true,
      },
    );
    const fixture = failureFixture(error, { maxAttempts: 1 });
    expect((await fixture.run()).retried).toBe(1);
    expect(fixture.records[1]).toMatchObject({ settlement: "retry_wait" });
  });

  it.each([
    { code: "42501" },
    { code: "P2010", meta: { code: "42501" } },
    { cause: { code: "42501" } },
    new Error('Code: "42501" permission denied for table private_customer'),
  ])("preserves the existing database permission signal", async (error) => {
    const fixture = failureFixture(error);
    await fixture.run();
    const saved = [...fixture.outbox.events.values()][0]!;
    expect(saved.lastErrorCode).toBe("db_permission_denied");
    expect(saved.safeLastErrorSummary).toBe(
      "outbox_database_permission_denied",
    );
    expect(JSON.stringify(fixture.records)).not.toContain("private_customer");
  });

  it("settles getter, proxy and cyclic exceptions without leaking or evaluating getters", async () => {
    const getter = vi.fn(() => {
      throw new Error(secret);
    });
    const cyclic: Record<string, unknown> = { message: secret };
    cyclic.cause = cyclic;
    const withGetters = Object.defineProperties(
      {},
      {
        code: { get: getter },
        meta: { get: getter },
        cause: { get: getter },
        message: { get: getter },
        preserveReconciliation: { get: getter },
      },
    );
    const hostile = new Proxy(
      {},
      {
        get: getter,
        getOwnPropertyDescriptor: getter,
        getPrototypeOf: getter,
      },
    );
    for (const error of [withGetters, cyclic]) {
      const fixture = failureFixture(error);
      expect((await fixture.run()).retried).toBe(1);
      expect(JSON.stringify(fixture.records)).not.toContain(secret);
    }
    expect(getter).not.toHaveBeenCalled();
    const fixture = failureFixture(hostile);
    expect((await fixture.run()).retried).toBe(1);
    expect(JSON.stringify(fixture.records)).not.toContain(secret);
  });

  it("does not report a durable retry if storage settlement throws", async () => {
    const fixture = failureFixture(new Error(secret));
    const storageFailure = new Error("fixture_storage_failure");
    vi.spyOn(fixture.outbox, "markRetry").mockRejectedValue(storageFailure);
    await expect(fixture.run()).rejects.toBe(storageFailure);
    expect(fixture.records).toHaveLength(1);
    expect(fixture.records[0]).toMatchObject({
      event: "outbox.handler_failed",
      intendedDisposition: "retry",
    });
    expect(fixture.records[0]).not.toHaveProperty("settlement");
  });

  it("reports actual stale-claim settlement without claiming a dead letter", async () => {
    const fixture = failureFixture(
      new OutboxHandlerError(secret, "denied", false),
    );
    vi.spyOn(fixture.outbox, "markDeadLetter").mockResolvedValue({
      status: "stale_claim",
    });
    const result = await fixture.run();
    expect(result.staleClaims).toBe(1);
    expect(result.deadLettered).toBe(0);
    expect(fixture.records[1]).toMatchObject({
      intendedDisposition: "dead_letter",
      settlement: "stale_claim",
    });
  });

  it("keeps handler settlement independent of diagnostic sink failure", async () => {
    const fixture = failureFixture(new Error(secret), { sinkFails: true });
    expect((await fixture.run()).retried).toBe(1);
  });

  it("settles its claim when diagnostics requests shutdown", async () => {
    const outbox = new InMemoryOutboxEventRepository();
    const stop = new AbortController();
    const records: Record<string, unknown>[] = [];
    const diagnostics = createOutboxFailureDiagnostics({
      warn: (_message: string, context?: Record<string, unknown>) => {
        records.push(context ?? {});
        stop.abort();
        throw new Error("fixture_sink_failure");
      },
    });
    const handle = vi.fn(async () => {
      throw new OutboxHandlerError(secret, "test_retry", true);
    });
    const handler: OutboxHandler = {
      type: "diagnostic.test",
      version: 1,
      handle,
    };
    for (const idempotencyKey of ["event_1", "event_2"]) {
      await outbox.enqueue({
        type: handler.type,
        version: handler.version,
        idempotencyKey,
        occurredAt: now,
        payload: { secret },
      });
    }

    const result = await processOutboxBatch(
      {
        limit: 2,
        handlers: [handler],
        claimOwnerHash: "a".repeat(64),
        processingLeaseMs: 60_000,
        signal: stop.signal,
      },
      { outbox, clock, failureObserver: diagnostics.outbox },
    );

    expect(stop.signal.aborted).toBe(true);
    expect(handle).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      claimed: 1,
      processed: 0,
      retried: 1,
      deadLettered: 0,
      staleClaims: 0,
    });
    expect(outbox.events.get("event_1")).toMatchObject({
      status: "retry_wait",
      attempts: 1,
      claimId: null,
      lastErrorCode: "test_retry",
      safeLastErrorSummary: "outbox_application_failure",
    });
    expect(outbox.events.get("event_2")).toMatchObject({
      status: "pending",
      attempts: 0,
      claimId: null,
    });
    expect(records).toHaveLength(2);
    expect(records).toMatchObject([
      { event: "outbox.handler_failed", outboxEventId: "event_1" },
      {
        event: "outbox.failure_settled",
        outboxEventId: "event_1",
        settlement: "retry_wait",
      },
    ]);
    expect(JSON.stringify(records)).not.toContain(secret);
  });
});

describe("conflict dependency boundaries and successful effects", () => {
  it("does not retry a successful conflict dispatch when success logging throws", async () => {
    const fixture = conflictFixture();
    fixture.info.mockImplementation(() => {
      throw new Error(secret);
    });
    const result = await fixture.run();
    expect(result.processed).toBe(1);
    expect(result.retried).toBe(0);
    expect(fixture.github.dispatchConflictReview).toHaveBeenCalledTimes(1);
    expect(fixture.repositories.markAttemptDispatched).toHaveBeenCalledTimes(1);
    expect(fixture.records).toHaveLength(0);
  });

  it.each([
    ["repository_read", "repositories", "findRepositoryByGitHubIdentity"],
    ["rollout_read", "rolloutPolicy", "isConflictReviewFallbackAllowed"],
    ["workflow_read", "github", "getReviewWorkflowCapability"],
    ["pull_request_read", "github", "getPullRequest"],
    ["attempt_create", "repositories", "tryCreateAttempt"],
    ["dispatch_send", "github", "dispatchConflictReview"],
    ["dispatch_record", "repositories", "markAttemptDispatched"],
  ] as const)(
    "correlates %s without copying the underlying error",
    async (stage, owner, method) => {
      const fixture = conflictFixture();
      const error = Object.assign(new Error(secret), { status: 429 });
      const failure = vi.fn().mockRejectedValue(error);
      Object.assign(fixture[owner], { [method]: failure });
      const result = await fixture.run();
      expect(result.retried).toBe(1);
      const boundary = fixture.records.find(
        (record) => record.event === "conflict_review.operation_failed",
      );
      expect(boundary).toMatchObject({
        stage,
        category: "rate_limited",
        httpStatus: 429,
        outboxEventId: "event_1",
      });
      expect(fixture.records.at(-1)).toMatchObject({
        event: "outbox.failure_settled",
        settlement: "retry_wait",
        outboxEventId: "event_1",
      });
      expect(JSON.stringify(fixture.records)).not.toContain(secret);
      const failureCall = fixture.repositories.markAttemptFailed.mock.calls[0];
      if (failureCall) {
        expect(failureCall[0].safeErrorSummary).toBe(
          "conflict_review_dependency_failed",
        );
      }
    },
  );

  it("identifies failed PR listing for a base-push event", async () => {
    const fixture = conflictFixture();
    fixture.github.listOpenPullRequestNumbersForBase.mockRejectedValue(
      new Error(secret),
    );
    expect(
      (
        await fixture.run({
          source: "base_push",
          deliveryId: "delivery_1",
          githubRepositoryId: "123",
          githubInstallationId: "456",
          repositoryFullName: "fixture/example",
          baseRef: "main",
        })
      ).retried,
    ).toBe(1);
    expect(fixture.records[0]).toMatchObject({ stage: "pull_request_list" });
  });

  it("identifies dispatch refresh without issuing a second effect", async () => {
    const fixture = conflictFixture();
    fixture.repositories.tryCreateAttempt.mockImplementation(async (input) => ({
      created: false,
      attempt: {
        ...input,
        id: "old_attempt",
        status: "failed",
        version: 1,
        postingManifestHash: null,
      },
    }));
    fixture.repositories.refreshAttemptDispatch.mockRejectedValue(
      new Error(secret),
    );
    expect((await fixture.run()).retried).toBe(1);
    expect(fixture.records[0]).toMatchObject({ stage: "dispatch_refresh" });
    expect(fixture.github.dispatchConflictReview).not.toHaveBeenCalled();
  });

  it("distinguishes dispatch failure from failed persistence of its outcome", async () => {
    const fixture = conflictFixture();
    fixture.github.dispatchConflictReview.mockRejectedValue(new Error(secret));
    fixture.repositories.markAttemptFailed.mockRejectedValue({ code: "42501" });
    expect((await fixture.run()).retried).toBe(1);
    const boundaryRecords = fixture.records.filter(
      (record) => record.event === "conflict_review.operation_failed",
    );
    expect(boundaryRecords).toMatchObject([
      { stage: "dispatch_send", category: "unknown" },
      {
        stage: "dispatch_failure_record",
        category: "permission_denied",
        sqlState: "42501",
      },
    ]);
    expect(JSON.stringify(fixture.records)).not.toContain(secret);
  });

  it("preserves original error identity even if the stage observer throws", async () => {
    const fixture = conflictFixture();
    const error = new Error(secret);
    fixture.github.getPullRequest.mockRejectedValue(error);
    const handler = createConflictReviewDetectionRequestedHandler({
      ...fixture.dependencies,
      failureObserver: {
        observeFailure: () => {
          throw new Error("sink");
        },
      },
    });
    await expect(handler.handle(eventForHandler())).rejects.toBe(error);
  });

  it("distinguishes the same generic exception at two stages and events", async () => {
    const first = conflictFixture("event_a");
    const second = conflictFixture("event_b");
    const error = new Error(secret);
    first.repositories.findRepositoryByGitHubIdentity.mockRejectedValue(error);
    second.github.getReviewWorkflowCapability.mockRejectedValue(error);
    await Promise.all([first.run(), second.run()]);
    expect(first.records[0]).toMatchObject({
      outboxEventId: "event_a",
      stage: "repository_read",
      category: "unknown",
    });
    expect(second.records[0]).toMatchObject({
      outboxEventId: "event_b",
      stage: "workflow_read",
      category: "unknown",
    });
  });
});

function recordSink(sinkFails = false) {
  const records: Record<string, unknown>[] = [];
  const logger = {
    warn: (_message: string, context?: Record<string, unknown>) => {
      if (sinkFails) throw new Error(secret);
      records.push(context ?? {});
    },
  };
  return { records, diagnostics: createOutboxFailureDiagnostics(logger) };
}

function failureFixture(
  error: unknown,
  options: { maxAttempts?: number; sinkFails?: boolean } = {},
) {
  const outbox = new InMemoryOutboxEventRepository();
  const sink = recordSink(options.sinkFails);
  const handler: OutboxHandler = {
    type: "diagnostic.test",
    version: 1,
    handle: async () => {
      throw error;
    },
  };
  return {
    ...sink,
    outbox,
    run: async () => {
      await outbox.enqueue({
        type: handler.type,
        version: 1,
        idempotencyKey: "event_1",
        maxAttempts: options.maxAttempts ?? 5,
        occurredAt: now,
        payload: { secret },
      });
      return process(outbox, handler, sink.diagnostics);
    },
  };
}

function conflictFixture(eventId = "event_1") {
  const outbox = new InMemoryOutboxEventRepository();
  const sink = recordSink();
  const repositories = {
    findRepositoryByGitHubIdentity: vi.fn(async () => repository),
    tryCreateAttempt: vi.fn<ConflictReviewRepositoryPort["tryCreateAttempt"]>(
      async (input) => ({
        created: true as const,
        attempt: {
          ...input,
          id: "attempt_1",
          status: "recorded" as const,
          version: 1,
          postingManifestHash: null,
        },
      }),
    ),
    refreshAttemptDispatch: vi.fn<
      ConflictReviewRepositoryPort["refreshAttemptDispatch"]
    >(async () => null),
    markAttemptDispatched: vi.fn(async () => undefined),
    markAttemptFailed: vi.fn<ConflictReviewRepositoryPort["markAttemptFailed"]>(
      async () => undefined,
    ),
    markAttemptSkipped: vi.fn(async () => undefined),
  } satisfies ConflictReviewRepositoryPort;
  const github = {
    listOpenPullRequestNumbersForBase: vi.fn(async () => [7]),
    getReviewWorkflowCapability: vi.fn(async () => ({
      supported: true as const,
    })),
    getPullRequest: vi.fn(async () => ({
      repositoryFullName: repository.fullName,
      number: 7,
      state: "open",
      draft: false,
      merged: false,
      headSha: "a".repeat(40),
      headRef: "feature",
      headRepositoryFullName: repository.fullName,
      baseSha: "b".repeat(40),
      baseRef: "main",
      baseRepositoryFullName: repository.fullName,
      mergeable: false,
      mergeableState: "dirty",
    })),
    dispatchConflictReview: vi.fn(async () => undefined),
  } satisfies ConflictReviewGitHubGatewayPort;
  const info = vi.fn();
  const rolloutPolicy = {
    isConflictReviewFallbackAllowed: vi.fn(async () => true),
  };
  const dependencies = {
    repositories,
    github,
    rolloutPolicy,
    clock,
    logger: { info },
  };
  const handler = createConflictReviewDetectionRequestedHandler({
    ...dependencies,
    failureObserver: sink.diagnostics.conflict,
  });
  return {
    ...sink,
    outbox,
    repositories,
    github,
    rolloutPolicy,
    info,
    dependencies,
    run: async (payload = eventForHandler().payload) => {
      await outbox.enqueue({
        type: handler.type,
        version: 1,
        idempotencyKey: eventId,
        occurredAt: now,
        payload,
      });
      return process(outbox, handler, sink.diagnostics);
    },
  };
}

function process(
  outbox: InMemoryOutboxEventRepository,
  handler: OutboxHandler,
  diagnostics: ReturnType<typeof createOutboxFailureDiagnostics>,
) {
  return processOutboxBatch(
    {
      limit: 1,
      handlers: [handler],
      claimOwnerHash: "a".repeat(64),
      processingLeaseMs: 60_000,
    },
    { outbox, clock, failureObserver: diagnostics.outbox },
  );
}

function eventForHandler(): OutboxEvent {
  return {
    id: "event_1",
    type: "conflict_review.detection_requested",
    version: 1,
    idempotencyKey: "event_1",
    workspaceId: "workspace_1",
    repositoryId: "repository_1",
    aggregateId: null,
    status: "processing",
    attempts: 1,
    maxAttempts: 5,
    nextAttemptAt: null,
    claimId: "claim_1",
    claimVersion: 1n,
    claimOwnerHash: "a".repeat(64),
    claimUntil: new Date(now.getTime() + 60_000),
    occurredAt: now,
    payload: {
      source: "pull_request",
      deliveryId: "delivery_1",
      githubRepositoryId: "123",
      githubInstallationId: "456",
      repositoryFullName: "fixture/example",
      pullRequestNumber: 7,
      action: "synchronize",
    },
  };
}
