import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Browser, BrowserContext } from "playwright-core";
import type { Pool } from "pg";
import { session, token } from "./browser.ts";
import { origin } from "./config.ts";
import {
  openActualWebContext,
  type ActualWebContext,
} from "./actual-web-context.ts";
import { actualWebAppSlug } from "./actual-web-consent.ts";
import { ownerAssets, ownerCounts } from "./actual-web-database.ts";
import {
  assertNoSessionCookie,
  loginThroughUi,
  readActualSession,
} from "./actual-web-protocol.ts";

export const actualWebAdoptionCases = [
  "legacy-native-owner-proof",
  "legacy-owner-adopted-with-assets",
  "adopted-owner-returning-central-login",
] as const;

/** Existing product records only; the adoption under test must not rewrite them. */
async function seedNativeOwner(database: Pool) {
  const userId = randomUUID(),
    personalId = randomUUID(),
    teamId = randomUUID();
  const connection = await database.connect();
  try {
    await connection.query("BEGIN");
    await connection.query(
      'INSERT INTO "User" (id,"githubUserId","githubLogin","primaryEmail","updatedAt") VALUES ($1,51021,$2,$3,now())',
      [userId, "native-adoption-owner", "legacy-owner@example.invalid"],
    );
    await connection.query(
      'INSERT INTO "UserExternalIdentity" (id,"userId",provider,"externalUserId",login,"updatedAt") VALUES ($1,$2,\'github\',\'51021\',$3,now())',
      [randomUUID(), userId, "native-adoption-owner"],
    );
    await connection.query(
      'INSERT INTO "Workspace" (id,slug,name,"personalOwnerUserId","providerManagementAdminOnly","updatedAt") VALUES ($1,$1,$2,$3,true,now()),($4,$4,$5,NULL,true,now())',
      [
        personalId,
        "Existing personal workspace",
        userId,
        teamId,
        "Existing team",
      ],
    );
    await connection.query(
      'INSERT INTO "WorkspaceMember" (id,"workspaceId","userId",role,"updatedAt") VALUES ($1,$2,$3,\'owner\',now()),($4,$5,$3,\'member\',now())',
      [randomUUID(), personalId, userId, randomUUID(), teamId],
    );
    // Retain a revoked SCM grant: native sign-in proof must not grant SCM access.
    await connection.query(
      'INSERT INTO "GitHubUserAuthorization" (id,"userId","githubUserId","githubLogin","appSlug",revision,"encryptedAccessToken","revokedAt","updatedAt") VALUES ($1,$2,51021,$3,$4,7,\'TEST_revoked_unusable_ciphertext\',now(),now())',
      [randomUUID(), userId, "native-adoption-owner", actualWebAppSlug],
    );
    await connection.query(
      "INSERT INTO \"WorkspaceEntitlement\" (id,\"workspaceId\",plan,status,limits,flags) VALUES ($1,$2,'pro','paused',$3::jsonb,$4::jsonb)",
      [
        randomUUID(),
        personalId,
        '{"maxRepositories":12}',
        '{"repository_dashboard":false}',
      ],
    );
    await connection.query(
      'INSERT INTO "ProviderAccountConnection" (id,"ownerUserId","gatewayAccountRef","profileRef","displayName",state,"updatedAt") VALUES ($1,$2,$3,\'TEST_existing_profile\',\'Existing provider account\',\'disabled\',now())',
      [randomUUID(), userId, "TEST_existing_account_" + randomUUID()],
    );
    await connection.query(
      "INSERT INTO \"RepositoryConnection\" (id,\"workspaceId\",\"externalRepositoryId\",owner,name,\"fullName\",\"defaultBranch\",visibility,selected,\"updatedAt\") VALUES ($1,$2,'5102101','native-adoption-owner','existing-repository','native-adoption-owner/existing-repository','main','private',false,now())",
      [randomUUID(), teamId],
    );
    await connection.query("COMMIT");
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
  return { userId, workspaceIds: [personalId, teamId] };
}

/** Complete private row census; no identifiers, ciphertext or JSON enter receipts. */
async function assets(
  database: Pool,
  owner: Awaited<ReturnType<typeof seedNativeOwner>>,
): Promise<string> {
  const retained = await database.query<{ facts: string }>(
    "SELECT jsonb_build_object(" +
      "'workspaces',(SELECT jsonb_agg(to_jsonb(w) ORDER BY id) FROM \"Workspace\" w WHERE id=ANY($2::text[]))," +
      '\'entitlements\',(SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM "WorkspaceEntitlement" e WHERE "workspaceId"=ANY($2::text[])),' +
      '\'providerAccounts\',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM "ProviderAccountConnection" p WHERE "ownerUserId"=$1),' +
      '\'repositories\',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM "RepositoryConnection" r WHERE "workspaceId"=ANY($2::text[]))' +
      ")::text AS facts",
    [owner.userId, owner.workspaceIds],
  );
  assert.equal(retained.rows.length, 1);
  assert.equal(typeof retained.rows[0]?.facts, "string");
  return JSON.stringify([
    await ownerAssets(database, owner.userId),
    retained.rows[0]?.facts,
  ]);
}

export async function exerciseActualWebAdoption(input: {
  readonly browser: Browser;
  readonly database: Pool;
  readonly screens: string;
  readonly signal: AbortSignal;
  readonly native: {
    readonly origin: string;
    readonly calls: { readonly token: number; readonly user: number };
  };
  readonly complete: (name: (typeof actualWebAdoptionCases)[number]) => void;
}) {
  const observations: ReturnType<ActualWebContext["observations"]>[] = [];
  async function inContext<T>(
    work: (context: BrowserContext) => Promise<T>,
  ): Promise<T> {
    input.signal.throwIfAborted();
    const owner = await openActualWebContext(input.browser, false, {
      github: input.native.origin,
    });
    let result: { value: T } | undefined;
    let failure: { error: unknown } | undefined;
    try {
      result = { value: await work(owner.context) };
    } catch (error) {
      failure = { error };
    }
    const closed = await Promise.allSettled([owner.close()]);
    observations.push(owner.observations());
    if (failure !== undefined) throw failure.error;
    for (const entry of closed)
      if (entry.status === "rejected") throw entry.reason;
    assert.ok(result !== undefined);
    return result.value;
  }

  const owner = await seedNativeOwner(input.database);
  const before = await ownerCounts(input.database);
  const originalAssets = await assets(input.database, owner);
  assert.deepEqual(input.native.calls, { token: 0, user: 0 });
  const adopted = await inContext(async (context) => {
    const nativePage = await context.newPage();
    await nativePage.goto(origin + "/auth/signin?callbackUrl=%2Fconnections");
    await Promise.all([
      nativePage.waitForURL(
        (url) =>
          url.origin === origin &&
          url.pathname === "/auth/signin" &&
          url.searchParams.get("adoption") === "ready",
      ),
      nativePage
        .getByRole("button", {
          name: "Connect an existing GitHub account",
          exact: true,
        })
        .click(),
    ]);
    await nativePage
      .getByRole("button", {
        name: "Continue with Identity and connect",
        exact: true,
      })
      .waitFor();
    const readyUrl = nativePage.url();
    const staleUrl = new URL(readyUrl);
    assert.match(
      staleUrl.searchParams.get("adoptionIntent") ?? "",
      /^[0-9a-f]{64}$/u,
    );
    assert.notEqual(
      staleUrl.searchParams.get("adoptionIntent"),
      "0".repeat(64),
    );
    staleUrl.searchParams.set("adoptionIntent", "0".repeat(64));
    const stalePage = await context.newPage();
    await stalePage.goto(staleUrl.href);
    const [refused] = await Promise.all([
      stalePage.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          url.origin === origin &&
          url.pathname === "/api/auth/signin/identity" &&
          response.request().method() === "POST"
        );
      }),
      stalePage.waitForURL(
        (url) =>
          url.origin === origin &&
          url.pathname === "/auth/signin" &&
          url.searchParams.get("adoption") === "restart",
      ),
      stalePage
        .getByRole("button", {
          name: "Continue with Identity and connect",
          exact: true,
        })
        .click(),
    ]);
    assert.equal(refused.status(), 401);
    assert.equal(
      new URL(stalePage.url()).searchParams.get("callbackUrl"),
      origin + "/connections",
    );
    await stalePage
      .getByRole("alert")
      .filter({ hasText: "Start connecting again" })
      .waitFor();
    await stalePage
      .getByRole("button", {
        name: "Connect an existing GitHub account",
        exact: true,
      })
      .waitFor();
    await stalePage.close();
    await assertNoSessionCookie(context);
    assert.deepEqual(await readActualSession(context), {});
    assert.deepEqual(await ownerCounts(input.database), before);
    assert.equal(await assets(input.database, owner), originalAssets);
    assert.deepEqual(input.native.calls, { token: 1, user: 1 });
    await nativePage.screenshot({
      path: join(input.screens, "adoption-native-proof.png"),
      fullPage: true,
    });
    input.complete("legacy-native-owner-proof");

    const { page, callbackStatus } = await loginThroughUi(
      context,
      "adopt-existing",
      "fixture-adoption",
      readyUrl,
    );
    assert.equal(callbackStatus, 302);
    const adopted = await session(input.database, await token(context));
    assert.equal(adopted.user_id, owner.userId);
    assert.deepEqual(await ownerCounts(input.database), {
      ...before,
      bindings: before.bindings + 1,
      sessions: before.sessions + 1,
    });
    assert.equal(await assets(input.database, owner), originalAssets);
    const receipt = await input.database.query<{
      userId: string;
      bindingId: string;
      sessionId: string;
      consumed: boolean;
    }>(
      'SELECT "userId","bindingId","sessionId","consumedAt" IS NOT NULL AS consumed FROM "CentralAdoptionIntent" WHERE "userId"=$1',
      [owner.userId],
    );
    assert.deepEqual(receipt.rows, [
      {
        userId: owner.userId,
        bindingId: adopted.binding_id,
        sessionId: adopted.id,
        consumed: true,
      },
    ]);
    await page
      .getByRole("heading", { name: "Source connections", exact: true })
      .waitFor();
    await page
      .getByRole("button", { name: "Reconnect GitHub", exact: true })
      .waitFor();
    await page.screenshot({
      path: join(input.screens, "adoption-connected.png"),
      fullPage: true,
    });
    input.complete("legacy-owner-adopted-with-assets");
    return adopted;
  });

  await inContext(async (context) => {
    const { callbackStatus } = await loginThroughUi(
      context,
      "existing-bound",
      "fixture-adoption",
    );
    assert.equal(callbackStatus, 302);
    const current = await session(input.database, await token(context));
    assert.equal(current.user_id, owner.userId);
    assert.equal(current.binding_id, adopted.binding_id);
    assert.deepEqual(await ownerCounts(input.database), {
      ...before,
      bindings: before.bindings + 1,
      sessions: before.sessions + 2,
    });
    assert.equal(await assets(input.database, owner), originalAssets);
    assert.deepEqual(input.native.calls, { token: 1, user: 1 });
    input.complete("adopted-owner-returning-central-login");
  });
  return observations;
}
