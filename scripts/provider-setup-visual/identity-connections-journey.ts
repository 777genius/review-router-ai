import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { BrowserContext, Locator, Page, Route } from "playwright-core";
import {
  uiLongLogin,
  uiSessionCookie,
  type UiFixture,
} from "./identity-connections-fixture.js";

export const requiredUiChecks = [
  "missing-state-and-safe-notice",
  "real-begin-controlled-decline-real-callback",
  "seeded-connected-state",
  "real-disconnect-stale-tab-recovery",
  "synthetic-signout-failure-real-retry",
] as const;

export type UiCapture = (
  page: Page,
  state: "missing" | "connected" | "signout-error",
) => Promise<void>;

type StaleDisconnectCode =
  | "forward-pending"
  | "response-pending"
  | "no-response"
  | "not-303"
  | "303-connected"
  | "303-declined"
  | "303-disconnected"
  | "303-sign-in"
  | "303-conflict"
  | "303-expired"
  | "303-unavailable"
  | "303-other";

type StaleDisconnectEvidence = {
  readonly code: StaleDisconnectCode;
  readonly status: number | null;
};

const staleDisconnectFailures = new WeakMap<Error, StaleDisconnectEvidence>();

export function readStaleDisconnectFailure(error: unknown) {
  return error instanceof Error
    ? staleDisconnectFailures.get(error)
    : undefined;
}

/** Consent decline, the first signout failure and the landing poster are explicit TEST responses. */
export async function runConnectionJourney(input: {
  readonly context: BrowserContext;
  readonly page: Page;
  readonly fixture: UiFixture;
  readonly origin: string;
  readonly width: number;
  readonly capture: UiCapture;
}): Promise<readonly string[]> {
  const { page, fixture } = input;
  const facts = await fixture.assets();
  const checks: string[] = [];
  await page.goto(input.origin + "/account/repositories?result=__proto__");
  await page
    .getByRole("heading", { name: "Repositories", exact: true })
    .waitFor();
  assert.equal(await page.getByRole("status").count(), 0);
  await page.goto(input.origin + "/account/repositories");
  const github = page.getByRole("region", { name: "GitHub", exact: true });
  await github.getByText("Needs attention", { exact: true }).waitFor();
  await github
    .getByText("The GitHub App is installed.", { exact: false })
    .waitFor();
  const connect = page.getByRole("button", {
    name: "Connect GitHub",
    exact: true,
  });
  assert.equal(await connect.isEnabled(), true);
  await tabTo(page, connect);
  await assertVisibleFocus(connect);
  await input.capture(page, "missing");
  checks.push(requiredUiChecks[0]);
  await declineConnection(input);
  assert.equal(await fixture.assets(), facts);
  checks.push(requiredUiChecks[1]);

  await fixture.seedGrant();
  const grant = await fixture.grant();
  await page.goto(input.origin + "/account/repositories");
  await page
    .getByText("Your own GitHub consent is active as " + uiLongLogin + ".", {
      exact: false,
    })
    .waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Reconnect GitHub", exact: true })
      .isEnabled(),
    true,
  );
  assert.equal(await fixture.assets(), facts);
  await input.capture(page, "connected");
  checks.push(requiredUiChecks[2]);

  const stale = await input.context.newPage();
  const held = await holdStaleDisconnect(stale, input.origin, grant.revision);
  let operationFailure: { readonly error: unknown } | undefined;
  let cleanupFailure: { readonly error: unknown } | undefined;
  try {
    await stale.goto(input.origin + "/account/repositories");
    await stale
      .getByRole("button", { name: "Disconnect GitHub", exact: true })
      .waitFor();
    assert.equal(
      await stale
        .locator(
          'form[action="/api/connections/github/disconnect"] input[name="revision"]',
        )
        .inputValue(),
      String(grant.revision),
    );
    await tabTo(
      stale,
      stale.getByRole("button", { name: "Disconnect GitHub", exact: true }),
    );
    await stale.keyboard.press("Enter");
    await held.submitted();
    await tabTo(
      page,
      page.getByRole("button", { name: "Disconnect GitHub", exact: true }),
    );
    await page.keyboard.press("Enter");
    await page.waitForURL(
      input.origin + "/account/repositories?result=disconnected",
    );
    const revoked = await fixture.grant();
    assert.equal(revoked.revision, grant.revision + 1);
    assert.ok(revoked.revokedAt !== null);
    assert.equal(revoked.githubUserId, grant.githubUserId);
    assert.equal(await fixture.assets(), facts);
    assert.ok(
      (await input.context.cookies()).some(
        (cookie) => cookie.name === uiSessionCookie,
      ),
    );
    await held.release();
    await stale.waitForURL(
      input.origin + "/account/repositories?result=expired",
    );
    await stale
      .getByRole("status")
      .filter({ hasText: "expired or was replaced" })
      .waitFor();
    assert.deepEqual(await fixture.grant(), revoked);
    await stale.goto(input.origin + "/account/repositories");
    await stale
      .getByText("Reconnect GitHub to renew your consent.", { exact: false })
      .waitFor();
    assert.equal(
      await stale
        .locator(
          'form[action="/api/connections/github/begin"] input[name="revision"]',
        )
        .inputValue(),
      String(revoked.revision),
    );
    checks.push(requiredUiChecks[3]);
    await signoutRecovery({ ...input, page: stale });
    assert.deepEqual(await fixture.grant(), revoked);
    assert.equal(await fixture.assets(), facts);
    checks.push(requiredUiChecks[4]);
  } catch (error) {
    if (!checks.includes(requiredUiChecks[3])) held.recordFailure(error);
    operationFailure = { error };
  } finally {
    const release = await Promise.allSettled([held.close()]);
    const close = await Promise.allSettled([stale.close()]);
    const failed = [...release, ...close].find(
      (result) => result.status === "rejected",
    );
    if (failed) cleanupFailure = { error: failed.reason };
  }
  if (operationFailure) throw operationFailure.error;
  if (cleanupFailure) throw cleanupFailure.error;
  assert.deepEqual(checks, [...requiredUiChecks]);
  return checks;
}

