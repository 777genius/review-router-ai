import { describe, expect, it, vi } from "vitest";
import {
  emitFailureDiagnostic,
  emitGitHubWebhookFailureDiagnostic,
  projectFailureDiagnostic,
  projectGitHubWebhookFailureDiagnostic,
  type FailureDiagnosticContext,
  type GitHubWebhookFailureDiagnosticContext,
} from "./failure-diagnostic";

const context: FailureDiagnosticContext = {
  event: "outbox.handler_failed",
  stage: "outbox_handler",
  occurredAt: "2026-11-29T12:00:00.000Z",
  outboxEventId: "event_1",
  attempts: 2,
  maxAttempts: 5,
  retryable: true,
  intendedDisposition: "retry",
};
const privateValue = "github_pat_private_customer_prompt_do_not_emit";

describe("bounded failure diagnostic projection", () => {
  it.each([
    [{ status: 429 }, { category: "rate_limited", httpStatus: 429 }],
    [
      { response: { status: 502 } },
      { category: "dependency_unavailable", httpStatus: 502 },
    ],
    [
      { meta: { code: "42501" } },
      { category: "permission_denied", sqlState: "42501" },
    ],
    [{ cause: { code: "40001" } }, { category: "database", sqlState: "40001" }],
    [
      {
        meta: {
          driverAdapterError: {
            cause: { originalCode: "42501", originalMessage: privateValue },
          },
        },
      },
      { category: "permission_denied", sqlState: "42501" },
    ],
    [
      { code: "ECONNRESET" },
      { category: "transport", transportCode: "ECONNRESET" },
    ],
  ])("projects only known dependency metadata", (error, expected) => {
    expect(projectFailureDiagnostic(error, context)).toMatchObject({
      schema: "reviewrouter.failure.v1",
      outboxEventId: "event_1",
      ...expected,
    });
  });

  it("never infers HTTP status from prose or copies arbitrary error attributes", () => {
    const error = Object.assign(new Error(privateValue + " HTTP 429"), {
      code: privateValue,
      stack: privateValue,
      headers: { authorization: privateValue },
      response: { data: { prompt: privateValue }, url: privateValue },
      meta: { code: "SECRET" },
    });
    const record = projectFailureDiagnostic(error, context);
    expect(record.category).toBe("unknown");
    expect(record).not.toHaveProperty("httpStatus");
    expect(record).not.toHaveProperty("sqlState");
    expect(JSON.stringify(record)).not.toContain(privateValue);
  });

  it("does not evaluate getters or toJSON and tolerates cyclic or hostile objects", () => {
    const read = vi.fn(() => {
      throw new Error(privateValue);
    });
    const error: Record<string, unknown> = { toJSON: read };
    error.cause = error;
    for (const key of ["message", "status", "code", "response", "meta"]) {
      Object.defineProperty(error, key, { get: read });
    }
    expect(projectFailureDiagnostic(error, context).category).toBe("unknown");
    expect(read).not.toHaveBeenCalled();
    const hostile = new Proxy(
      {},
      {
        getOwnPropertyDescriptor: read,
        getPrototypeOf: read,
        get: read,
      },
    );
    expect(projectFailureDiagnostic(hostile, context).category).toBe("unknown");
    expect(
      JSON.stringify(projectFailureDiagnostic(hostile, context)),
    ).not.toContain(privateValue);
  });

  it.each(["driverAdapterError", "cause", "originalCode"])(
    "does not evaluate Prisma adapter %s getters or inherited fields",
    (field) => {
      const read = vi.fn(() => {
        throw new Error(privateValue);
      });
      const cause = { originalCode: "42501" };
      const adapter = { cause };
      const meta = { driverAdapterError: adapter };
      const owner =
        field === "driverAdapterError"
          ? meta
          : field === "cause"
            ? adapter
            : cause;
      Object.defineProperty(owner, field, { get: read });
      expect(projectFailureDiagnostic({ meta }, context).category).toBe(
        "unknown",
      );
      expect(read).not.toHaveBeenCalled();
      const inherited = {
        meta: {
          driverAdapterError: {
            cause: Object.create({ originalCode: "42501" }),
          },
        },
      };
      expect(projectFailureDiagnostic(inherited, context).category).toBe(
        "unknown",
      );
    },
  );

  it("bounds the adapter path even for proxies, cycles and unapproved SQLSTATEs", () => {
    const hostile = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error(privateValue);
        },
      },
    );
    const cycle: Record<string, unknown> = {};
    cycle.cause = cycle;
    for (const adapter of [
      hostile,
      cycle,
      { cause: { originalCode: privateValue } },
    ]) {
      const record = projectFailureDiagnostic(
        { meta: { driverAdapterError: adapter } },
        context,
      );
      expect(record.category).toBe("unknown");
      expect(JSON.stringify(record)).not.toContain(privateValue);
    }
  });

  it("bounds context, rejects unapproved names and emits no nested context", () => {
    const record = projectFailureDiagnostic({ status: "429", code: "secret" }, {
      ...context,
      outboxEventId: privateValue.repeat(100),
      sourceRevision: privateValue,
      stage: privateValue,
      settlement: privateValue,
      attempts: Infinity,
      durationMs: -1,
      message: privateValue,
      nested: { secret: privateValue },
    } as never);
    expect(record.stage).toBe("unknown");
    expect(record).not.toHaveProperty("outboxEventId");
    expect(record).not.toHaveProperty("attempts");
    expect(record).not.toHaveProperty("settlement");
    expect(JSON.stringify(record)).not.toContain(privateValue);
    expect(JSON.stringify(record).length).toBeLessThan(1_024);
  });

  it("keeps the actual allowed settlement distinct from intended disposition", () => {
    const record = projectFailureDiagnostic(
      {},
      {
        ...context,
        event: "outbox.failure_settled",
        stage: "outbox_settlement",
        settlement: "stale_claim",
        sourceRevision: "a".repeat(40),
      },
    );
    expect(record).toMatchObject({
      intendedDisposition: "retry",
      settlement: "stale_claim",
      sourceRevision: "a".repeat(40),
    });
  });

  it("contains synchronous and accidental asynchronous sink failures", async () => {
    const throwing = {
      warn: () => {
        throw new Error(privateValue);
      },
    };
    expect(() => emitFailureDiagnostic(throwing, {}, context)).not.toThrow();
    const rejecting = { warn: () => Promise.reject(new Error(privateValue)) };
    emitFailureDiagnostic(rejecting, {}, context);
    await Promise.resolve();
  });
});

