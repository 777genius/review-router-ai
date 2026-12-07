import { Prisma, type PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import {
  capture,
  replayUsageSqlStatement,
  type Statement,
} from "./usage-sql-qualification";

type TransactionOptions = {
  isolationLevel?: Prisma.TransactionIsolationLevel;
  maxWait?: number;
  timeout?: number;
};

function database(elapsedMs = 6_000, queryError?: Error) {
  const events: string[] = [];
  const deadlineError = new Error("fixture interactive transaction expired");
  const plan = [
    {
      "QUERY PLAN": [
        {
          Plan: { "Node Type": "Result", "Actual Rows": 1 },
          "Execution Time": elapsedMs,
          "Planning Time": 1,
        },
      ],
    },
  ];
  const queryRaw = vi.fn(async (sql: Prisma.Sql | TemplateStringsArray) => {
    events.push(Array.isArray(sql) ? "settings" : "capture");
    return [{ value: "retained" }];
  });
  const queryRawUnsafe = vi.fn(async () => {
    events.push("explain");
    if (queryError) throw queryError;
    return plan;
  });
  const directQuery = vi.fn(async () => plan);
  const tx = { $queryRaw: queryRaw, $queryRawUnsafe: queryRawUnsafe };
  const transaction = vi.fn(
    async (
      run: (client: Prisma.TransactionClient) => Promise<unknown>,
      options?: TransactionOptions,
    ) => {
      events.push("begin");
      // Only the two raw query methods used by these helpers are modeled.
      const result = await run(tx as unknown as Prisma.TransactionClient);
      // A deterministic adapter boundary, not a PostgreSQL timing claim.
      if (elapsedMs > (options?.timeout ?? 5_000)) throw deadlineError;
      events.push("commit");
      return result;
    },
  );
  const prisma = {
    $transaction: transaction,
    $queryRawUnsafe: directQuery,
  } as unknown as PrismaClient;
  return {
    prisma,
    events,
    plan,
    queryRaw,
    queryRawUnsafe,
    directQuery,
    transaction,
    deadlineError,
  };
}

describe("Usage SQL qualification transaction policy", () => {
  it("replays the immutable captured policy instead of the client default", async () => {
    const db = database();
    const statements: Statement[] = [];
    const options: TransactionOptions = {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: 15_000,
      maxWait: 2_500,
    };
    const expectedOptions = { ...options };
    const sql = Prisma.sql`SELECT ${"retained"}::text AS value`;
    await capture(db.prisma, statements).$transaction(
      (tx) => tx.$queryRaw(sql),
      options,
    );
    expect(statements).toHaveLength(1);
    const statement = statements[0]!;
    expect(statement.transactionOptions).toEqual(expectedOptions);
    expect(statement.transactionOptions).not.toBe(options);
    expect(Object.isFrozen(statement.transactionOptions)).toBe(true);
    options.timeout = 1;
    options.maxWait = 1;
    options.isolationLevel = Prisma.TransactionIsolationLevel.Serializable;
    db.events.length = 0;
    db.transaction.mockClear();
    db.queryRaw.mockClear();

    await expect(
      replayUsageSqlStatement(db.prisma, statement, true),
    ).resolves.toBe(db.plan);
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(db.transaction.mock.calls[0]![1]).toEqual(expectedOptions);
    expect(db.events).toEqual(["begin", "settings", "explain", "commit"]);
    const setting = db.queryRaw.mock.calls[0]![0];
    expect(Array.isArray(setting)).toBe(true);
    if (!Array.isArray(setting))
      throw new Error("expected transaction-local JIT");
    expect(setting.join("")).toBe("SELECT set_config('jit','off',true) AS jit");
    expect(db.queryRawUnsafe).toHaveBeenCalledTimes(1);
    expect(db.queryRawUnsafe).toHaveBeenCalledWith(
      "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql.text,
      ...sql.values,
    );
    expect(db.directQuery).not.toHaveBeenCalled();

    const control = database();
    await expect(
      control.prisma.$transaction(
        (tx) => tx.$queryRawUnsafe("EXPLAIN (ANALYZE) SELECT 1"),
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      ),
    ).rejects.toBe(control.deadlineError);
  });

  const incompletePolicies: (TransactionOptions | undefined)[] = [
    undefined,
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  ];
  it.each(incompletePolicies)(
    "rejects missing or incomplete scoped policy before SQL (%j)",
    async (policy) => {
      const db = database();
      const statement = {
        text: "SELECT $1::text",
        values: ["retained"],
        ...(policy ? { transactionOptions: policy } : {}),
      };
      await expect(
        replayUsageSqlStatement(db.prisma, statement, true),
      ).rejects.toThrow(/captured/);
      expect(db.transaction).not.toHaveBeenCalled();
      expect(db.queryRaw).not.toHaveBeenCalled();
      expect(db.queryRawUnsafe).not.toHaveBeenCalled();
      expect(db.directQuery).not.toHaveBeenCalled();
    },
  );

  it.each(["query", "commit"] as const)(
    "propagates the original %s error without retry or baseline fallback",
    async (failure) => {
      const original = new Error("original EXPLAIN failure");
      const db = database(
        failure === "commit" ? 16_000 : 6_000,
        failure === "query" ? original : undefined,
      );
      const statement: Parameters<typeof replayUsageSqlStatement>[1] = {
        text: "SELECT $1::text",
        values: ["retained"],
        transactionOptions: {
          isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
          timeout: 15_000,
          maxWait: 2_500,
        },
      };
      await expect(
        replayUsageSqlStatement(db.prisma, statement, true),
      ).rejects.toBe(failure === "query" ? original : db.deadlineError);
      expect(db.transaction).toHaveBeenCalledTimes(1);
      expect(db.queryRawUnsafe).toHaveBeenCalledTimes(1);
      expect(db.directQuery).not.toHaveBeenCalled();
      expect(db.events).not.toContain("commit");
    },
  );

  it("keeps the baseline outside a new transaction with its exact parameters", async () => {
    const db = database();
    const statement = {
      text: 'SELECT projection FROM "UsageCall" WHERE "workspaceId"=$1',
      values: ["synthetic-workspace"],
    };
    await expect(replayUsageSqlStatement(db.prisma, statement)).resolves.toBe(
      db.plan,
    );
    expect(db.transaction).not.toHaveBeenCalled();
    expect(db.queryRaw).not.toHaveBeenCalled();
    expect(db.queryRawUnsafe).not.toHaveBeenCalled();
    expect(db.directQuery).toHaveBeenCalledTimes(1);
    expect(db.directQuery).toHaveBeenCalledWith(
      "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + statement.text,
      ...statement.values,
    );
  });
});
