import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { Browser, BrowserContext, Page } from "playwright-core";
import type { Pool } from "pg";
import { issuer, origin, required, sessionCookie } from "./config.ts";
import { digest } from "./transaction.ts";

type Alteration = "none" | "nonce" | "state" | "pkce-downgrade";

export interface SessionRow {
  readonly id: string;
  readonly user_id: string;
  readonly token_digest: string;
  readonly expires_at: Date;
  readonly revoked_at: Date | null;
  readonly issued_revision: string;
  readonly issued_epoch: string;
  readonly issued_generation: string;
  readonly authority_session_id: string;
  readonly authenticated_at: Date;
  readonly admission_expires_at: Date;
  readonly created_at: Date;
  readonly binding_id: string;
  readonly issued_binding_revision: string;
  readonly authority_id: string;
  readonly authority_incarnation: string;
  readonly account_id: string;
  readonly session_deadline: Date;
}

async function csrf(context: BrowserContext): Promise<string> {
  const response = await context.request.get(`${origin}/api/auth/csrf`);
  assert.equal(response.status(), 200);
  const value: unknown = await response.json();
  assert.ok(
    value !== null && typeof value === "object" && "csrfToken" in value,
  );
  assert.equal(typeof value.csrfToken, "string");
  assert.ok(typeof value.csrfToken === "string" && value.csrfToken.length > 0);
  return value.csrfToken;
}

export async function signIn(
  context: BrowserContext,
  alteration: Alteration,
): Promise<Page> {
  const response = await context.request.post(
    `${origin}/api/auth/signin/keycloak`,
    {
      form: {
        csrfToken: await csrf(context),
        callbackUrl: origin,
        json: "true",
      },
      maxRedirects: 0,
    },
  );
  assert.equal(response.status(), 200);
  const value: unknown = await response.json();
  assert.ok(value !== null && typeof value === "object" && "url" in value);
  assert.ok(typeof value.url === "string");
  const authorize = new URL(value.url);
  assert.equal(authorize.origin, new URL(issuer).origin);
  assert.equal(
    authorize.pathname,
    new URL(issuer).pathname + "/protocol/openid-connect/auth",
  );
  assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
  assert.ok(authorize.searchParams.get("code_challenge"));
  assert.ok(authorize.searchParams.get("state"));
  assert.ok(authorize.searchParams.get("nonce"));
  assert.equal(
    authorize.searchParams.get("redirect_uri"),
    `${origin}/api/auth/callback/keycloak`,
  );
  if (alteration === "nonce" || alteration === "state") {
    authorize.searchParams.set(alteration, "r0-tampered-" + alteration);
  } else if (alteration === "pkce-downgrade") {
    authorize.searchParams.set("code_challenge_method", "plain");
  }
  const page = await context.newPage();
  await page.goto(authorize.href, { timeout: 30_000 });
  if (new URL(page.url()).origin !== origin) {
    await page.locator("input[name=username]").fill("fixture-r0");
    await page
      .locator("input[name=password]")
      .fill(required("RR_R0_USER_PASSWORD"));
    await Promise.all([
      page.waitForURL((url) => url.origin === origin, { timeout: 30_000 }),
      page.locator("#kc-login").click(),
    ]);
  }
  assert.equal(new URL(page.url()).origin, origin);
  return page;
}

async function counts(database: Pool): Promise<void> {
  const result = await database.query<{
    users: number;
    bindings: number;
    sessions: number;
    workspaces: number;
    memberships: number;
  }>(
    `SELECT (SELECT count(*)::int FROM "User") AS users,
            (SELECT count(*)::int FROM "CentralAccountBinding") AS bindings,
            (SELECT count(*)::int FROM "AuthSession") AS sessions,
            (SELECT count(*)::int FROM "Workspace") AS workspaces,
            (SELECT count(*)::int FROM "WorkspaceMember") AS memberships`,
  );
  assert.deepEqual(result.rows, [
    { users: 0, bindings: 0, sessions: 0, workspaces: 0, memberships: 0 },
  ]);
}