/** Forward the real old-form request only after the other tab commits. */
async function holdStaleDisconnect(
  page: Page,
  origin: string,
  revision: number,
) {
  const pattern = origin + "/api/connections/github/disconnect";
  const observed = observationGate();
  const released = observationGate();
  const tasks: Promise<void>[] = [];
  let calls = 0;
  let forward = false;
  let original: ReturnType<Route["request"]> | undefined;
  let diagnostic: StaleDisconnectEvidence = {
    code: "forward-pending",
    status: null,
  };
  let failure: { readonly error: unknown } | undefined;
  const handler = (route: Route): Promise<void> => {
    const task = (async () => {
      const request = route.request();
      assert.equal(request.url(), pattern);
      assert.equal(request.method(), "POST");
      assert.equal(request.frame(), page.mainFrame());
      assert.equal(request.isNavigationRequest(), true);
      assert.equal(request.headers()["origin"], origin);
      assert.equal(++calls, 1);
      assert.deepEqual(
        new URLSearchParams(request.postData() ?? "").getAll("revision"),
        [String(revision)],
      );
      original = request;
      observed.resolve();
      await released.promise;
      if (forward) await route.continue();
      else await route.abort("failed");
    })().catch(async (error: unknown) => {
      failure ??= { error };
      observed.resolve();
      await Promise.allSettled([route.abort("failed")]);
    });
    tasks.push(task);
    return task;
  };
  await page.route(pattern, handler);
  return {
    async submitted(): Promise<void> {
      await bounded(observed.promise);
      if (failure) throw failure.error;
      assert.equal(calls, 1);
    },
    async release(): Promise<void> {
      forward = true;
      released.resolve();
      await bounded(
        (async () => {
          await Promise.all(tasks);
          if (failure) throw failure.error;
          assert.ok(original);
          diagnostic = { code: "response-pending", status: null };
          const response = await original.response();
          if (response === null)
            diagnostic = { code: "no-response", status: null };
          assert.ok(response);
          const status = response.status();
          assert.ok(Number.isInteger(status) && status >= 100 && status <= 599);
          diagnostic = {
            code: status === 303 ? "303-other" : "not-303",
            status,
          };
          assert.equal(status, 303);
          const location = response.headers()["location"];
          let code: StaleDisconnectCode = "303-other";
          for (const result of [
            "connected",
            "declined",
            "disconnected",
            "sign-in",
            "conflict",
            "expired",
            "unavailable",
          ] as const) {
            if (location === origin + "/account/repositories?result=" + result)
              code = `303-${result}`;
          }
          diagnostic = { code, status };
          assert.equal(
            location,
            origin + "/account/repositories?result=expired",
          );
        })(),
      );
    },
    recordFailure(error: unknown): void {
      if (forward && error instanceof Error)
        staleDisconnectFailures.set(error, { ...diagnostic });
    },
    async close(): Promise<void> {
      released.resolve();
      const unroute = await Promise.allSettled([
        page.unroute(pattern, handler),
      ]);
      const completed = await bounded(Promise.allSettled(tasks));
      if (failure) throw failure.error;
      const failed = [...unroute, ...completed].find(
        (result) => result.status === "rejected",
      );
      if (failed) throw failed.reason;
    },
  };
}

