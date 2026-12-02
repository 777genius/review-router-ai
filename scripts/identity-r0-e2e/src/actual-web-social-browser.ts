import assert from "node:assert/strict";
import { join } from "node:path";
import type { Browser, BrowserContext, Page, Request } from "playwright-core";
import type { Pool } from "pg";
import { issuer, origin } from "./config.ts";
import { session, token, missingEmail } from "./browser.ts";
import { readActualSession } from "./actual-web-protocol.ts";
import { ownerAssets, ownerCounts } from "./actual-web-database.ts";
import { openActualWebContext } from "./actual-web-context.ts";
import type {
  prepareActualWebBrokers,
  SocialBrowserOrigins,
} from "./actual-web-social-fixture.ts";

export const socialBrokerCases = [
  "github-explicit-new-owner-through-built-in-broker",
  "github-existing-bound-owner-retained-no-scm-grant",
  "gitlab-explicit-new-owner-through-built-in-broker",
  "gitlab-existing-bound-owner-retained-no-scm-grant",
  "google-explicit-new-owner-through-built-in-broker",
  "google-existing-bound-owner-retained-no-scm-grant",
] as const;

async function selectTheme(page: Page, theme: "dark" | "light") {
  const selected = () =>
    page.evaluate(
      (expected) =>
        document.documentElement.dataset.theme === expected &&
        document.documentElement.dataset.themePreference === expected &&
        localStorage.getItem("reviewrouter-theme") === expected,
      theme,
    );
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await selected()) return;
    await page
      .getByRole("button", {
        name: /^(Dark theme|Light theme|Use system theme)$/,
      })
      .first()
      .click();
  }
  assert.equal(await selected(), true);
}

/** Real product choices and Keycloak broker link; no callback is fabricated. */
export async function loginThroughSocialBroker(
  context: BrowserContext,
  provider: "github" | "gitlab" | "google",
  choice: "existing-bound" | "explicit-new",
) {
  const page = await context.newPage();
  let authorizationHint: string | null | undefined;
  const observe = (request: Request): void => {
    const url = new URL(request.url());
    if (
      url.origin + url.pathname === issuer + "/protocol/openid-connect/auth" &&
      request.isNavigationRequest() &&
      request.frame() === page.mainFrame()
    )
      authorizationHint = url.searchParams.get("kc_idp_hint");
  };
  page.on("request", observe);
  try {
    await page.goto(
      origin +
        "/auth/signin?callbackUrl=" +
        encodeURIComponent(origin + "/connections"),
    );
    const [response] = await Promise.all([
      page.waitForResponse((value) => {
        const request = value.request();
        const url = new URL(value.url());
        return (
          url.origin === origin &&
          url.pathname === "/api/auth/callback/identity" &&
          request.method() === "GET" &&
          request.isNavigationRequest() &&
          request.frame() === page.mainFrame()
        );
      }),
      (async () => {
        if (choice === "explicit-new") {
          await Promise.all([
            page.waitForURL((url) => url.origin === new URL(issuer).origin),
            page
              .getByRole("button", {
                name: "Create a separate ReviewRouter account",
                exact: true,
              })
              .press("Enter"),
          ]);
          await page.locator("#social-" + provider).click();
        } else {
          await page
            .getByRole("button", {
              name:
                provider === "github"
                  ? "Continue with GitHub through Identity"
                  : provider === "gitlab"
                    ? "Continue with GitLab.com through Identity"
                    : "Continue with Google",
              exact: true,
            })
            .press("Enter");
        }
      })(),
    ]);
    assert.equal(response.status(), 302);
    assert.equal(
      authorizationHint,
      choice === "explicit-new" ? null : provider,
    );
    await page.waitForURL(origin + "/connections");
    await page
      .getByRole("heading", { name: "Source connections", exact: true })
      .waitFor();
    return { page, callbackStatus: response.status() };
  } finally {
    page.off("request", observe);
  }
}

