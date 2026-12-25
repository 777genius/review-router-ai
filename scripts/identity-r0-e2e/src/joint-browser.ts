import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
  type Request,
} from "playwright-core";
import { Pool } from "pg";
import { setTimeout as delay } from "node:timers/promises";
import { readLifecycleMarkerCounts } from "./lifecycle-markers.ts";
import {
  clientId,
  databaseUrl,
  incarnation,
  issuer,
  origin,
  required,
  sessionCookie,
} from "./config.ts";
import { session, token, missingEmail } from "./browser.ts";
import { actualWebFailure } from "./actual-web-evidence.ts";
import {
  openActualWebContext,
  type ActualWebContext,
} from "./actual-web-context.ts";
import {
  beginActualLogin,
  loginThroughPublicSignIn,
  readActualSession,
  readJson,
  assertNoSessionCookie,
} from "./actual-web-protocol.ts";
import {
  command,
  ownedProcessStopFacts,
  start,
  type OwnedProcess,
  type OwnedProcessStopFacts,
} from "./process.ts";
import type { SocialBrowserOrigins } from "./actual-web-social-fixture.ts";
import {
  jointBrokerOrigins,
  loginThroughSocialBroker,
} from "./actual-web-social-browser.ts";
import {
  jointGetTokCookie,
  jointGetTokOrigin,
} from "./joint-consumer-fixture.ts";
import {
  appliedJointState,
  gettokSession,
  waitForJointState,
  jointProvider,
  selectedJointCases,
  assertJointOwners,
  type JointProvider,
} from "./joint-state.ts";

type JointBrowserFailure = ReturnType<typeof actualWebFailure> & {
  readonly processStop?: OwnedProcessStopFacts;
};

async function gettokCookie(context: BrowserContext): Promise<string> {
  const matches = (await context.cookies(jointGetTokOrigin)).filter(
    (cookie) => cookie.name === jointGetTokCookie,
  );
  assert.equal(matches.length, 1);
  const cookie = matches[0];
  assert.ok(
    cookie !== undefined &&
      cookie.httpOnly &&
      cookie.sameSite === "Lax" &&
      cookie.path === "/",
  );
  assert.match(cookie.value, /^[a-f0-9]{64}$/u);
  return cookie.value;
}

async function gettokBootstrap(context: BrowserContext) {
  const raw = await readJson(
    await context.request.get(
      jointGetTokOrigin + "/api/v1/auth/central/session",
      {
        maxRedirects: 0,
        timeout: 5_000,
      },
    ),
  );
  assert.ok(
    raw !== null &&
      typeof raw === "object" &&
      "code" in raw &&
      raw.code === 0 &&
      "data" in raw,
  );
  const body = raw.data;
  assert.ok(
    body !== null &&
      typeof body === "object" &&
      "auth_mode" in body &&
      body.auth_mode === "central" &&
      "csrf_token" in body &&
      typeof body.csrf_token === "string" &&
      "expires_at" in body &&
      typeof body.expires_at === "string" &&
      "user" in body,
  );
  assert.match(body.csrf_token, /^[a-f0-9]{64}$/u);
  assert.ok(Number.isFinite(Date.parse(body.expires_at)));
  const user = body.user;
  assert.ok(
    user !== null &&
      typeof user === "object" &&
      "id" in user &&
      typeof user.id === "number" &&
      Number.isSafeInteger(user.id) &&
      user.id > 0 &&
      "balance" in user &&
      user.balance === 17,
  );
  assert.equal(
    "access_token" in body || "refresh_token" in body || "password" in body,
    false,
  );
  return {
    csrf: body.csrf_token,
    expires: Date.parse(body.expires_at),
    userId: String(user.id),
  };
}

