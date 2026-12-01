import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { BrowserContext, APIResponse } from "playwright-core";
import type { Pool } from "pg";
import type { SessionRow } from "./browser.ts";
import { origin } from "./config.ts";
import { readActualSession, readJson } from "./actual-web-protocol.ts";

interface OwnerCounts {
  users: number;
  bindings: number;
  sessions: number;
  workspaces: number;
  members: number;
  nativeIdentities: number;
  grants: number;
  providerAccounts: number;
  repositories: number;
}
export async function ownerCounts(database: Pool): Promise<OwnerCounts> {
  const result = await database.query<OwnerCounts>(
    'SELECT (SELECT count(*)::int FROM "User") AS users, ' +
      '(SELECT count(*)::int FROM "CentralAccountBinding") AS bindings, ' +
      '(SELECT count(*)::int FROM "AuthSession") AS sessions, ' +
      '(SELECT count(*)::int FROM "Workspace") AS workspaces, ' +
      '(SELECT count(*)::int FROM "WorkspaceMember") AS members, ' +
      '(SELECT count(*)::int FROM "UserExternalIdentity") AS "nativeIdentities", ' +
      '(SELECT count(*)::int FROM "GitHubUserAuthorization") AS grants, ' +
      '(SELECT count(*)::int FROM "ProviderAccountConnection") AS "providerAccounts", ' +
      '(SELECT count(*)::int FROM "RepositoryConnection") AS repositories',
  );
  assert.equal(result.rows.length, 1);
  const row = result.rows[0];
  assert.ok(
    row !== undefined && Object.values(row).every(Number.isSafeInteger),
  );
  return row;
}

/** Private SQL witness only: its contents are never copied to public evidence. */
export async function ownerAssets(
  database: Pool,
  userId: string,
): Promise<string> {
  const result = await database.query<{ facts: string }>(
    "SELECT jsonb_build_object(" +
      "'user',(SELECT to_jsonb(u) FROM \"User\" u WHERE id=$1)," +
      '\'workspaces\',(SELECT jsonb_agg(to_jsonb(w) ORDER BY id) FROM "Workspace" w WHERE "personalOwnerUserId"=$1),' +
      '\'members\',(SELECT jsonb_agg(to_jsonb(m) ORDER BY id) FROM "WorkspaceMember" m WHERE "userId"=$1),' +
      '\'identities\',(SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM "UserExternalIdentity" i WHERE "userId"=$1),' +
      '\'grants\',(SELECT jsonb_agg(to_jsonb(g) ORDER BY id) FROM "GitHubUserAuthorization" g WHERE "userId"=$1)' +
      ")::text AS facts",
    [userId],
  );
  assert.equal(result.rows.length, 1);
  const facts = result.rows[0]?.facts;
  assert.ok(typeof facts === "string");
  return facts;
}

export async function personalWorkspace(
  database: Pool,
  userId: string,
): Promise<string> {
  const result = await database.query<{ id: string; role: string }>(
    'SELECT w.id,m.role FROM "Workspace" w JOIN "WorkspaceMember" m ON m."workspaceId"=w.id ' +
      'WHERE w."personalOwnerUserId"=$1 AND m."userId"=$1',
    [userId],
  );
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0]?.role, "owner");
  const id = result.rows[0]?.id;
  assert.ok(typeof id === "string");
  return id;
}

export async function sessionStillLive(
  database: Pool,
  row: SessionRow,
): Promise<void> {
  const result = await database.query<{ live: boolean }>(
    'SELECT "revokedAt" IS NULL AND "expiresAt">clock_timestamp() AS live FROM "AuthSession" WHERE id=$1',
    [row.id],
  );
  assert.deepEqual(result.rows, [{ live: true }]);
}