async function declineConnection(input: {
  readonly page: Page;
  readonly fixture: UiFixture;
  readonly origin: string;
}): Promise<void> {
  const pattern = input.origin + "/api/connections/github/begin";
  let state: string | undefined;
  let calls = 0;
  let handlerFailure: { readonly error: unknown } | undefined;
  const tasks: Promise<void>[] = [];
  const handler = (route: Route): Promise<void> => {
    const task = (async () => {
      assert.equal(route.request().url(), pattern);
      assert.equal(route.request().method(), "POST");
      assert.equal(route.request().isNavigationRequest(), true);
      assert.equal(route.request().frame(), input.page.mainFrame());
      assert.equal(++calls, 1);
      // Redirects are not re-intercepted by Chromium's Playwright routes.
      // Execute the real local POST, but never send its external 303 to the page.
      const response = await route.fetch({
        maxRedirects: 0,
        maxRetries: 0,
        timeout: 30_000,
      });
      let validationFailure: { readonly error: unknown } | undefined;
      let disposalFailure: { readonly error: unknown } | undefined;
      try {
        assert.equal(response.status(), 303);
        const location = response.headers()["location"];
        assert.ok(location);
        const url = new URL(location);
        assert.equal(
          url.origin + url.pathname,
          "https://github.com/login/oauth/authorize",
        );
        assert.equal(
          url.searchParams.get("client_id"),
          input.fixture.configuration.clientId,
        );
        assert.equal(
          url.searchParams.get("redirect_uri"),
          input.fixture.configuration.callbackUrl,
        );
        assert.equal(url.searchParams.get("code_challenge_method"), "S256");
        assert.match(
          url.searchParams.get("code_challenge") ?? "",
          /^[A-Za-z0-9_-]{43}$/u,
        );
        state = url.searchParams.get("state") ?? undefined;
        assert.match(state ?? "", /^[A-Za-z0-9_-]{43}$/u);
        const intent = await input.fixture.intent(state!);
        assert.equal(intent.status, "pending");
        assert.equal(intent.userId, input.fixture.userId);
        assert.equal(intent.sessionDigest, input.fixture.sessionDigest);
        assert.equal(
          intent.callbackUrl,
          input.fixture.configuration.callbackUrl,
        );
        assert.ok(intent.encryptedVerifier !== null);
        const callback = new URL(input.fixture.configuration.callbackUrl);
        callback.searchParams.set("state", state!);
        callback.searchParams.set("error", "access_denied");
        const headers = Object.fromEntries(
          Object.entries(response.headers()).filter(
            ([name]) =>
              ![
                "location",
                "content-length",
                "content-encoding",
                "transfer-encoding",
              ].includes(name),
          ),
        );
        await route.fulfill({
          response,
          status: 200,
          headers,
          contentType: "text/html",
          body:
            '<!doctype html><html lang="en"><title>Controlled consent cancellation</title>' +
            '<link rel="icon" href="data:,">' +
            '<main><h1>TEST-only consent cancellation</h1><a href="' +
            callback.href.replaceAll("&", "&amp;") +
            '">Cancel controlled consent</a></main></html>',
        });
      } catch (error) {
        validationFailure = { error };
      } finally {
        const [disposal] = await Promise.allSettled([response.dispose()]);
        if (disposal?.status === "rejected")
          disposalFailure = { error: disposal.reason };
      }
      if (validationFailure) throw validationFailure.error;
      if (disposalFailure) throw disposalFailure.error;
    })().catch(async (error: unknown) => {
      handlerFailure ??= { error };
      await Promise.allSettled([route.abort("failed")]);
      throw error;
    });
    tasks.push(task);
    return task;
  };
  await input.page.route(pattern, handler);
  let operationFailure: { readonly error: unknown } | undefined;
  let cleanupFailure: { readonly error: unknown } | undefined;
  try {
    await input.page.keyboard.press("Enter");
    const cancel = input.page.getByRole("link", {
      name: "Cancel controlled consent",
      exact: true,
    });
    await cancel.waitFor();
    await tabTo(input.page, cancel);
    await input.page.keyboard.press("Enter");
    await input.page.waitForURL(
      input.origin + "/account/repositories?result=declined",
    );
    await input.page
      .getByRole("status")
      .filter({ hasText: "consent was cancelled" })
      .waitFor();
    assert.equal(calls, 1);
    assert.ok(state);
    const cancelled = await input.fixture.intent(state);
    assert.equal(cancelled.status, "cancelled");
    assert.equal(cancelled.encryptedVerifier, null);
    assert.equal(
      (
        await input.fixture.store.read(
          input.fixture.userId,
          input.fixture.configuration.appSlug,
        )
      ).state,
      "missing",
    );
  } catch (error) {
    operationFailure = { error };
  } finally {
    const unroute = await Promise.allSettled([
      input.page.unroute(pattern, handler),
    ]);
    const results = await Promise.allSettled(tasks);
    const failed = [...unroute, ...results].find(
      (result) => result.status === "rejected",
    );
    if (failed) cleanupFailure = { error: failed.reason };
  }
  if (
    handlerFailure &&
    (!operationFailure ||
      (operationFailure.error instanceof Error &&
        operationFailure.error.name === "TimeoutError"))
  )
    throw handlerFailure.error;
  if (operationFailure) throw operationFailure.error;
  if (cleanupFailure) throw cleanupFailure.error;
}