describe("bounded API webhook failure diagnostic projection", () => {
  const webhookContext: GitHubWebhookFailureDiagnosticContext = {
    phase: "process",
    occurredAt: context.occurredAt,
    deliveryHash: "a".repeat(64),
    eventName: "repository",
    action: "edited",
  };

  it.each([
    ["repository", "edited"],
    ["installation", "deleted"],
  ])(
    "correlates %s/%s with the shared Prisma permission classification",
    (eventName, action) => {
      const record = projectGitHubWebhookFailureDiagnostic(
        {
          message: privateValue,
          meta: {
            driverAdapterError: {
              cause: { originalCode: "42501", originalMessage: privateValue },
            },
          },
        },
        { ...webhookContext, eventName, action },
      );
      expect(record).toEqual({
        schema: "reviewrouter.failure.v1",
        service: "api",
        event: "github_webhook.processing_failed",
        code: "github_webhook_processing_failed",
        phase: "process",
        occurredAt: context.occurredAt,
        deliveryHash: "a".repeat(64),
        eventName,
        action,
        category: "permission_denied",
        sqlState: "42501",
      });
      expect(Object.isFrozen(record)).toBe(true);
      expect(JSON.stringify(record)).not.toContain(privateValue);
    },
  );

  it("does not log untrusted correlation, arbitrary actions or extra context", () => {
    for (const phase of ["verify", "parse"] as const) {
      const record = projectGitHubWebhookFailureDiagnostic(
        {},
        { ...webhookContext, phase },
      );
      expect(record).not.toHaveProperty("deliveryHash");
      expect(record).not.toHaveProperty("eventName");
      expect(record).not.toHaveProperty("action");
    }
    const record = projectGitHubWebhookFailureDiagnostic(
      { message: privateValue },
      {
        ...webhookContext,
        deliveryHash: privateValue,
        action: privateValue,
        occurredAt: privateValue,
        deliveryId: privateValue,
        payload: { token: privateValue },
      } as never,
    );
    expect(record).toEqual({
      schema: "reviewrouter.failure.v1",
      service: "api",
      event: "github_webhook.processing_failed",
      code: "github_webhook_processing_failed",
      phase: "process",
      eventName: "repository",
      category: "unknown",
    });
    expect(
      projectGitHubWebhookFailureDiagnostic(
        {},
        { ...webhookContext, eventName: "push", action: "deleted" },
      ),
    ).not.toHaveProperty("action");
    expect(JSON.stringify(record)).not.toContain(privateValue);
  });

  it("does not evaluate context accessors or propagate sink failures", async () => {
    const read = vi.fn(() => {
      throw new Error(privateValue);
    });
    const hostile = { ...webhookContext };
    for (const field of [
      "phase",
      "occurredAt",
      "deliveryHash",
      "eventName",
      "action",
    ]) {
      Object.defineProperty(hostile, field, { get: read });
    }
    expect(projectGitHubWebhookFailureDiagnostic({}, hostile).phase).toBe(
      "unknown",
    );
    expect(read).not.toHaveBeenCalled();
    expect(() =>
      emitGitHubWebhookFailureDiagnostic({ error: read }, {}, webhookContext),
    ).not.toThrow();
    emitGitHubWebhookFailureDiagnostic(
      { error: () => Promise.reject(new Error(privateValue)) },
      {},
      webhookContext,
    );
    await Promise.resolve();
  });
});