export async function assertConsentIntent(
  database: Pool,
  row: SessionRow,
  state: string,
  status: "pending" | "cancelled",
): Promise<void> {
  const result = await database.query<{
    userId: string;
    sessionDigest: string;
    status: string;
    encryptedVerifier: string | null;
  }>(
    'SELECT "userId","sessionDigest",status,"encryptedVerifier" FROM "GitHubConnectionIntent" WHERE "stateDigest"=$1',
    [createHash("sha256").update(state).digest("hex")],
  );
  assert.equal(result.rows.length, 1);
  const value = result.rows[0];
  assert.ok(value !== undefined);
  assert.equal(value.userId, row.user_id);
  assert.equal(
    value.sessionDigest,
    createHash("sha256").update(row.id).digest("hex"),
  );
  assert.equal(value.status, status);
  if (status === "pending")
    assert.ok(
      typeof value.encryptedVerifier === "string" &&
        value.encryptedVerifier.length > 0,
    );
  else assert.equal(value.encryptedVerifier, null);
}

/** Hold real workspace permission SQL, revoke locally, then release the same request. */
export async function denyAfterMembershipWait(
  context: BrowserContext,
  database: Pool,
  original: SessionRow,
): Promise<void> {
  const workspace = await personalWorkspace(database, original.user_id);
  const url = new URL(origin + "/api/dashboard/context-tools");
  url.searchParams.set("workspaceId", workspace);
  assert.deepEqual(
    await readJson(
      await context.request.get(url.href, {
        timeout: 5_000,
        maxRedirects: 0,
      }),
    ),
    { connections: [] },
  );
  const connection = await database.connect();
  let pending:
    | Promise<{ response: APIResponse } | { error: unknown }>
    | undefined;
  let primary: { error: unknown } | undefined;
  const cleanup: unknown[] = [];
  try {
    await connection.query("BEGIN");
    const pid = await connection.query<{ pid: number }>(
      "SELECT pg_backend_pid() AS pid",
    );
    assert.ok(Number.isSafeInteger(pid.rows[0]?.pid));
    await connection.query(
      'LOCK TABLE "WorkspaceMember" IN ACCESS EXCLUSIVE MODE',
    );
    pending = context.request
      .get(url.href, { timeout: 10_000, maxRedirects: 0 })
      .then(
        (response) => ({ response }),
        (error: unknown) => ({ error }),
      );
    const deadline = performance.now() + 5_000;
    let blocked = false;
    while (!blocked && performance.now() < deadline) {
      const observation = await database.query<{ blocked: boolean }>(
        "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() " +
          "AND $1=ANY(pg_blocking_pids(pid)) AND query LIKE '%\"WorkspaceMember\"%') AS blocked",
        [pid.rows[0]?.pid],
      );
      blocked = observation.rows[0]?.blocked === true;
      if (!blocked) await delay(25);
    }
    assert.equal(blocked, true);
    const changed = await database.query(
      'UPDATE "AuthSession" SET "revokedAt"=clock_timestamp() WHERE id=$1 AND "revokedAt" IS NULL',
      [original.id],
    );
    assert.equal(changed.rowCount, 1);
    await connection.query("COMMIT");
    const result = await pending;
    if ("error" in result) throw result.error;
    assert.deepEqual(await readJson(result.response, 503), {
      error: "context_tools_unavailable",
    });
    pending = undefined;
    assert.deepEqual(await readActualSession(context), {});
  } catch (error) {
    primary = { error };
  } finally {
    const rolled = await Promise.allSettled([connection.query("ROLLBACK")]);
    cleanup.push(
      ...rolled.flatMap((result) =>
        result.status === "rejected" ? [result.reason] : [],
      ),
    );
    connection.release();
    if (pending !== undefined) {
      const result = await pending;
      if ("response" in result) await result.response.dispose();
    }
  }
  if (primary !== undefined) throw primary.error;
  if (cleanup.length)
    throw new AggregateError(
      cleanup,
      "actual_web_permission_control_cleanup_failed",
    );
}
