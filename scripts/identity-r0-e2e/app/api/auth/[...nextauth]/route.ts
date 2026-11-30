import NextAuth from "next-auth";
import type { NextRequest } from "next/server";
import { Pool } from "pg";
import { PrismaCentralSessionStore } from "@reviewrouter/features-auth/central-session";
import { createPrismaClient } from "@reviewrouter/platform-db";
import { authOptions } from "../../../../src/auth-options.ts";
import { consumerId, databaseUrl } from "../../../../src/config.ts";
import { CallbackTransaction } from "../../../../src/transaction.ts";
import { LiveProofs } from "../../../../src/live-proof.ts";

// This explicit TEST host instance is neither persisted nor shared across processes.
const liveProofs = new LiveProofs();

interface RouteContext {
  readonly params: Promise<{ nextauth: string[] }>;
}

async function handler(
  request: NextRequest,
  context: RouteContext,
): Promise<Response> {
  const url = databaseUrl(
    "RR_R0_DATABASE_URL",
    "review_router_identity_r0_test",
  );
  const database = createPrismaClient({
    databaseUrl: url,
    poolMax: 1,
    poolConnectionTimeoutMs: 2_000,
    transactionMaxWaitMs: 5_000,
    transactionTimeoutMs: 5_000,
  });
  const pool = new Pool({
    connectionString: url,
    max: 1,
    connectionTimeoutMillis: 2_000,
    query_timeout: 5_000,
  });
  const owner = new CallbackTransaction(
    new PrismaCentralSessionStore(database, { consumerId }),
    pool,
    liveProofs,
  );
  let response: Response | undefined;
  let committed = false;
  let cleanupFailed: boolean;
  try {
    // The public library declares an untyped return. Narrow its actual runtime
    // boundary without importing its private core or asserting a fake Response.
    const result: unknown = await NextAuth(
      request,
      context,
      authOptions(owner, liveProofs),
    );
    if (!(result instanceof Response))
      throw new Error("Unexpected public NextAuth result");
    const { nextauth } = await context.params;
    const callback = nextauth[0] === "callback";
    committed = await owner.finish(!callback || (await owner.accepts(result)));
    response = committed
      ? result
      : callback
        ? new Response("R0 callback was not adopted", { status: 401 })
        : new Response("R0 authentication unavailable", { status: 503 });
  } catch {
    await owner.finish(false);
    response = new Response("R0 authentication unavailable", { status: 503 });
  } finally {
    const cleanup = await Promise.allSettled([
      database.$disconnect(),
      pool.end(),
    ]);
    cleanupFailed = cleanup.some((result) => result.status === "rejected");
  }
  if (cleanupFailed) {
    owner.discardUndeliveredReservation();
    throw new Error("R0 database cleanup incomplete");
  }
  if (response === undefined || (committed && !owner.canDeliver())) {
    return new Response("R0 authentication unavailable", { status: 503 });
  }
  return response;
}

export { handler as GET, handler as POST };
