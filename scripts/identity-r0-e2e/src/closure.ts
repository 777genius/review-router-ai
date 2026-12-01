import assert from "node:assert/strict";
import { join } from "node:path";
import type { Browser } from "playwright-core";
import type { Pool } from "pg";
import { createPrismaClient } from "@reviewrouter/platform-db";
import {
  CentralClosureFailure,
  PrismaCentralSessionStore,
  consumeCentralClosures,
  type CentralClosureReference,
} from "@reviewrouter/features-auth/central-session";
import {
  missingEmail,
  publicSession,
  session,
  signIn,
  token,
} from "./browser.ts";
import { TestCentralClosureAuthority } from "./closure-authority.ts";
import { loseClosureResponse } from "./closure-response-loss.ts";
import { originalReceipt } from "./live-proof-restart.ts";
import {
  authorityId,
  consumerId,
  databaseUrl,
  identityOrigin,
  incarnation,
  localSessionMilliseconds,
} from "./config.ts";
import { command } from "./process.ts";

async function assets(database: Pool): Promise<unknown> {
  const result = await database.query<{
    users: unknown;
    workspaces: unknown;
    memberships: unknown;
  }>(`
    SELECT (SELECT jsonb_agg(to_jsonb(u) ORDER BY u."id") FROM "User" u) AS users,
           (SELECT jsonb_agg(to_jsonb(w) ORDER BY w."id") FROM "Workspace" w) AS workspaces,
           (SELECT jsonb_agg(to_jsonb(m) ORDER BY m."id") FROM "WorkspaceMember" m) AS memberships`);
  assert.equal(result.rows.length, 1);
  return result.rows[0];
}

interface FenceRow {
  readonly authorityId: string;
  readonly authorityIncarnation: string;
  readonly accountId: string;
  readonly closureRevision: string;
  readonly participantGeneration: string;
  readonly manifestVersion: number;
  readonly recordedAt: Date;
}

async function localFence(
  database: Pool,
  reference: CentralClosureReference,
): Promise<FenceRow> {
  const observed = await database.query<FenceRow>(
    `
    SELECT "authorityId", "authorityIncarnation", "accountId",
           "closureRevision"::text, "participantGeneration"::text,
           "manifestVersion", "recordedAt"
      FROM "CentralClosedAccountFence"
     WHERE "authorityId"=$1 AND "authorityIncarnation"=$2 AND "accountId"=$3`,
    [
      reference.authorityId,
      reference.authorityIncarnation,
      reference.accountId,
    ],
  );
  assert.equal(observed.rows.length, 1);
  const row = observed.rows[0];
  assert.ok(row !== undefined && row.recordedAt.getTime() > 0);
  assert.deepEqual(
    { ...row, recordedAt: undefined },
    {
      ...reference,
      closureRevision: reference.closureRevision.toString(),
      participantGeneration: reference.participantGeneration.toString(),
      recordedAt: undefined,
    },
  );
  const active = await database.query<{ count: number }>(
    `
    SELECT count(*)::int FROM "AuthSession" s
    JOIN "CentralAccountBinding" b ON b."id"=s."bindingId"
    WHERE b."authorityId"=$1 AND b."authorityIncarnation"=$2 AND b."accountId"=$3
      AND (b."closedAt" IS NULL OR s."revokedAt" IS NULL)`,
    [
      reference.authorityId,
      reference.authorityIncarnation,
      reference.accountId,
    ],
  );
  assert.deepEqual(active.rows, [{ count: 0 }]);
  return row;
}

async function localSessionState(database: Pool): Promise<unknown> {
  const result = await database.query<{
    bindings: unknown;
    sessions: unknown;
  }>(`
    SELECT (SELECT jsonb_agg(to_jsonb(b) ORDER BY b."id") FROM "CentralAccountBinding" b) AS bindings,
           (SELECT jsonb_agg(to_jsonb(s) ORDER BY s."id") FROM "AuthSession" s) AS sessions`);
  assert.equal(result.rows.length, 1);
  return result.rows[0];
}

