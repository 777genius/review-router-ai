import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import type { Browser, BrowserContext, Page } from "playwright-core";
import type { Pool } from "pg";
import { missingEmail, session, token, type SessionRow } from "./browser.ts";
import { localSessionMilliseconds, origin } from "./config.ts";
import { originalReceipt } from "./live-proof-restart.ts";
import {
  openActualWebContext,
  type ActualWebContext,
} from "./actual-web-context.ts";
import {
  ownerAssets,
  ownerCounts,
  personalWorkspace,
  sessionStillLive,
  denyAfterMembershipWait,
} from "./actual-web-database.ts";
import {
  alteredLogin,
  assertNoSessionCookie,
  immutableBodyControls,
  loginThroughUi,
  readActualSession,
  rejectCsrf,
  rejectQueryControls,
} from "./actual-web-protocol.ts";
import {
  exerciseConsentAndLogout,
  exerciseDeleteFailure,
} from "./actual-web-consent.ts";
import {
  exerciseCommitFailure,
  exerciseSessionReadFailure,
} from "./actual-web-faults.ts";

export const actualWebCases = [
  "authorization-query-owned",
  "public-csrf-required",
  "authorization-form-cannot-override",
  "nonce-rejected",
  "state-rejected",
  "pkce-downgrade-rejected",
  "ordinary-unbound-refused",
  "callback-commit-failure-rolls-back",
  "explicit-new-local-owner",
  "actual-route-rsc-and-dashboard",
  "existing-bound-owner-retained",
  "callback-state-one-use",
  "local-denial-after-membership-wait",
  "adapter-session-read-failure-withholds-cookie",
  "adapter-delete-failure-withholds-cookie",
  "central-consent-and-real-logout",
  "original-session-expiry",
  "process-restart-loses-live-proof",
  "fresh-admission-after-restart",
] as const;

export interface ActualWebExerciseInput {
  readonly browser: Browser;
  readonly database: Pool;
  readonly authorityDatabase: Pool;
  readonly screens: string;
  readonly signal: AbortSignal;
  readonly restart: () => Promise<void>;
  readonly complete: (name: (typeof actualWebCases)[number]) => void;
}