async function gettokLogin(
  page: Page,
  register: boolean,
  provider: JointProvider,
): Promise<void> {
  await page.goto(jointGetTokOrigin + (register ? "/register" : "/login"));
  const callback = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.origin === jointGetTokOrigin &&
      url.pathname === "/api/v1/auth/central/callback" &&
      response.request().method() === "GET" &&
      response.request().isNavigationRequest()
    );
  });
  const response = await Promise.all([
    callback,
    page
      .getByRole("button", {
        name:
          provider === "google"
            ? "Continue with Google"
            : (register ? "Create an account with " : "Sign in with ") +
              (provider === "github" ? "GitHub" : "Agent Teams TEST"),
        exact: true,
      })
      .click(),
  ]).then(([value]) => value);
  assert.equal(response.status(), 302);
  await page.waitForURL(
    (url) =>
      url.origin === jointGetTokOrigin &&
      url.pathname === "/dashboard" &&
      url.search === "" &&
      url.hash === "",
  );
  await page.getByRole("button", { name: "User menu", exact: true }).waitFor();
}

async function rrSso(page: Page, provider: JointProvider): Promise<void> {
  await page.goto(
    origin +
      "/auth/signin?callbackUrl=" +
      encodeURIComponent(origin + "/account/repositories"),
  );
  const callback = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.origin === origin &&
      url.pathname === "/api/auth/callback/identity" &&
      response.request().method() === "GET" &&
      response.request().isNavigationRequest()
    );
  });
  // The shared Identity session completes this sign-in before any broker. The
  // page offers only GitHub/GitLab; other profiles start the public endpoint.
  const response = await Promise.all([
    callback,
    provider === "github"
      ? page
          .getByRole("main")
          .getByRole("button", { name: "Continue with GitHub", exact: true })
          .click()
      : beginActualLogin(page.context()).then((url) => page.goto(url.href)),
  ]).then(([value]) => value);
  assert.equal(response.status(), 302);
  await page.waitForURL(origin + "/account/repositories");
  await page
    .getByRole("heading", { name: "Repositories", exact: true })
    .waitFor();
}