/** Real browser login, public terminal RPCs, and the actual consumer store. */
export async function exerciseClosure(
  browser: Browser,
  database: Pool,
  identityDatabase: Pool,
  fixture: {
    readonly producer: string;
    readonly logs: string;
    readonly secret: string;
    readonly signal: AbortSignal;
  },
): Promise<readonly string[]> {
  const completed: string[] = [];
  const complete = (name: string): void => {
    completed.push(name);
    process.stdout.write(
      JSON.stringify({ identityR0Case: name, result: "passed" }) + "\n",
    );
  };
  const context = await browser.newContext();
  const prisma = createPrismaClient({
    databaseUrl: databaseUrl(
      "RR_R0_DATABASE_URL",
      "review_router_identity_r0_test",
    ),
    poolMax: 1,
    poolConnectionTimeoutMs: 2_000,
    transactionMaxWaitMs: 5_000,
    transactionTimeoutMs: 5_000,
  });
  const store = new PrismaCentralSessionStore(prisma, { consumerId });
  const signal = AbortSignal.any([fixture.signal, AbortSignal.timeout(45_000)]);
  let direct: TestCentralClosureAuthority | undefined;
  let interrupted: TestCentralClosureAuthority | undefined;
  let resumed: TestCentralClosureAuthority | undefined;
  let relay: Awaited<ReturnType<typeof loseClosureResponse>> | undefined;
  const failures: unknown[] = [];
  try {
    // Retained cases include logout and process restart. This empty context
    // establishes a separate real login and original live window before closure.
    const observerDeadline = performance.now() + localSessionMilliseconds;
    const page = await signIn(context, "none");
    assert.equal(new URL(page.url()).pathname, "/");
    const originalToken = await token(context);
    const original = await session(database, originalToken);
    assert.equal(original.revoked_at, null);
    assert.equal(original.authority_id, authorityId);
    assert.equal(original.authority_incarnation, incarnation);
    missingEmail(await publicSession(context), original.expires_at);
    const receipt = await originalReceipt(identityDatabase, original);
    const originalWindowLive = async (): Promise<void> => {
      assert.deepEqual(
        await originalReceipt(identityDatabase, original, receipt.key),
        receipt,
      );
      // The observer starts before ResolveSelf. This bounds the original
      // process-local window without reconstructing that process's clock.
      assert.ok(
        performance.now() < observerDeadline,
        "Closure denial must precede the original live-proof deadline",
      );
    };
    const existingAssets = await assets(database);
    const earlierRevocations = await database.query<{
      id: string;
      revoked_at: Date;
    }>(
      'SELECT "id", "revokedAt" AS revoked_at FROM "AuthSession" WHERE "revokedAt" IS NOT NULL ORDER BY "id"',
    );
    direct = await TestCentralClosureAuthority.create(fixture.secret, signal);
    assert.deepEqual(await direct.listPending("", signal), {
      participants: [],
      nextAfterAccountId: "",
    });
    assert.deepEqual(await direct.listRepairRequired(signal), {
      participants: [],
      nextAfterAccountId: "",
    });

    // Truthfully reuse the producer-owned CLI's unchanged TEST-only guard.
    // The configured server and the command use this actual disposable database.
    const producerDatabase = databaseUrl(
      "RR_R0_IDENTITY_DATABASE_URL",
      "identity_test",
    );
    assert.deepEqual(
      (
        await identityDatabase.query<{ database: string }>(
          "SELECT current_database() AS database",
        )
      ).rows,
      [{ database: "identity_test" }],
    );
    assert.equal(incarnation, "keycloak-test-v1");
    const ready = await fetch(identityOrigin + "/health/ready", {
      signal: AbortSignal.any([signal, AbortSignal.timeout(2_000)]),
    });
    try {
      assert.equal(ready.status, 200);
    } finally {
      await ready.body?.cancel();
    }
    const result = await command(
      process.execPath,
      [
        ".test-build/packages/identity/tests/features/account/account-lifecycle.native.js",
        original.account_id,
        incarnation,
        "close",
        original.issued_revision,
      ],
      fixture.producer,
      join(fixture.logs, "closure-lifecycle.log"),
      { ...process.env, IDENTITY_TEST_DATABASE_URL: producerDatabase },
      15_000,
      signal,
    );
    const transition: unknown = JSON.parse(result);
    assert.deepEqual(transition, { action: "close", committed: true });
    const expected: CentralClosureReference = {
      authorityId,
      authorityIncarnation: incarnation,
      accountId: original.account_id,
      closureRevision: BigInt(original.issued_revision) + 1n,
      participantGeneration: BigInt(original.issued_generation),
      manifestVersion: 1,
    };
    assert.deepEqual(await direct.listPending("", signal), {
      participants: [expected],
      nextAfterAccountId: "",
    });
    let committed: FenceRow | undefined;
    const readback = direct;
    relay = await loseClosureResponse(async () => {
      assert.deepEqual(await readback.listRepairRequired(signal), {
        participants: [expected],
        nextAfterAccountId: "",
      });
      committed = await localFence(database, expected);
    }, signal);
    interrupted = await TestCentralClosureAuthority.create(
      fixture.secret,
      signal,
      relay.origin,
    );
    const started = performance.now();
    await assert.rejects(
      consumeCentralClosures(
        { afterAccountId: "", signal },
        { authority: interrupted, store },
      ),
      (error: unknown) =>
        error instanceof CentralClosureFailure &&
        error.reason === "unavailable",
    );
    assert.ok(
      performance.now() - started < 5_000,
      "The whole batch must fail before the report RPC timeout",
    );
    signal.throwIfAborted();
    assert.deepEqual(relay.observed(), {
      reports: 1,
      committedBeforeLoss: true,
    });
    assert.ok(committed !== undefined);
    assert.deepEqual(await localFence(database, expected), committed);
    assert.equal(await token(context), originalToken);
    const fenced = await session(database, originalToken);
    assert.ok(fenced.revoked_at !== null);
    assert.deepEqual({ ...fenced, revoked_at: null }, original);
    assert.ok(
      original.expires_at.getTime() > Date.now(),
      "The original live deadline must not cause closure denial",
    );
    await originalWindowLive();
    assert.deepEqual(await publicSession(context, originalToken), {});
    await originalWindowLive();
    const snapshot = await localSessionState(database);
    complete("closure-lost-report-fenced");

    await interrupted.close();
    interrupted = undefined;
    await relay.close();
    relay = undefined;
    await direct.close();
    direct = undefined;
    // An independently constructed adapter obtains its own real workload grant;
    // this is an in-process composition restart, not an OS-process restart.
    resumed = await TestCentralClosureAuthority.create(fixture.secret, signal);
    assert.deepEqual(
      await consumeCentralClosures(
        { afterAccountId: "", signal },
        { authority: resumed, store },
      ),
      { reported: 0, nextAfterAccountId: "" },
    );
    assert.deepEqual(await resumed.listRepairRequired(signal), {
      participants: [expected],
      nextAfterAccountId: "",
    });
    assert.deepEqual(await localFence(database, expected), committed);
    assert.deepEqual(await localSessionState(database), snapshot);
    complete("closure-repair-reconciled");

    assert.deepEqual(await store.recordClosureFence(expected), {
      recordedAt: committed.recordedAt,
    });
    await resumed.reportRepairRequired(expected, signal);
    assert.deepEqual(await resumed.listRepairRequired(signal), {
      participants: [expected],
      nextAfterAccountId: "",
    });
    assert.deepEqual(await localFence(database, expected), committed);
    assert.deepEqual(await localSessionState(database), snapshot);
    for (const earlier of earlierRevocations.rows) {
      assert.deepEqual(
        (
          await database.query<{ revoked_at: Date }>(
            'SELECT "revokedAt" AS revoked_at FROM "AuthSession" WHERE "id"=$1',
            [earlier.id],
          )
        ).rows,
        [{ revoked_at: earlier.revoked_at }],
      );
    }
    assert.deepEqual(await assets(database), existingAssets);
    assert.ok(
      original.expires_at.getTime() > Date.now(),
      "Reconciliation and replay must preserve a still-live original deadline",
    );
    await originalWindowLive();
    assert.deepEqual(await publicSession(context, originalToken), {});
    await originalWindowLive();
    complete("closure-replay-stable");

    const retry = await browser.newContext();
    try {
      const denied = await signIn(retry, "none");
      assert.equal(
        await denied.locator("body").innerText(),
        "R0 callback was not adopted",
      );
      assert.deepEqual(await publicSession(retry), {});
    } finally {
      await retry.close();
    }
    assert.deepEqual(await localSessionState(database), snapshot);
    assert.deepEqual(await assets(database), existingAssets);
    complete("closed-account-login-rejected");
  } catch (error) {
    failures.push(error);
  }
  const cleanup = await Promise.allSettled([
    interrupted?.close(),
    resumed?.close(),
    direct?.close(),
    relay?.close(),
    context.close(),
    prisma.$disconnect(),
  ]);
  failures.push(
    ...cleanup.flatMap((value) =>
      value.status === "rejected" ? [value.reason] : [],
    ),
  );
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1)
    throw new AggregateError(
      failures,
      "R5 closure exercise or owned cleanup failed",
    );
  return completed;
}