export async function exerciseSocialBrokers(input: {
  readonly browser: Browser;
  readonly database: Pool;
  readonly screens: string;
  readonly signal: AbortSignal;
  readonly social: Awaited<ReturnType<typeof prepareActualWebBrokers>>;
}) {
  const completed: string[] = [];
  const observations: ReturnType<
    Awaited<ReturnType<typeof openActualWebContext>>["observations"]
  >[] = [];
  const inContext = async <T>(
    work: (context: BrowserContext) => Promise<T>,
  ): Promise<T> => {
    input.signal.throwIfAborted();
    const owner = await openActualWebContext(
      input.browser,
      false,
      input.social.browserOrigins,
    );
    const [result] = await Promise.allSettled([
      Promise.resolve().then(() => work(owner.context)),
    ]);
    const [closed] = await Promise.allSettled([
      Promise.resolve().then(() => owner.close()),
    ]);
    observations.push(owner.observations());
    assert.ok(result !== undefined && closed !== undefined);
    if (result.status === "rejected") {
      if (closed.status === "rejected")
        throw new AggregateError(
          [result.reason, closed.reason],
          "social_browser_and_cleanup_failed",
          { cause: result.reason },
        );
      throw result.reason;
    }
    if (closed.status === "rejected") throw closed.reason;
    return result.value;
  };
  await inContext(async (context) => {
    const page = await context.newPage();
    await page.goto(origin + "/auth/signin");
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await selectTheme(page, theme);
        await page
          .getByRole("button", {
            name: "Continue with GitLab.com through Identity",
            exact: true,
          })
          .waitFor();
        await page
          .getByRole("button", { name: "Continue with Google", exact: true })
          .locator("img")
          .evaluate(async (element) => {
            if (!(element instanceof HTMLImageElement))
              throw new Error("google_signin_image_missing");
            await element.decode();
          });
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth > window.innerWidth,
          ),
          false,
        );
        await page.screenshot({
          path: join(
            input.screens,
            "social-signin-" + width + "-" + theme + ".png",
          ),
          fullPage: true,
        });
      }
    }
  });
  for (const [index, provider] of ["github", "gitlab", "google"].entries()) {
    assert.ok(
      provider === "github" || provider === "gitlab" || provider === "google",
    );
    const initial = await ownerCounts(input.database);
    const original = await inContext(async (context) => {
      await loginThroughSocialBroker(context, provider, "explicit-new");
      const current = await session(input.database, await token(context));
      missingEmail(await readActualSession(context), current.expires_at);
      assert.deepEqual(await ownerCounts(input.database), {
        ...initial,
        users: initial.users + 1,
        bindings: initial.bindings + 1,
        sessions: initial.sessions + 1,
        workspaces: initial.workspaces + 1,
        members: initial.members + 1,
      });
      return {
        current,
        assets: await ownerAssets(input.database, current.user_id),
      };
    });
    const createdCase = socialBrokerCases[index * 2];
    assert.ok(createdCase !== undefined);
    completed.push(createdCase);
    await inContext(async (context) => {
      await loginThroughSocialBroker(context, provider, "existing-bound");
      const current = await session(input.database, await token(context));
      assert.equal(current.user_id, original.current.user_id);
      assert.equal(current.binding_id, original.current.binding_id);
      assert.notEqual(current.id, original.current.id);
      assert.equal(
        await ownerAssets(input.database, current.user_id),
        original.assets,
      );
      assert.deepEqual(await ownerCounts(input.database), {
        ...initial,
        users: initial.users + 1,
        bindings: initial.bindings + 1,
        sessions: initial.sessions + 2,
        workspaces: initial.workspaces + 1,
        members: initial.members + 1,
      });
    });
    const counts = input.social.inspect()[provider];
    assert.ok(counts !== undefined);
    assert.equal(counts.authorizations, 2);
    assert.equal(counts.tokens, 2);
    assert.equal(counts.profiles, 2);
    if (provider === "github") assert.equal(counts.emails, 2);
    if (provider === "google") {
      assert.equal(counts.emails, 0);
      assert.ok(
        typeof counts.jwks === "number" &&
          Number.isSafeInteger(counts.jwks) &&
          counts.jwks >= 1,
      );
    }
    const retainedCase = socialBrokerCases[index * 2 + 1];
    assert.ok(retainedCase !== undefined);
    completed.push(retainedCase);
  }
  assert.deepEqual(completed, socialBrokerCases);
  return {
    requiredCases: socialBrokerCases,
    completedCases: completed,
    observations,
    providerWitnesses: input.social.inspect(),
    nativeKeycloakBrokers: true,
    externalProviderAcceptance: false,
  };
}

export function jointBrokerOrigins(
  provider: "github" | "google",
  value: string | undefined,
): SocialBrowserOrigins {
  assert.ok(value !== undefined);
  const url = new URL(value);
  assert.equal(url.protocol, "http:");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.origin, value);
  return { [provider]: value };
}
