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

  it.each(["40001", "40P01"])(
    "records typed Prisma metadata %s without its SQL or message",
    (state) => {
      const error = new Prisma.PrismaClientKnownRequestError(secret, {
        code: "P2010",
        clientVersion: "test",
        meta: { code: state, message: secret, query: secret },
      });
      expect(summarizeWorkerError(error)).toEqual({
        name: "PrismaClientKnownRequestError",
        code: "P2010",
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

  it("reads only allowed SQLSTATE from nested typed Prisma adapter metadata", () => {
    const error = new Prisma.PrismaClientKnownRequestError(secret, {
      code: "P2010",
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
      code: "P2010",
      sqlState: "40P01",
      cause: null,
    });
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
