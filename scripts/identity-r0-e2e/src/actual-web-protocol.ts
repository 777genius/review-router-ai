import assert from "node:assert/strict";
import type { APIResponse, BrowserContext } from "playwright-core";
import { clientId, issuer, origin, required, sessionCookie } from "./config.ts";

export async function readJson(
  response: APIResponse,
  status = 200,
): Promise<unknown> {
  try {
    assert.equal(response.status(), status);
    const body = await response.body();
    assert.ok(body.length <= 65_536);
    return JSON.parse(body.toString("utf8"));
  } finally {
    await response.dispose();
  }
}

export async function csrfToken(context: BrowserContext): Promise<string> {
  const value = await readJson(
    await context.request.get(origin + "/api/auth/csrf", {
      timeout: 5_000,
      maxRedirects: 0,
    }),
  );
  assert.ok(
    value !== null &&
      typeof value === "object" &&
      "csrfToken" in value &&
      typeof value.csrfToken === "string",
  );
  assert.match(value.csrfToken, /^[a-f0-9]{64}$/u);
  return value.csrfToken;
}

export async function readActualSession(
  context: BrowserContext,
): Promise<unknown> {
  return readJson(
    await context.request.get(origin + "/api/auth/session", {
      timeout: 5_000,
      maxRedirects: 0,
    }),
  );
}

export async function assertNoSessionCookie(
  context: BrowserContext,
): Promise<void> {
  assert.deepEqual(
    (await context.cookies(origin)).filter(
      (cookie) => cookie.name === sessionCookie,
    ),
    [],
  );
}

function authorization(value: unknown): URL {
  assert.ok(
    value !== null &&
      typeof value === "object" &&
      "url" in value &&
      typeof value.url === "string" &&
      value.url.length < 8_192,
  );
  const url = new URL(value.url);
  assert.equal(
    url.origin + url.pathname,
    issuer + "/protocol/openid-connect/auth",
  );
  assert.equal(url.searchParams.get("client_id"), clientId);
  assert.equal(
    url.searchParams.get("redirect_uri"),
    origin + "/api/auth/callback/identity",
  );
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.match(
    url.searchParams.get("code_challenge") ?? "",
    /^[A-Za-z0-9_-]{43}$/u,
  );
  assert.deepEqual((url.searchParams.get("scope") ?? "").split(" ").sort(), [
    "identity.resolve:self",
    "openid",
    "profile",
  ]);
  for (const key of ["state", "nonce"]) {
    const value = url.searchParams.get(key);
    assert.ok(value !== null && value.length >= 16 && value.length <= 512);
    assert.equal(url.searchParams.getAll(key).length, 1);
  }
  assert.equal(url.searchParams.has("admission"), false);
  assert.equal(url.searchParams.has("adoptionIntent"), false);
  assert.equal(url.searchParams.has("kc_idp_hint"), false);
  return url;
}

export async function beginActualLogin(
  context: BrowserContext,
  fields: Readonly<Record<string, string>> = {},
): Promise<URL> {
  const csrf = await csrfToken(context);
  return authorization(
    await readJson(
      await context.request.post(origin + "/api/auth/signin/identity", {
        form: {
          csrfToken: csrf,
          callbackUrl: origin + "/connections",
          json: "true",
          ...fields,
        },
        timeout: 5_000,
        maxRedirects: 0,
      }),
    ),
  );
}

async function providerLogin(context: BrowserContext, destination: URL) {
  const page = await context.newPage();
  await page.goto(destination.href);
  if (new URL(page.url()).origin !== origin) {
    await page.locator("input[name=username]").fill("fixture-r0");
    await page
      .locator("input[name=password]")
      .fill(required("RR_R0_USER_PASSWORD"));
    await Promise.all([
      page.waitForURL((url) => url.origin === origin),
      page.locator("#kc-login").click(),
    ]);
  }
  assert.equal(new URL(page.url()).origin, origin);
  return page;
}

