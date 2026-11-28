import NextAuth from "next-auth";
import type { NextRequest } from "next/server";
import { Pool } from "pg";
import { authOptions } from "../../../../src/auth-options.ts";
import { databaseUrl } from "../../../../src/config.ts";
import { CallbackTransaction } from "../../../../src/transaction.ts";

interface RouteContext {
  readonly params: Promise<{ nextauth: string[] }>;
}

async function handler(
  request: NextRequest,
  context: RouteContext,
): Promise<Response> {
  const pool = new Pool({
    connectionString: databaseUrl(
      "RR_R0_DATABASE_URL",
      "review_router_identity_r0_test",
    ),
    max: 1,
    connectionTimeoutMillis: 2_000,
    query_timeout: 5_000,
  });
  const owner = new CallbackTransaction(pool);
  try {
    // The public library declares an untyped return. Narrow its actual runtime
    // boundary without importing its private core or asserting a fake Response.
    const result: unknown = await NextAuth(
      request,
      context,
      authOptions(owner),
    );
    if (!(result instanceof Response))
      throw new Error("Unexpected public NextAuth result");
    const { nextauth } = await context.params;
    const callback = nextauth[0] === "callback";
    const committed = await owner.finish(
      !callback || (await owner.accepts(result)),
    );
    if (!committed) {
      return callback
        ? new Response("R0 callback was not adopted", { status: 401 })
        : new Response("R0 authentication unavailable", { status: 503 });
    }
    return result;
  } catch {
    await owner.finish(false);
    return new Response("R0 authentication unavailable", { status: 503 });
  } finally {
    await pool.end();
  }
}

export { handler as GET, handler as POST };
