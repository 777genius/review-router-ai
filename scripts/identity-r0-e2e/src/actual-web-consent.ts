import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { BrowserContext, Page } from "playwright-core";
import type { Pool } from "pg";
import { missingEmail, session, token, type SessionRow } from "./browser.ts";
import { origin } from "./config.ts";
import { assertConsentIntent, ownerAssets } from "./actual-web-database.ts";
import {
  assertNoSessionCookie,
  csrfToken,
  readActualSession,
} from "./actual-web-protocol.ts";

export const actualWebAppSlug = "reviewrouter-actual-web-test";
export const actualWebScmClient = "reviewrouter-actual-web-client";

async function beginConsent(
  context: BrowserContext,
  database: Pool,
  original: SessionRow,
): Promise<string> {
  const response = await context.request.post(
    origin + "/api/connections/github/begin",
    {
      form: { revision: "absent" },
      headers: { origin, "sec-fetch-site": "same-origin" },
      maxRedirects: 0,
      timeout: 5_000,
    },
  );
  try {
    assert.equal(response.status(), 303);
    const destination = response.headers().location;
    assert.ok(destination !== undefined);
    const authorize = new URL(destination);
    assert.equal(
      authorize.origin + authorize.pathname,
      "https://github.com/login/oauth/authorize",
    );
    assert.equal(authorize.searchParams.get("client_id"), actualWebScmClient);
    assert.equal(
      authorize.searchParams.get("redirect_uri"),
      origin + "/api/connections/github/callback",
    );
    assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
    assert.match(
      authorize.searchParams.get("code_challenge") ?? "",
      /^[A-Za-z0-9_-]{43}$/u,
    );
    const state = authorize.searchParams.get("state");
    assert.ok(state !== null);
    assert.match(state, /^[A-Za-z0-9_-]{43}$/u);
    await assertConsentIntent(database, original, state, "pending");
    return state;
  } finally {
    await response.dispose();
  }
}

export async function exerciseConsentAndLogout(
  context: BrowserContext,
  page: Page,
  database: Pool,
  original: SessionRow,
): Promise<void> {
  const cookie = await token(context);
  const assets = await ownerAssets(database, original.user_id);
  const declinedState = await beginConsent(context, database, original);
  const callback = new URL(origin + "/api/connections/github/callback");
  callback.searchParams.set("state", declinedState);
  callback.searchParams.set("error", "access_denied");
  await page.goto(callback.href);
  await page
    .getByRole("status")
    .filter({ hasText: "GitHub consent was cancelled." })
    .waitFor();
  await assertConsentIntent(database, original, declinedState, "cancelled");
  assert.equal(await token(context), cookie);
  assert.deepEqual(await session(database, cookie), original);
  assert.equal(await ownerAssets(database, original.user_id), assets);
  missingEmail(await readActualSession(context), original.expires_at);
  const pendingState = await beginConsent(context, database, original);
  const trigger = page.getByRole("button", {
    name: "Open profile menu for Your account",
    exact: true,
  });
  await trigger.click();
  const item = page.getByRole("menuitem", { name: "Sign out", exact: true });
  await item.waitFor();
  const [response] = await Promise.all([
    page.waitForResponse((value) => {
      const url = new URL(value.url());
      return (
        url.origin === origin &&
        url.pathname === "/api/auth/signout" &&
        value.request().method() === "POST"
      );
    }),
    item.click(),
  ]);
  assert.equal(response.status(), 200);
  await page.waitForURL(origin + "/");
  await assertNoSessionCookie(context);
  assert.deepEqual(await readActualSession(context), {});
  const row = await session(database, cookie);
  assert.ok(row.revoked_at !== null);
  assert.equal(row.expires_at.getTime(), original.expires_at.getTime());
  await assertConsentIntent(database, original, pendingState, "cancelled");
  const fence = await database.query<{ closed: boolean }>(
    'SELECT "closedAt"<=clock_timestamp() AS closed FROM "GitHubConsentSessionFence" WHERE "sessionDigest"=$1',
    [createHash("sha256").update(original.id).digest("hex")],
  );
  assert.deepEqual(fence.rows, [{ closed: true }]);
  assert.equal(await ownerAssets(database, original.user_id), assets);
}

/** Real SQL rejection must defeat NextAuth's swallowed deleteSession error. */
export async function exerciseDeleteFailure(
  context: BrowserContext,
  database: Pool,
  original: SessionRow,
): Promise<void> {
  const cookie = await token(context);
  const csrf = await csrfToken(context);
  let primary: { error: unknown } | undefined;
  let cleanupFailure: { error: unknown } | undefined;
  try {
    await database.query(
      "CREATE FUNCTION actual_web_refuse_revoke() RETURNS trigger LANGUAGE plpgsql AS $$ " +
        'BEGIN IF OLD."revokedAt" IS NULL AND NEW."revokedAt" IS NOT NULL THEN ' +
        "RAISE EXCEPTION 'actual_web_controlled_revoke_failure'; END IF; RETURN NEW; END $$; " +
        'CREATE TRIGGER actual_web_refuse_revoke BEFORE UPDATE OF "revokedAt" ' +
        'ON "AuthSession" FOR EACH ROW EXECUTE FUNCTION actual_web_refuse_revoke()',
    );
    const response = await context.request.post(origin + "/api/auth/signout", {
      form: { csrfToken: csrf, callbackUrl: origin, json: "true" },
      maxRedirects: 0,
      timeout: 5_000,
    });
    try {
      assert.equal(response.status(), 503);
      assert.equal(response.headers()["set-cookie"], undefined);
    } finally {
      await response.dispose();
    }
    assert.equal(await token(context), cookie);
    assert.deepEqual(await session(database, cookie), original);
    missingEmail(await readActualSession(context), original.expires_at);
  } catch (error) {
    primary = { error };
  } finally {
    try {
      await database.query(
        'DROP TRIGGER IF EXISTS actual_web_refuse_revoke ON "AuthSession"; ' +
          "DROP FUNCTION IF EXISTS actual_web_refuse_revoke()",
      );
    } catch (error) {
      cleanupFailure = { error };
    }
  }
  if (primary !== undefined) throw primary.error;
  if (cleanupFailure !== undefined) throw cleanupFailure.error;
}