/** Real product button, public NextAuth CSRF and real isolated OIDC provider. */
export async function loginThroughUi(
  context: BrowserContext,
  choice: "existing-bound" | "explicit-new" | "adopt-existing",
  username = "fixture-r0",
  adoptionReadyUrl?: string,
) {
  const page = await context.newPage();
  let callback: string | undefined;
  let callbackStatus: number | undefined;
  const observe = (request: import("playwright-core").Request): void => {
    const url = new URL(request.url());
    if (
      url.origin === origin &&
      url.pathname === "/api/auth/callback/identity" &&
      request.method() === "GET" &&
      request.isNavigationRequest() &&
      request.frame() === page.mainFrame()
    )
      callback = url.href;
  };
  const observeResponse = (
    response: import("playwright-core").Response,
  ): void => {
    const request = response.request();
    const url = new URL(request.url());
    if (
      url.origin === origin &&
      url.pathname === "/api/auth/callback/identity" &&
      request.isNavigationRequest() &&
      request.frame() === page.mainFrame()
    )
      callbackStatus = response.status();
  };
  page.on("request", observe);
  page.on("response", observeResponse);
  try {
    const signIn = new URL(adoptionReadyUrl ?? origin + "/auth/signin");
    assert.equal(signIn.origin, origin);
    assert.equal(signIn.pathname, "/auth/signin");
    if (choice === "adopt-existing") {
      assert.ok(adoptionReadyUrl !== undefined);
      assert.equal(signIn.searchParams.get("adoption"), "ready");
      assert.match(
        signIn.searchParams.get("adoptionIntent") ?? "",
        /^[0-9a-f]{64}$/u,
      );
    } else {
      assert.equal(adoptionReadyUrl, undefined);
      signIn.searchParams.set("callbackUrl", origin + "/connections");
      // The page offers a new account only after an unlinked Identity sign-in.
      if (choice === "explicit-new")
        signIn.searchParams.set("error", "AccountNotLinked");
    }
    await page.goto(signIn.href);
    const button = page.getByRole("main").getByRole("button", {
      name:
        choice === "adopt-existing"
          ? "Finish linking"
          : choice === "explicit-new"
            ? "Create a new account"
            : "Sign in",
      exact: true,
    });
    await Promise.all([
      page.waitForURL((url) => url.origin === new URL(issuer).origin),
      button.click(),
    ]);
    authorization({ url: page.url() });
    await page.locator("input[name=username]").fill(username);
    await page
      .locator("input[name=password]")
      .fill(required("RR_R0_USER_PASSWORD"));
    await Promise.all([
      page.waitForURL((url) => url.origin === origin),
      page.locator("#kc-login").click(),
    ]);
    assert.ok(callback !== undefined && callbackStatus !== undefined);
    return { page, callback, callbackStatus };
  } finally {
    page.off("request", observe);
    page.off("response", observeResponse);
  }
}

export async function alteredLogin(
  context: BrowserContext,
  alteration: "nonce" | "state" | "pkce-downgrade",
): Promise<void> {
  const url = await beginActualLogin(context);
  if (alteration === "pkce-downgrade")
    url.searchParams.set("code_challenge_method", "plain");
  else url.searchParams.set(alteration, "actual-web-altered-" + alteration);
  const page = await providerLogin(context, url);
  assert.equal(new URL(page.url()).origin, origin);
  await assertNoSessionCookie(context);
  assert.deepEqual(await readActualSession(context), {});
}

export async function rejectQueryControls(
  context: BrowserContext,
): Promise<void> {
  const csrf = await csrfToken(context);
  for (const query of [
    "client_id=untrusted",
    "scope=openid",
    "redirect_uri=https%3A%2F%2Funtrusted.invalid%2F",
    "code_challenge=untrusted",
    "code_challenge_method=plain",
    "admission=existing-bound&admission=explicit-new",
    "kc_idp_hint=unknown",
    "kc_idp_hint=unknown&kc_idp_hint=unknown",
    "nonce=untrusted",
  ]) {
    const response = await context.request.post(
      origin + "/api/auth/signin/identity?" + query,
      {
        form: {
          csrfToken: csrf,
          callbackUrl: origin + "/connections",
          json: "true",
        },
        timeout: 5_000,
        maxRedirects: 0,
      },
    );
    try {
      assert.equal(response.status(), 400);
      assert.equal(response.headers()["set-cookie"], undefined);
    } finally {
      await response.dispose();
    }
  }
  const duplicate = await context.request.get(
    origin + "/api/auth/callback/identity?state=a&state=b",
    {
      timeout: 5_000,
      maxRedirects: 0,
    },
  );
  try {
    assert.equal(duplicate.status(), 400);
    assert.equal(duplicate.headers()["set-cookie"], undefined);
  } finally {
    await duplicate.dispose();
  }
  await assertNoSessionCookie(context);
}

export async function rejectCsrf(context: BrowserContext): Promise<void> {
  await csrfToken(context);
  for (const fields of [{}, { csrfToken: "invalid" }]) {
    const response = await context.request.post(
      origin + "/api/auth/signin/identity",
      {
        form: { callbackUrl: origin + "/connections", json: "true", ...fields },
        timeout: 5_000,
        maxRedirects: 0,
      },
    );
    try {
      assert.equal(response.status(), 401);
    } finally {
      await response.dispose();
    }
  }
  await assertNoSessionCookie(context);
}

/** Public handler body fields cannot replace the server's OAuth configuration. */
export async function immutableBodyControls(
  context: BrowserContext,
): Promise<void> {
  const url = await beginActualLogin(context, {
    client_id: "untrusted",
    scope: "email",
    redirect_uri: "https://untrusted.invalid/",
    code_challenge: "untrusted",
    code_challenge_method: "plain",
    state: "untrusted",
    nonce: "untrusted",
    kc_idp_hint: "untrusted",
    admission: "explicit-new",
  });
  for (const key of ["state", "nonce", "code_challenge"])
    assert.notEqual(url.searchParams.get(key), "untrusted");
  await providerLogin(context, url);
  await assertNoSessionCookie(context);
  assert.deepEqual(await readActualSession(context), {});
}
