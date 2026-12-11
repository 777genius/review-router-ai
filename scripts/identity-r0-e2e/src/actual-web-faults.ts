import assert from "node:assert/strict";
import type { BrowserContext } from "playwright-core";
import type { Pool } from "pg";
import { missingEmail, session, token, type SessionRow } from "./browser.ts";
import { origin } from "./config.ts";
import { ownerCounts } from "./actual-web-database.ts";
import {
  assertNoSessionCookie,
  assertSignInFailure,
  loginThroughPublicSignIn,
  readActualSession,
} from "./actual-web-protocol.ts";

/** Fail the real transaction at commit, after session insertion and reservation. */
export async function exerciseCommitFailure(
  context: BrowserContext,
  database: Pool,
): Promise<void> {
  const before = await ownerCounts(database);
  let primary: { error: unknown } | undefined;
  let cleanupFailure: { error: unknown } | undefined;
  try {
    await database.query(
      "CREATE FUNCTION actual_web_refuse_commit() RETURNS trigger LANGUAGE plpgsql AS $$ " +
        "BEGIN RAISE EXCEPTION 'actual_web_controlled_commit_failure'; END $$; " +
        'CREATE CONSTRAINT TRIGGER actual_web_refuse_commit AFTER INSERT ON "AuthSession" ' +
        "DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION actual_web_refuse_commit()",
    );
    const result = await loginThroughPublicSignIn(context);
    assert.equal(result.callbackStatus, 303);
    assertSignInFailure(result.page.url(), "SignInFailed");
    await assertNoSessionCookie(context);
    assert.deepEqual(await readActualSession(context), {});
    assert.deepEqual(await ownerCounts(database), before);
  } catch (error) {
    primary = { error };
  } finally {
    try {
      await database.query(
        'DROP TRIGGER IF EXISTS actual_web_refuse_commit ON "AuthSession"; ' +
          "DROP FUNCTION IF EXISTS actual_web_refuse_commit()",
      );
    } catch (error) {
      cleanupFailure = { error };
    }
  }
  if (primary !== undefined) throw primary.error;
  if (cleanupFailure !== undefined) throw cleanupFailure.error;
  assert.deepEqual(await ownerCounts(database), before);
}

/** Temporary, reversible owning-column unavailability makes the actual SELECT fail. */
export async function exerciseSessionReadFailure(
  context: BrowserContext,
  database: Pool,
  original: SessionRow,
): Promise<void> {
  const cookie = await token(context);
  let renamed = false;
  let primary: { error: unknown } | undefined;
  let cleanupFailure: { error: unknown } | undefined;
  try {
    await database.query(
      'ALTER TABLE "AuthSession" RENAME COLUMN "tokenDigest" TO "actual_web_unavailable_digest"',
    );
    renamed = true;
    const response = await context.request.get(origin + "/api/auth/session", {
      timeout: 5_000,
      maxRedirects: 0,
    });
    try {
      assert.equal(response.status(), 503);
      assert.equal(response.headers()["set-cookie"], undefined);
    } finally {
      await response.dispose();
    }
    assert.equal(await token(context), cookie);
  } catch (error) {
    primary = { error };
  } finally {
    if (renamed) {
      try {
        await database.query(
          'ALTER TABLE "AuthSession" RENAME COLUMN "actual_web_unavailable_digest" TO "tokenDigest"',
        );
      } catch (error) {
        cleanupFailure = { error };
      }
    }
  }
  if (primary !== undefined) throw primary.error;
  if (cleanupFailure !== undefined) throw cleanupFailure.error;
  assert.deepEqual(await session(database, cookie), original);
  missingEmail(await readActualSession(context), original.expires_at);
}