export async function exerciseActualWeb(input: ActualWebExerciseInput) {
  const observations: ReturnType<ActualWebContext["observations"]>[] = [];
  async function inContext<T>(
    work: (context: BrowserContext) => Promise<T>,
  ): Promise<T> {
    input.signal.throwIfAborted();
    const owner = await openActualWebContext(input.browser);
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
  const initial = await ownerCounts(input.database);
  for (const [name, exercise] of [
    ["authorization-query-owned", rejectQueryControls],
    ["public-csrf-required", rejectCsrf],
    ["authorization-form-cannot-override", immutableBodyControls],
  ] as const) {
    await inContext(exercise);
    assert.deepEqual(await ownerCounts(input.database), initial);
    input.complete(name);
  }
  for (const alteration of ["nonce", "state", "pkce-downgrade"] as const) {
    await inContext((context) => alteredLogin(context, alteration));
    assert.deepEqual(await ownerCounts(input.database), initial);
    input.complete(
      alteration === "nonce"
        ? "nonce-rejected"
        : alteration === "state"
          ? "state-rejected"
          : "pkce-downgrade-rejected",
    );
  }
  await inContext(async (context) => {
    const { page } = await loginThroughUi(context, "existing-bound");
    await assertNoSessionCookie(context);
    assert.deepEqual(await readActualSession(context), {});
    await page.goto(origin + "/connections");
    await page
      .getByText("Sign in to manage your source connections.", { exact: true })
      .waitFor();
  });
  assert.deepEqual(await ownerCounts(input.database), initial);
  input.complete("ordinary-unbound-refused");
  await inContext((context) => exerciseCommitFailure(context, input.database));
  assert.deepEqual(await ownerCounts(input.database), initial);
  input.complete("callback-commit-failure-rolls-back");

  const createdOwner = await inContext(async (context) => {
    const { page, callbackStatus } = await loginThroughUi(
      context,
      "explicit-new",
    );
    assert.equal(callbackStatus, 302);
    const cookie = await token(context);
    const created = await session(input.database, cookie);
    missingEmail(await readActualSession(context), created.expires_at);
    await personalWorkspace(input.database, created.user_id);
    assert.deepEqual(await ownerCounts(input.database), {
      ...initial,
      users: initial.users + 1,
      bindings: initial.bindings + 1,
      sessions: initial.sessions + 1,
      workspaces: initial.workspaces + 1,
      members: initial.members + 1,
    });
    const assets = await ownerAssets(input.database, created.user_id);
    input.complete("explicit-new-local-owner");
    await assertRealConsumers(page, input.database, created, input.screens);
    assert.deepEqual(await session(input.database, cookie), created);
    input.complete("actual-route-rsc-and-dashboard");
    return { created, assets };
  });
  const localOwner = createdOwner.created;
  const originalAssets = createdOwner.assets;

  await inContext(async (context) => {
    const { callback } = await loginThroughUi(context, "existing-bound");
    const cookie = await token(context);
    const current = await session(input.database, cookie);
    assert.equal(current.user_id, localOwner.user_id);
    assert.equal(current.binding_id, localOwner.binding_id);
    assert.equal(
      await ownerAssets(input.database, current.user_id),
      originalAssets,
    );
    input.complete("existing-bound-owner-retained");
    const before = await ownerCounts(input.database);
    const replay = await context.request.get(callback, {
      maxRedirects: 0,
      timeout: 5_000,
    });
    try {
      assert.equal(replay.status(), 401);
      assert.equal(replay.headers()["set-cookie"], undefined);
    } finally {
      await replay.dispose();
    }
    assert.deepEqual(await ownerCounts(input.database), before);
    assert.equal(await token(context), cookie);
    missingEmail(await readActualSession(context), current.expires_at);
    input.complete("callback-state-one-use");
    await denyAfterMembershipWait(context, input.database, current);
    assert.equal(
      await ownerAssets(input.database, current.user_id),
      originalAssets,
    );
    input.complete("local-denial-after-membership-wait");
  });
  await inContext(async (context) => {
    await loginThroughUi(context, "existing-bound");
    const current = await session(input.database, await token(context));
    await exerciseSessionReadFailure(context, input.database, current);
    input.complete("adapter-session-read-failure-withholds-cookie");
  });
  await inContext(async (context) => {
    await loginThroughUi(context, "existing-bound");
    const current = await session(input.database, await token(context));
    await exerciseDeleteFailure(context, input.database, current);
    input.complete("adapter-delete-failure-withholds-cookie");
  });
  await inContext(async (context) => {
    const { page } = await loginThroughUi(context, "existing-bound");
    const current = await session(input.database, await token(context));
    await exerciseConsentAndLogout(context, page, input.database, current);
    input.complete("central-consent-and-real-logout");
  });
  await inContext(async (context) => {
    await loginThroughUi(context, "existing-bound");
    const cookie = await token(context);
    const current = await session(input.database, cookie);
    let reads = 0;
    while (current.expires_at.getTime() - Date.now() > 1_500) {
      input.signal.throwIfAborted();
      missingEmail(await readActualSession(context), current.expires_at);
      assert.deepEqual(await session(input.database, cookie), current);
      reads += 1;
      await delay(250, undefined, { signal: input.signal });
    }
    assert.ok(reads >= 2);
    const deadline = performance.now() + 3_000;
    let expired = false;
    while (!expired && performance.now() < deadline) {
      const value = await input.database.query<{ expired: boolean }>(
        'SELECT "expiresAt"<=clock_timestamp() AS expired FROM "AuthSession" WHERE id=$1',
        [current.id],
      );
      expired = value.rows[0]?.expired === true;
      if (!expired) await delay(25, undefined, { signal: input.signal });
    }
    assert.ok(expired);
    assert.deepEqual(await readActualSession(context), {});
    assert.deepEqual(await session(input.database, cookie), current);
    input.complete("original-session-expiry");
  });
  await inContext(async (context) => {
    const before = performance.now();
    const { page } = await loginThroughUi(context, "existing-bound");
    const cookie = await token(context);
    const original = await session(input.database, cookie);
    const receipt = await originalReceipt(input.authorityDatabase, original);
    await sessionStillLive(input.database, original);
    await input.restart();
    assert.equal(await token(context), cookie);
    await page.goto(origin + "/connections");
    await page
      .getByText("Sign in to manage your source connections.", { exact: true })
      .waitFor();
    await page.screenshot({
      path: join(input.screens, "restart-denied.png"),
      fullPage: true,
    });
    assert.deepEqual(await readActualSession(context), {});
    assert.deepEqual(await session(input.database, cookie), original);
    await sessionStillLive(input.database, original);
    assert.deepEqual(
      await originalReceipt(input.authorityDatabase, original, receipt.key),
      receipt,
    );
    assert.ok(performance.now() < before + localSessionMilliseconds);
    input.complete("process-restart-loses-live-proof");
    await inContext(async (recovered) => {
      const { page: recoveredPage } = await loginThroughUi(
        recovered,
        "existing-bound",
      );
      const replacement = await session(input.database, await token(recovered));
      assert.notEqual(replacement.id, original.id);
      assert.equal(replacement.user_id, original.user_id);
      assert.equal(replacement.binding_id, original.binding_id);
      const nextReceipt = await originalReceipt(
        input.authorityDatabase,
        replacement,
      );
      assert.notEqual(nextReceipt.key, receipt.key);
      missingEmail(await readActualSession(recovered), replacement.expires_at);
      await recoveredPage
        .getByRole("button", {
          name: "Open profile menu for Your account",
          exact: true,
        })
        .waitFor();
      assert.equal(
        await ownerAssets(input.database, original.user_id),
        originalAssets,
      );
      input.complete("fresh-admission-after-restart");
    });
  });
  return observations;
}

async function assertRealConsumers(
  page: Page,
  database: Pool,
  row: SessionRow,
  screens: string,
): Promise<void> {
  await page
    .getByRole("heading", { name: "Source connections", exact: true })
    .waitFor();
  await page
    .getByRole("button", {
      name: "Open profile menu for Your account",
      exact: true,
    })
    .waitFor();
  assert.equal(
    await page
      .locator(
        'form[action="/api/connections/github/begin"] input[name=revision]',
      )
      .inputValue(),
    "absent",
  );
  assert.equal(
    await page
      .locator('form[action="/api/connections/github/begin"] button')
      .isEnabled(),
    true,
  );
  await page.screenshot({
    path: join(screens, "central-connections.png"),
    fullPage: true,
  });
  await page.goto(origin + "/dashboard");
  assert.equal(new URL(page.url()).pathname, "/dashboard");
  await page
    .getByRole("button", {
      name: "Open profile menu for Your account",
      exact: true,
    })
    .waitFor();
  await page.locator("main").waitFor();
  await page.screenshot({
    path: join(screens, "central-dashboard.png"),
    fullPage: true,
  });
  await page.goto(origin + "/");
  await page
    .getByRole("button", {
      name: "Open profile menu for Your account",
      exact: true,
    })
    .waitFor();
  await sessionStillLive(database, row);
  await page.screenshot({
    path: join(screens, "central-home.png"),
    fullPage: true,
  });
}