async function signoutRecovery(input: {
  readonly context: BrowserContext;
  readonly page: Page;
  readonly fixture: UiFixture;
  readonly origin: string;
  readonly width: number;
  readonly capture: UiCapture;
}): Promise<void> {
  const { page, context, fixture } = input;
  const observed = observationGate();
  const release = observationGate();
  const tasks: Promise<void>[] = [];
  const original = (await context.cookies()).find(
    (cookie) => cookie.name === uiSessionCookie,
  );
  assert.ok(original);
  let posts = 0;
  const pattern = input.origin + "/api/auth/signout";
  const handler = (route: Route): Promise<void> => {
    const task = (async () => {
      if (route.request().method() !== "POST" || posts++ > 0)
        return route.fallback();
      assert.ok(
        new URLSearchParams(route.request().postData() ?? "").get("csrfToken"),
      );
      observed.resolve();
      await release.promise;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "UI_PRIVATE_ERROR_SENTINEL" }),
        headers: { "Cache-Control": "no-store" },
      });
    })();
    tasks.push(task);
    return task;
  };
  await context.route(pattern, handler);
  let operationFailure: { readonly error: unknown } | undefined;
  let cleanupFailure: { readonly error: unknown } | undefined;
  try {
    await openSignoutMenu(page, input.width, fixture.login);
    await page.keyboard.press("Escape");
    await menuTrigger(page, input.width, fixture.login).waitFor();
    await menuTrigger(page, input.width, fixture.login)
      .and(page.locator(":focus"))
      .waitFor();
    assert.equal(
      await menuTrigger(page, input.width, fixture.login).evaluate(
        (node) => node === document.activeElement,
      ),
      true,
    );
    await openSignoutMenu(page, input.width, fixture.login);
    await page.keyboard.press("Enter");
    await bounded(observed.promise);
    assert.equal(new URL(page.url()).pathname, "/account/repositories");
    assert.equal(
      (await context.cookies()).find(
        (cookie) => cookie.name === uiSessionCookie,
      )?.value,
      original.value,
    );
    await fixture.assertLogoutUncommitted();
    release.resolve();
    await page.getByText("Sign out unavailable", { exact: true }).waitFor();
    await page
      .getByText("Sign out could not be confirmed. Please try again.", {
        exact: true,
      })
      .waitFor();
    assert.equal(
      await page
        .getByText("UI_PRIVATE_ERROR_SENTINEL", { exact: false })
        .count(),
      0,
    );
    assert.equal(new URL(page.url()).pathname, "/account/repositories");
    assert.equal(
      (await context.cookies()).find(
        (cookie) => cookie.name === uiSessionCookie,
      )?.value,
      original.value,
    );
    await fixture.assertLogoutUncommitted();
    await closeSignoutMenu(page, input.width, fixture.login);
    assert.equal(
      await page.getByText("Sign out unavailable", { exact: true }).isVisible(),
      true,
    );
    assert.equal(
      await page
        .getByText("Sign out could not be confirmed. Please try again.", {
          exact: true,
        })
        .isVisible(),
      true,
    );
    await input.capture(page, "signout-error");
    await openSignoutMenu(page, input.width, fixture.login);
    const response = page.waitForResponse(
      (value) => value.url() === pattern && value.request().method() === "POST",
    );
    await page.keyboard.press("Enter");
    assert.equal((await response).status(), 200);
    await page.waitForURL(input.origin + "/");
    assert.equal(
      (await context.cookies()).some(
        (cookie) => cookie.name === uiSessionCookie,
      ),
      false,
    );
    await fixture.assertLogoutCommitted();
    const session = await context.request.get(
      input.origin + "/api/auth/session",
    );
    assert.equal(session.status(), 200);
    const body: unknown = await session.json();
    assert.deepEqual(body, {});
    assert.equal(posts, 2);
  } catch (error) {
    operationFailure = { error };
  } finally {
    release.resolve();
    const unroute = await Promise.allSettled([
      context.unroute(pattern, handler),
    ]);
    const results = await Promise.allSettled(tasks);
    const failed = [...unroute, ...results].find(
      (result) => result.status === "rejected",
    );
    if (failed) cleanupFailure = { error: failed.reason };
  }
  if (operationFailure) throw operationFailure.error;
  if (cleanupFailure) throw cleanupFailure.error;
}