export async function session(
  database: Pool,
  token: string,
): Promise<SessionRow> {
  const result = await database.query<SessionRow>(
    `SELECT s."id", s."userId" AS user_id, s."tokenDigest" AS token_digest,
            s."expiresAt" AS expires_at, s."revokedAt" AS revoked_at,
            s."issuedAccountRevision"::text AS issued_revision,
            s."issuedSecurityEpoch"::text AS issued_epoch,
            s."issuedAttachmentGeneration"::text AS issued_generation,
            s."authoritySessionId" AS authority_session_id,
            s."authenticatedAt" AS authenticated_at,
            s."admissionExpiresAt" AS admission_expires_at,
            s."createdAt" AS created_at, s."bindingId" AS binding_id,
            s."issuedBindingRevision"::text AS issued_binding_revision,
            s."sessionDeadline" AS session_deadline,
            b."authorityId" AS authority_id,
            b."authorityIncarnation" AS authority_incarnation,
            b."accountId" AS account_id
       FROM "AuthSession" s JOIN "CentralAccountBinding" b ON b."id"=s."bindingId"
      WHERE s."tokenDigest"=$1`,
    [digest(token)],
  );
  assert.equal(result.rows.length, 1);
  const row = result.rows[0];
  assert.ok(row !== undefined);
  return row;
}

export async function publicSession(
  context: BrowserContext,
  token?: string,
): Promise<unknown> {
  const response = await context.request.get(`${origin}/api/auth/session`, {
    ...(token === undefined
      ? {}
      : { headers: { cookie: `${sessionCookie}=${token}` } }),
  });
  assert.equal(response.status(), 200);
  const value: unknown = await response.json();
  return value;
}

export async function token(context: BrowserContext): Promise<string> {
  const values = (await context.cookies(origin)).filter(
    (cookie) => cookie.name === sessionCookie,
  );
  assert.equal(values.length, 1);
  const cookie = values[0];
  assert.ok(
    cookie !== undefined && cookie.httpOnly && cookie.sameSite === "Lax",
  );
  assert.match(cookie.value, /^[A-Za-z0-9_-]{43}$/u);
  return cookie.value;
}

export function missingEmail(value: unknown, expires: Date): void {
  assert.ok(
    value !== null &&
      typeof value === "object" &&
      "user" in value &&
      "expires" in value,
  );
  assert.equal(value.expires, expires.toISOString());
  assert.ok(
    value.user !== null &&
      typeof value.user === "object" &&
      "email" in value.user,
  );
  assert.equal(value.user.email, null);
  assert.deepEqual(Object.keys(value).sort(), ["expires", "user"]);
  assert.deepEqual(Object.keys(value.user).sort(), ["email", "image", "name"]);
}