async function barrier(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const cancel = (): void => {
    process.stdin.destroy(new Error("joint_intake_cancelled"));
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const value of process.stdin) {
      const chunk = Buffer.isBuffer(value)
        ? value
        : Buffer.from(value as string);
      bytes += chunk.length;
      assert.ok(bytes <= 256, "joint_intake_barrier_too_large");
      chunks.push(chunk);
    }
    assert.equal(
      Buffer.concat(chunks).toString("utf8"),
      '{"jointHost":"intake-ready"}\n',
    );
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

async function run(): Promise<void> {
  const provider = jointProvider(process.env.GETTOK_NATIVE_JOINT_PROVIDER);
  const jointBrowserCases = selectedJointCases(provider);
  const social: SocialBrowserOrigins =
    provider === "native"
      ? {}
      : jointBrokerOrigins(
          provider,
          provider === "github"
            ? process.env.RR_R0_GITHUB_FIXTURE_ORIGIN
            : process.env.RR_R0_GOOGLE_FIXTURE_ORIGIN,
        );
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const producer = resolve(required("RR_R0_IDENTITY_ROOT"));
  const output = resolve(required("RR_JOINT_OUTPUT"));
  assert.equal(
    output,
    join(
      root,
      provider === "native"
        ? "tmp/identity-joint-browser"
        : "tmp/identity-joint-" + provider + "-browser",
    ),
  );
  const logs = join(output, "private");
  const screens = join(output, "public/screens");
  await mkdir(screens, { recursive: true, mode: 0o700 });
  const databaseName = required("GETTOK_JOINT_DATABASE_NAME");
  assert.match(databaseName, /^gettok_verification_[0-9a-f]{24}$/u);
  await writeFile(
    join(logs, "gettok-database.json"),
    JSON.stringify({ database: databaseName }) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  const gettokUrl = new URL(required("GETTOK_NATIVE_DATABASE_URL"));
  assert.ok(["postgres:", "postgresql:"].includes(gettokUrl.protocol));
  assert.equal(gettokUrl.hostname, "127.0.0.1");
  assert.equal(gettokUrl.pathname, "/gettok_identity_test");
  assert.equal(gettokUrl.search, "?sslmode=disable");
  assert.equal(gettokUrl.hash, "");
  gettokUrl.pathname = "/" + databaseName;
  const database = new Pool({
    connectionString: databaseUrl(
      "RR_R0_DATABASE_URL",
      "review_router_identity_r0_test",
    ),
    max: 2,
    connectionTimeoutMillis: 2_000,
    query_timeout: 5_000,
    application_name: "joint-browser-observer",
  });
  const gettok = new Pool({
    connectionString: gettokUrl.href,
    max: 2,
    connectionTimeoutMillis: 2_000,
    query_timeout: 5_000,
    application_name: "joint-browser-observer",
  });
  const controller = new AbortController();
  const interrupt = (): void =>
    controller.abort(new Error("joint_browser_interrupted"));
  const timer = setTimeout(interrupt, 80_000);
  timer.unref();
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  const signal = controller.signal;
  const completed: string[] = [];
  const cleanup: {
    service: string;
    passed: boolean;
    failure?: JointBrowserFailure;
  }[] = [];
  const failures: unknown[] = [];
  let worker: OwnedProcess | undefined;
  let workerLog: string | undefined;
  let stage = "browser-start";
  let primary: JointBrowserFailure | undefined;
  let observations:
    | ReturnType<
        Awaited<ReturnType<typeof openActualWebContext>>["observations"]
      >
    | undefined;
  let credentialEntries = 0;
  let brokerAuthentications = 0;
  let brokerCallbacks = 0;
  const assertOneAuthentication = (): void => {
    assert.equal(credentialEntries, provider === "native" ? 1 : 0);
    assert.equal(brokerAuthentications, provider === "native" ? 0 : 1);
    assert.equal(brokerCallbacks, provider === "native" ? 0 : 1);
  };
  let authorizationRequests = 0;
  let result: Record<string, unknown> | undefined;
  let browser: Browser | undefined;
  let owner: ActualWebContext | undefined;
  let context: BrowserContext | undefined;
  const observe = (request: Request): void => {
    try {
      const url = new URL(request.url());
      if (
        ((provider === "github" &&
          url.origin === social.github &&
          url.pathname === "/login/oauth/authorize") ||
          (provider === "google" &&
            url.origin === social.google &&
            url.pathname === "/o/oauth2/v2/auth")) &&
        request.method() === "GET"
      )
        brokerAuthentications += 1;
      if (url.origin !== new URL(issuer).origin) return;
      if (
        provider !== "native" &&
        url.pathname ===
          new URL(issuer).pathname + "/broker/" + provider + "/endpoint" &&
        request.method() === "GET" &&
        url.searchParams.has("code")
      )
        brokerCallbacks += 1;
      if (
        request.method() === "POST" &&
        url.pathname ===
          new URL(issuer).pathname + "/login-actions/authenticate"
      )
        credentialEntries += 1;
      if (
        request.method() !== "GET" ||
        url.pathname !==
          new URL(issuer).pathname + "/protocol/openid-connect/auth"
      )
        return;
      authorizationRequests += 1;
      const id = url.searchParams.get("client_id");
      assert.ok(id === clientId || id === "gettok-test-bff");
      // GetTok names its broker. The ReviewRouter page names only GitHub; the
      // native and Google profiles reach ReviewRouter without a hint.
      const expectedHint =
        id === "gettok-test-bff"
          ? provider === "native"
            ? null
            : provider
          : provider === "github"
            ? provider
            : null;
      assert.equal(url.searchParams.get("kc_idp_hint"), expectedHint);
      assert.equal(
        url.searchParams.getAll("kc_idp_hint").length,
        expectedHint === null ? 0 : 1,
      );
      assert.equal(
        url.searchParams.get("redirect_uri"),
        id === clientId
          ? origin + "/api/auth/callback/identity"
          : jointGetTokOrigin + "/api/v1/auth/central/callback",
      );
      assert.equal(url.searchParams.get("response_type"), "code");
      assert.equal(url.searchParams.get("code_challenge_method"), "S256");
      assert.match(
        url.searchParams.get("code_challenge") ?? "",
        /^[A-Za-z0-9_-]{43}$/u,
      );
      for (const key of [
        "client_id",
        "redirect_uri",
        "state",
        "nonce",
        "code_challenge",
      ]) {
        assert.equal(url.searchParams.getAll(key).length, 1);
        assert.ok(
          (url.searchParams.get(key)?.length ?? 0) >=
            (key === "state" || key === "nonce" ? 16 : 1),
        );
      }
    } catch (error) {
      failures.push(error);
    }
  };
  try {
    browser = await chromium.launch({
      executablePath: required("RR_R0_BROWSER_EXECUTABLE"),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
    });
    owner = await openActualWebContext(browser, true, social);
    context = owner.context;
    context.on("request", observe);
    stage = "first-real-reviewrouter-login";
    // Only the authority may have a prepared account. Both products must create
    // their local owners, bindings and sessions through these real callbacks.
    const initialOwners = await Promise.all([
      database.query<{ users: number; bindings: number; sessions: number }>(
        'SELECT (SELECT count(*)::int FROM "User") AS users, ' +
          '(SELECT count(*)::int FROM "CentralAccountBinding") AS bindings, ' +
          '(SELECT count(*)::int FROM "AuthSession") AS sessions',
      ),
      gettok.query<{ users: number; bindings: number; sessions: number }>(
        "SELECT (SELECT count(*)::int FROM users) AS users, " +
          "(SELECT count(*)::int FROM central_identity_bindings) AS bindings, " +
          "(SELECT count(*)::int FROM central_identity_sessions) AS sessions",
      ),
    ]);
    for (const result of initialOwners)
      assert.deepEqual(result.rows, [{ users: 0, bindings: 0, sessions: 0 }]);
    const admitted =
      provider === "native"
        ? await loginThroughPublicSignIn(context)
        : await loginThroughSocialBroker(context, provider);
    assert.equal(admitted.callbackStatus, 302);
    const rrPage = admitted.page;
    const firstRrCookie = await token(context);
    const firstRr = await session(database, firstRrCookie);
    missingEmail(await readActualSession(context), firstRr.expires_at);
    await rrPage
      .getByRole("heading", { name: "Repositories", exact: true })
      .waitFor();
    stage = "second-real-gettok-sso";
    const gettokPage = await context.newPage();
    await gettokLogin(gettokPage, true, provider);
    const firstGettokCookie = await gettokCookie(context);
    const firstGettok = await gettokSession(gettok, firstGettokCookie);
    const firstBootstrap = await gettokBootstrap(context);
    assert.equal(firstBootstrap.userId, firstGettok.localUserId);
    assert.equal(firstBootstrap.expires, firstGettok.expiresAt.getTime());
    assertOneAuthentication();
    assert.equal(firstRr.account_id, firstGettok.accountId);
    assert.equal(firstRr.authority_incarnation, firstGettok.incarnation);
    assert.notEqual(sessionCookie, jointGetTokCookie);
    assert.notEqual(firstRrCookie, firstGettokCookie);
    assert.notEqual(firstRr.user_id, firstGettok.localUserId);
    assert.equal(await token(context), firstRrCookie);
    await assertJointOwners(
      database,
      gettok,
      firstRr.user_id,
      firstGettok.localUserId,
    );
    completed.push(jointBrowserCases[0], jointBrowserCases[1]);
    await rrPage.screenshot({
      path: join(screens, "reviewrouter-admitted.png"),
      fullPage: true,
    });
    await gettokPage.screenshot({
      path: join(screens, "gettok-admitted.png"),
      fullPage: true,
    });

    stage = "gettok-local-logout";
    const logout = gettokPage.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.origin === jointGetTokOrigin &&
        url.pathname === "/api/v1/auth/central/logout" &&
        response.request().method() === "POST"
      );
    });
    await gettokPage
      .getByRole("button", { name: "User menu", exact: true })
      .click();
    const [loggedOut] = await Promise.all([
      logout,
      gettokPage.getByRole("button", { name: "Logout", exact: true }).click(),
    ]);
    assert.equal(loggedOut.status(), 200);
    await gettokPage.waitForURL(jointGetTokOrigin + "/login");
    assert.ok((await loggedOut.headerValue("set-cookie")) === null);
    assert.ok((await gettokCookie(context)) === firstGettokCookie);
    const firstGettokDeadline = firstGettok.expiresAt.getTime();
    assert.ok(Date.now() < firstGettokDeadline);
    const loggedOutRequest = await context.request.get(
      jointGetTokOrigin + "/api/v1/auth/me",
      {
        headers: { "X-CSRF-Token": firstBootstrap.csrf },
        maxRedirects: 0,
        timeout: 5_000,
      },
    );
    try {
      assert.equal(loggedOutRequest.status(), 401);
    } finally {
      await loggedOutRequest.dispose();
    }
    assert.ok(Date.now() < firstGettokDeadline);
    assert.ok((await gettokCookie(context)) === firstGettokCookie);
    assert.equal(await token(context), firstRrCookie);
    assert.deepEqual(await session(database, firstRrCookie), firstRr);
    assert.ok(Date.now() < firstRr.expires_at.getTime());
    missingEmail(await readActualSession(context), firstRr.expires_at);
    assert.ok(
      (await gettokSession(gettok, firstGettokCookie)).revokedAt !== null,
    );
    completed.push(jointBrowserCases[2]);
    await gettokLogin(gettokPage, false, provider);
    const retainedGettokCookie = await gettokCookie(context);
    const retainedGettok = await gettokSession(gettok, retainedGettokCookie);
    assert.notEqual(retainedGettokCookie, firstGettokCookie);
    assert.equal(retainedGettok.localUserId, firstGettok.localUserId);

    stage = "reviewrouter-local-logout";
    await rrPage
      .getByRole("button", {
        name: "Open profile menu for Your account",
        exact: true,
      })
      .click();
    const [rrLogout] = await Promise.all([
      rrPage.waitForResponse(
        (response) =>
          new URL(response.url()).origin === origin &&
          new URL(response.url()).pathname === "/api/auth/signout" &&
          response.request().method() === "POST",
      ),
      rrPage.getByRole("menuitem", { name: "Sign out", exact: true }).click(),
    ]);
    assert.equal(rrLogout.status(), 200);
    await rrPage.waitForURL(origin + "/");
    await assertNoSessionCookie(context);
    assert.equal(await gettokCookie(context), retainedGettokCookie);
    assert.deepEqual(
      await gettokSession(gettok, retainedGettokCookie),
      retainedGettok,
    );
    assert.equal(
      (await gettokBootstrap(context)).userId,
      firstGettok.localUserId,
    );
    completed.push(jointBrowserCases[3]);

    stage = "fresh-final-reviewrouter-sso";
    await rrSso(rrPage, provider);
    const rrCookie = await token(context);
    const rrSession = await session(database, rrCookie);
    assert.equal(rrSession.user_id, firstRr.user_id);
    assert.equal(rrSession.account_id, retainedGettok.accountId);
    assert.notEqual(rrCookie, firstRrCookie);
    const gettokPublic = await gettokBootstrap(context);
    assert.equal(gettokPublic.expires, retainedGettok.expiresAt.getTime());
    const originalDeadline =
      Math.min(
        rrSession.expires_at.getTime(),
        retainedGettok.expiresAt.getTime(),
      ) - 2_000;
    assert.ok(Date.now() < originalDeadline);
    assertOneAuthentication();
    assert.equal(authorizationRequests, 4);
    assert.equal(failures.length, 0);
    process.stdout.write('{"jointBrowser":"admitted"}\n');
    stage = "real-intake-barrier";
    await barrier(signal);
    signal.throwIfAborted();
    const workerLogPath = join(logs, "joint-worker.log");
    workerLog = workerLogPath;
    worker = await start(
      process.execPath,
      [
        "--conditions=production",
        "--import",
        "tsx",
        "apps/worker/src/worker.ts",
      ],
      root,
      workerLogPath,
      process.env,
    );
    const alive = (): void => {
      assert.ok(worker !== undefined);
      assert.equal(worker.child.exitCode, null);
      assert.equal(worker.child.signalCode, null);
      signal.throwIfAborted();
    };
    const observeState = () =>
      appliedJointState(database, gettok, rrSession.account_id);
    const initial = await waitForJointState(
      observeState,
      "active",
      originalDeadline,
      signal,
      alive,
    );
    assert.equal(initial.rr.revision, initial.gettok.revision);
    stage = "one-authoritative-suspension";
    const transition = await command(
      process.execPath,
      [
        ".test-build/packages/identity/tests/features/account/account-lifecycle.native.js",
        rrSession.account_id,
        incarnation,
        "suspend",
        initial.rr.revision,
      ],
      producer,
      join(logs, "joint-suspend.log"),
      {
        ...process.env,
        IDENTITY_TEST_DATABASE_URL: required("RR_R0_IDENTITY_DATABASE_URL"),
      },
      15_000,
      signal,
    );
    assert.deepEqual(JSON.parse(transition), {
      action: "suspend",
      committed: true,
    });
    const suspended = await waitForJointState(
      observeState,
      "suspended",
      originalDeadline,
      signal,
      alive,
    );
    assert.equal(suspended.rr.revision, suspended.gettok.revision);
    assert.ok(BigInt(suspended.rr.revision) > BigInt(initial.rr.revision));
    completed.push(jointBrowserCases[4]);
    stage = "both-original-sessions-denied";
    const changedRr = await session(database, rrCookie);
    assert.ok(
      changedRr.revoked_at !== null &&
        changedRr.revoked_at.getTime() < originalDeadline,
    );
    assert.deepEqual({ ...changedRr, revoked_at: null }, rrSession);
    assert.deepEqual(
      await gettokSession(gettok, retainedGettokCookie),
      retainedGettok,
    );
    assert.equal(await token(context), rrCookie);
    assert.equal(await gettokCookie(context), retainedGettokCookie);
    await rrPage.goto(origin + "/account/repositories");
    await rrPage
      .getByText("Sign in to manage your account.", { exact: true })
      .waitFor();
    assert.equal(await token(context), rrCookie);
    assert.ok(Date.now() < originalDeadline);
    const denied = await context.request.get(
      jointGetTokOrigin + "/api/v1/auth/me",
      {
        headers: { "X-CSRF-Token": gettokPublic.csrf },
        maxRedirects: 0,
        timeout: 5_000,
      },
    );
    try {
      assert.equal(denied.status(), 401);
    } finally {
      await denied.dispose();
    }
    assert.ok(Date.now() < originalDeadline);
    assert.deepEqual(
      await gettokSession(gettok, retainedGettokCookie),
      retainedGettok,
    );
    await gettokPage.goto(jointGetTokOrigin + "/dashboard");
    await gettokPage.waitForURL(
      (url) => url.origin === jointGetTokOrigin && url.pathname === "/login",
    );
    await gettokPage
      .getByRole("button", {
        name:
          provider === "github"
            ? "Sign in with GitHub"
            : provider === "google"
              ? "Continue with Google"
              : "Sign in with Agent Teams TEST",
        exact: true,
      })
      .waitFor();
    if (provider === "google")
      await gettokPage
        .getByRole("button", { name: "Continue with Google", exact: true })
        .locator("img")
        .evaluate(async (element) => {
          if (!(element instanceof HTMLImageElement))
            throw new Error("google_signin_image_missing");
          await element.decode();
        });
    await rrPage.screenshot({
      path: join(screens, "reviewrouter-denied.png"),
      fullPage: true,
    });
    await gettokPage.screenshot({
      path: join(screens, "gettok-denied.png"),
      fullPage: true,
    });
    assertOneAuthentication();
    assert.equal(failures.length, 0);
    await assertJointOwners(
      database,
      gettok,
      firstRr.user_id,
      firstGettok.localUserId,
    );
    completed.push(jointBrowserCases[5]);
    // The existing TEST worker withholds the first eligibility ACK. Its real
    // redelivery must settle before shutdown; expiry cannot alter the already
    // completed before-deadline browser refusals above.
    stage = "joined-worker-delivery";
    const deliveryDeadline = performance.now() + 20_000;
    for (;;) {
      alive();
      const markers = await readLifecycleMarkerCounts(workerLogPath);
      if (markers.ackConfirmed === 2 && markers.ackWithheld === 1) break;
      assert.ok(
        performance.now() < deliveryDeadline,
        "joint_worker_delivery_expired",
      );
      await delay(25, undefined, { signal });
    }
    assert.deepEqual(completed, jointBrowserCases);
    result = {
      jointBrowser: "passed",
      ...(provider === "native"
        ? { credentialEntries: 1 }
        : { brokerAuthentications: 1 }),
      twoApplications: true,
      sameAccount: true,
      separateLocalSessions: true,
      localLogoutIsolation: true,
      lifecycleDenialBeforeExpiry: true,
      noExternalRequests: true,
      noPageErrors: true,
    };
  } catch (error) {
    primary = actualWebFailure(stage, error);
  } finally {
    context?.off("request", observe);
    for (const [service, close] of [
      [
        "worker",
        async () => {
          if (worker !== undefined) {
            await worker.stop();
            assert.ok(workerLog !== undefined);
            assert.match(
              await readFile(workerLog, "utf8"),
              /ReviewRouter worker stopped/u,
            );
          }
        },
      ],
      [
        "browser-context",
        async () => {
          if (owner !== undefined) await owner.close();
        },
      ],
      [
        "Chromium",
        async () => {
          if (browser !== undefined) await browser.close();
        },
      ],
      ["ReviewRouter-observer", () => database.end()],
      ["GetTok-observer", () => gettok.end()],
    ] as const) {
      const [outcome] = await Promise.allSettled([close()]);
      if (outcome.status === "fulfilled") {
        cleanup.push({ service, passed: true });
        continue;
      }
      const processStop = ownedProcessStopFacts(outcome.reason);
      const failure = {
        ...actualWebFailure("cleanup", outcome.reason),
        ...(processStop === undefined ? {} : { processStop }),
      };
      cleanup.push({ service, passed: false, failure });
      primary ??= failure;
    }
    observations = owner?.observations();
    clearTimeout(timer);
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
  }
  if (signal.aborted || failures.length > 0)
    primary ??= { stage: "interruption-or-observer", errorClass: "Error" };
  const passed = primary === undefined && result !== undefined;
  await writeFile(
    join(output, "public/browser-result.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        jointBrowser: passed ? "passed" : "failed",
        requiredCases: jointBrowserCases,
        completedCases: completed,
        providerMode: provider,
        credentialEntries,
        brokerAuthentications,
        brokerCallbacks,
        authorizationRequests,
        observations,
        cleanup,
        failure: primary ?? null,
        oneBrowserContext: true,
        externalSocialBrokersQualified: false,
        productionActivation: false,
      },
      null,
      2,
    ) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  assert.ok(
    passed && result !== undefined,
    "joint_browser_qualification_failed",
  );
  process.stdout.write(JSON.stringify(result) + "\n");
}

try {
  await run();
} catch {
  process.stderr.write('{"jointBrowser":"failed","rawErrorRetained":false}\n');
  process.exitCode = 1;
}