function menuTrigger(page: Page, width: number, login: string): Locator {
  return page.getByRole("button", {
    name:
      width >= 1024 ? "Open profile menu for " + login : "Open navigation menu",
    exact: true,
  });
}

function signoutMenu(page: Page, width: number, login: string): Locator {
  return page.getByRole("menu", {
    // Radix names this menu through aria-labelledby on its trigger.
    name:
      width >= 1024 ? "Open profile menu for " + login : "Open navigation menu",
    exact: true,
  });
}

async function closeSignoutMenu(
  page: Page,
  width: number,
  login: string,
): Promise<void> {
  const trigger = menuTrigger(page, width, login);
  const menu = signoutMenu(page, width, login);
  if (await menu.isVisible()) {
    // A failed signout can leave the modal menu open and hide its trigger.
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    await trigger.waitFor();
    await trigger.and(page.locator(":focus")).waitFor();
    assert.equal(
      await trigger.evaluate((node) => node === document.activeElement),
      true,
    );
  }
}

async function openSignoutMenu(
  page: Page,
  width: number,
  login: string,
): Promise<void> {
  const trigger = menuTrigger(page, width, login);
  const menu = signoutMenu(page, width, login);
  await closeSignoutMenu(page, width, login);
  await tabTo(page, trigger);
  await page.keyboard.press("Enter");
  const signout = page.getByRole("menuitem", { name: "Sign out", exact: true });
  await signout.waitFor();
  const displayLogin = menu.getByText(login, { exact: true });
  assert.equal(await displayLogin.isVisible(), true);
  assert.equal(await displayLogin.textContent(), login);
  assert.equal(await menu.locator("owner").count(), 0);
  await page.keyboard.press("End");
  await signout.and(page.locator(":focus")).waitFor();
  assert.equal(
    await signout.evaluate((node) => node === document.activeElement),
    true,
  );
  await assertVisibleFocus(signout);
}

export async function tabTo(page: Page, target: Locator): Promise<void> {
  await target.waitFor();
  for (let count = 0; count < 60; count++) {
    if (await target.evaluate((node) => node === document.activeElement))
      return;
    await page.keyboard.press("Tab");
  }
  throw new Error("identity_connections_ui_keyboard_target_unreachable");
}

async function assertVisibleFocus(target: Locator): Promise<void> {
  assert.equal(
    await target.evaluate((node) => {
      const style = getComputedStyle(node);
      return (
        node.matches(":focus-visible") &&
        ((style.outlineStyle !== "none" &&
          Number.parseFloat(style.outlineWidth) > 0) ||
          style.boxShadow !== "none")
      );
    }),
    true,
  );
}

function observationGate(): { promise: Promise<void>; resolve(): void } {
  let resolve!: () => void;
  const promise = new Promise<void>((settled) => {
    resolve = settled;
  });
  return { promise, resolve };
}

async function bounded<T>(operation: Promise<T>): Promise<T> {
  const timer = new AbortController();
  const timeout = delay(30_000, undefined, { signal: timer.signal }).then(
    () => {
      throw new Error("identity_connections_ui_observation_timeout");
    },
  );
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    timer.abort();
    await timeout.catch(() => undefined);
  }
}
