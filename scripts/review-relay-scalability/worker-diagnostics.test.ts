import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  summarizeWorkerError,
  summarizeWorkerFailure,
} from "./worker-diagnostics";

const secret = "postgresql://private:password@host/db Bearer secret-value";

describe("bounded worker diagnostics", () => {
  it("preserves returned due and publication failures without raw messages", () => {
    expect(
      summarizeWorkerFailure({
        phase: "review_v2.due_item",
        safeErrorSummary: "review_completion_advance_failed",
      }),
    ).toEqual({
      phase: "review_v2.due_item",
      code: "review_completion_advance_failed",
    });
    expect(
      summarizeWorkerFailure({
        phase: "review_v2.publication_item",
        safeErrorSummary: secret,
      }),
    ).toEqual({ phase: "review_v2.publication_item", code: "unclassified" });
  });

  it("rejects caller-created phases and plausible but unlisted error codes", () => {
    for (const phase of [secret, "review_v2.tenant_123", null, {}])
      expect(
        summarizeWorkerFailure({
          phase,
          safeErrorSummary: "review_completion_new_error_with_private_id",
        }),
      ).toEqual({ phase: "unclassified", code: "unclassified" });
  });

  it("retains a known drain cause while dropping message suffixes and stacks", () => {
    const error = new Error("load_worker_failed", {
      cause: new Error("review_v2_e2e_worker_did_not_settle"),
    });
    error.stack = secret;
    expect(summarizeWorkerError(error)).toEqual({
      name: "Error",
      code: "load_worker_failed",
      sqlState: null,
      cause: {
        name: "Error",
        code: "review_v2_e2e_worker_did_not_settle",
        sqlState: null,
        cause: null,
      },
    });
    const sensitive = new Error(`load_worker_failed ${secret}`);
    sensitive.name = secret;
    expect(summarizeWorkerError(sensitive)).toEqual({
      name: "unclassified",
      code: "unclassified",
      sqlState: null,
      cause: null,
    });
    expect(JSON.stringify(summarizeWorkerError(error))).not.toContain(secret);
    expect(
      summarizeWorkerError(new Error("load_worker_returned_failures")).code,
    ).toBe("load_worker_returned_failures");
  });

  it.each([
    ["P2010", "40001"],
    ["P2010", "40P01"],
    ["P2039", "40001"],
    ["P2039", "40P01"],
  ] as const)(
    "records typed Prisma %s metadata %s without its SQL or message",
    (code, state) => {
      const error = new Prisma.PrismaClientKnownRequestError(secret, {
        code,
        clientVersion: "test",
        meta: { code: state, message: secret, query: secret },
      });
      expect(summarizeWorkerError(error)).toEqual({
        name: "PrismaClientKnownRequestError",
        code,
        sqlState: state,
        cause: null,
      });
    },
  );

  it("does not accept lookalike Prisma codes or arbitrary SQLSTATE metadata", () => {
    const lookalike = Object.assign(new Error(secret), { code: "P2034" });
    expect(summarizeWorkerError(lookalike).code).toBe("unclassified");
    const error = new Prisma.PrismaClientKnownRequestError(secret, {
      code: "P2010",
      clientVersion: "test",
      meta: { code: "23505", message: secret },
    });
    expect(summarizeWorkerError(error).sqlState).toBeNull();
    const unknownCode = new Prisma.PrismaClientKnownRequestError(secret, {
      code: "P2999",
      clientVersion: secret,
      meta: { code: "40001", message: secret },
    });
    expect(summarizeWorkerError(unknownCode)).toEqual({
      name: "PrismaClientKnownRequestError",
      code: "unclassified",
      sqlState: null,
      cause: null,
    });
    expect(summarizeWorkerError({ name: secret, cause: secret })).toEqual({
      name: "unclassified",
      code: "unclassified",
      sqlState: null,
      cause: null,
    });
  });

  it.each(["P2010", "P2039"])(
    "reads only allowed SQLSTATE from nested typed Prisma %s adapter metadata",
    (code) => {
      const error = new Prisma.PrismaClientKnownRequestError(secret, {
        code,
        clientVersion: "test",
        meta: {
          driverAdapterError: {
            cause: { originalCode: "40P01", originalMessage: secret },
          },
          query: secret,
        },
      });
      expect(summarizeWorkerError(error)).toEqual({
        name: "PrismaClientKnownRequestError",
        code,
        sqlState: "40P01",
        cause: null,
      });
    },
  );

  it.each([
    new Error("timeout exceeded when trying to connect"),
    new Prisma.PrismaClientKnownRequestError(
      "Transaction API error: Unable to start a transaction in the given time.",
      { code: "P2028", clientVersion: "test" },
    ),
  ])(
    "labels an admitted database acquisition timeout without copying its message",
    (error) => {
      expect(summarizeWorkerError(error)).toEqual({
        name: error.name,
        code: "database_acquisition_timeout",
        sqlState: null,
        cause: null,
      });
    },
  );

  it("does not infer acquisition timeout or SQLSTATE from free-form text", () => {
    for (const message of [
      `timeout exceeded when trying to connect ${secret}`,
      "Transaction API error: Unable to start a transaction in the given time.",
      "40001 timeout exceeded when trying to connect",
    ])
      expect(summarizeWorkerError(new Error(message)).code).toBe(
        "unclassified",
      );
    const executionTimeout = new Prisma.PrismaClientKnownRequestError(secret, {
      code: "P2028",
      clientVersion: "test",
    });
    expect(summarizeWorkerError(executionTimeout).code).toBe("P2028");
    const unstructured = new Prisma.PrismaClientKnownRequestError(secret, {
      code: "P2039",
      clientVersion: "test",
      meta: { code: "23505", message: "40001 " + secret },
    });
    expect(summarizeWorkerError(unstructured)).toEqual({
      name: "PrismaClientKnownRequestError",
      code: "P2039",
      sqlState: null,
      cause: null,
    });
    expect(JSON.stringify(summarizeWorkerError(unstructured))).not.toContain(
      secret,
    );
  });

  it("recognizes only the exact pg-pool connection timeout without exporting its cause text", () => {
    const error = new Error("Connection terminated due to connection timeout", {
      cause: new Error(secret),
    });
    error.stack = secret;
    const summary = summarizeWorkerError(error);
    expect(summary).toEqual({
      name: "Error",
      code: "database_connection_timeout",
      sqlState: null,
      cause: {
        name: "Error",
        code: "unclassified",
        sqlState: null,
        cause: null,
      },
    });
    expect(JSON.stringify(summary)).not.toContain(secret);
    for (const message of [
      `Connection terminated due to connection timeout ${secret}`,
      "connection terminated due to connection timeout",
      "Connection terminated unexpectedly",
    ])
      expect(summarizeWorkerError(new Error(message)).code).toBe(
        "unclassified",
      );
    expect(
      summarizeWorkerError({
        name: "Error",
        message: "Connection terminated due to connection timeout",
      }).code,
    ).toBe("unclassified");
  });

  it("records bounded adapter facts without copying the driver cause", () => {
    const error = new Error(secret, {
      cause: {
        kind: "TransactionWriteConflict",
        originalCode: "40001",
        originalMessage: secret,
      },
    });
    error.name = "DriverAdapterError";
    expect(summarizeWorkerError(error)).toEqual({
      name: "DriverAdapterError",
      code: "transaction_write_conflict",
      sqlState: "40001",
      cause: null,
    });
  });

  it("bounds long and cyclic cause chains to two cause nodes", () => {
    const error = new Error("load_worker_failed");
    error.cause = error;
    const summary = summarizeWorkerError(error);
    expect(summary.cause?.cause?.cause).toBeNull();
    expect(JSON.stringify(summary).length).toBeLessThan(500);
    const secretCause = new Error("load_worker_failed", { cause: secret });
    expect(summarizeWorkerError(secretCause).cause).toBeNull();
  });
});