export async function exerciseBrowser(
  browser: Browser,
  database: Pool,
): Promise<readonly string[]> {
  const completed: string[] = [];
  const complete = (name: string): void => {
    completed.push(name);
    process.stdout.write(
      JSON.stringify({ identityR0Case: name, result: "passed" }) + "\n",
    );
  };
  for (const alteration of ["nonce", "state", "pkce-downgrade"] as const) {
    const context = await browser.newContext();
    try {
      const page = await signIn(context, alteration);
      assert.equal(
        await page.locator("body").innerText(),
        "R0 callback was not adopted",
      );
      assert.deepEqual(await publicSession(context), {});
      await counts(database);
      complete(`${alteration}-rejected`);
    } finally {
      await context.close();
    }
  }
  await database.query(`
    CREATE FUNCTION r0_reject_session() RETURNS trigger LANGUAGE plpgsql AS
    $$ BEGIN RAISE EXCEPTION 'R0 injected session storage failure'; END $$;
    CREATE TRIGGER r0_reject_session BEFORE INSERT ON "AuthSession"
      FOR EACH ROW EXECUTE FUNCTION r0_reject_session()`);
  const rejected = await browser.newContext();
  try {
    const page = await signIn(rejected, "none");
    assert.equal(
      await page.locator("body").innerText(),
      "R0 callback was not adopted",
    );
    assert.deepEqual(await publicSession(rejected), {});
    await counts(database);
    complete("atomic-callback-rollback");
  } finally {
    await rejected.close();
    await database.query(
      'DROP TRIGGER r0_reject_session ON "AuthSession"; DROP FUNCTION r0_reject_session()',
    );
  }
  const context = await browser.newContext();
  try {
    const page = await signIn(context, "none");
    assert.equal(new URL(page.url()).pathname, "/");
    const originalToken = await token(context);
    const original = await session(database, originalToken);
    const owner = await database.query<{ id: string; email: null }>(
      'SELECT "id", "primaryEmail" AS email FROM "User"',
    );
    assert.deepEqual(owner.rows, [{ id: original.user_id, email: null }]);
    const personal = await database.query<{ user_id: string; role: string }>(
      `SELECT w."personalOwnerUserId" AS user_id, m."role"
         FROM "Workspace" w JOIN "WorkspaceMember" m ON m."workspaceId"=w."id"
        WHERE m."userId"=w."personalOwnerUserId"`,
    );
    assert.deepEqual(personal.rows, [
      { user_id: original.user_id, role: "owner" },
    ]);
    missingEmail(await publicSession(context), original.expires_at);
    complete("missing-email-resolved");

    // A second real SSO callback with an existing local cookie must not quietly
    // relabel that old session as a new authentication or extend its deadline.
    const repeated = await signIn(context, "none");
    assert.equal(
      await repeated.locator("body").innerText(),
      "R0 callback was not adopted",
    );
    assert.deepEqual(await session(database, originalToken), original);
    complete("existing-cookie-not-reauthenticated");

    for (let read = 0; read < 3; read += 1) {
      missingEmail(await publicSession(context), original.expires_at);
    }
    const attempts = await database.query<{ count: number }>(
      `SELECT count(*)::int FROM r0_adapter_events
        WHERE session_id=$1 AND requested_expires_at > $2`,
      [original.id, original.expires_at],
    );
    assert.ok(
      (attempts.rows[0]?.count ?? 0) >= 3,
      "Real NextAuth must attempt rolling updates",
    );
    assert.deepEqual(await session(database, originalToken), original);
    const wait = Math.max(0, original.expires_at.getTime() - Date.now() + 100);
    assert.ok(
      wait <= 21_000,
      "Wait only until the observed fixed database deadline",
    );
    await delay(wait);
    assert.deepEqual(await publicSession(context, originalToken), {});
    assert.deepEqual(await session(database, originalToken), original);
    complete("absolute-session-expiry");

    const next = await signIn(context, "none");
    assert.equal(new URL(next.url()).pathname, "/");
    const nextToken = await token(context);
    const beforeLogout = await session(database, nextToken);
    assert.notEqual(nextToken, originalToken);
    assert.equal(beforeLogout.user_id, original.user_id);
    missingEmail(await publicSession(context), beforeLogout.expires_at);
    await database.query(`
      CREATE FUNCTION r0_reject_logout() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'R0 injected logout storage failure'; END $$;
      CREATE TRIGGER r0_reject_logout BEFORE UPDATE OF "revokedAt" ON "AuthSession"
        FOR EACH ROW EXECUTE FUNCTION r0_reject_logout()`);
    try {
      const failedLogout = await context.request.post(
        `${origin}/api/auth/signout`,
        {
          form: {
            csrfToken: await csrf(context),
            callbackUrl: origin,
            json: "true",
          },
          maxRedirects: 0,
        },
      );
      assert.equal(failedLogout.status(), 503);
      assert.equal(failedLogout.headers()["set-cookie"], undefined);
      assert.deepEqual(await session(database, nextToken), beforeLogout);
      missingEmail(await publicSession(context), beforeLogout.expires_at);
      complete("failed-logout-not-acknowledged");
    } finally {
      await database.query(
        'DROP TRIGGER r0_reject_logout ON "AuthSession"; DROP FUNCTION r0_reject_logout()',
      );
    }
    const logout = await context.request.post(`${origin}/api/auth/signout`, {
      form: {
        csrfToken: await csrf(context),
        callbackUrl: origin,
        json: "true",
      },
      maxRedirects: 0,
    });
    assert.equal(logout.status(), 200);
    const afterLogout = await session(database, nextToken);
    assert.ok(afterLogout.revoked_at !== null);
    assert.deepEqual({ ...afterLogout, revoked_at: null }, beforeLogout);
    assert.ok(
      beforeLogout.expires_at.getTime() > Date.now(),
      "Expiry must not supply logout denial",
    );
    assert.deepEqual(await publicSession(context, nextToken), {});
    assert.deepEqual(
      await database
        .query<{ count: number }>('SELECT count(*)::int FROM "User"')
        .then((r) => r.rows),
      [{ count: 1 }],
    );
    complete("live-local-logout");
  } finally {
    await context.close();
  }
  return completed;
}
