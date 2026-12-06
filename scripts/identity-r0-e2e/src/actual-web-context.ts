import assert from "node:assert/strict";
import type { Browser, BrowserContext, Request, Route } from "playwright-core";
import { issuer, origin } from "./config.ts";
import type { SocialBrowserOrigins } from "./actual-web-social-fixture.ts";

const poster =
  "https://image.mux.com/tOiEMS00iLuVtkCfCSgmtjYw00NCQYXh3QmdHJdnVuV3w/thumbnail.webp?time=2.5&width=1280&fit_mode=preserve";
const image =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#102033"/></svg>';

export interface ActualWebContext {
  readonly context: BrowserContext;
  observations(): {
    unexpectedExternalRequests: number;
    runtimeErrors: number;
    controlledPosterRequests: number;
    fulfilledPosterRequests: number;
  };
  close(): Promise<void>;
}

/** Exact TEST poster and broker responses; other off-origin requests are refused. */
export async function openActualWebContext(
  browser: Browser,
  jointGetTok = false,
  social: SocialBrowserOrigins = {},
): Promise<ActualWebContext> {
  for (const value of Object.values(social)) {
    const address = new URL(value);
    assert.equal(address.protocol, "http:");
    assert.equal(address.hostname, "127.0.0.1");
    assert.equal(address.origin, value);
  }
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    colorScheme: "light",
    ...(jointGetTok ? { locale: "en-US" } : {}),
    serviceWorkers: "block",
  });
  context.setDefaultTimeout(30_000);
  context.setDefaultNavigationTimeout(30_000);
  let unexpectedExternalRequests = 0;
  let runtimeErrors = 0;
  let controlledPosterRequests = 0;
  let fulfilledPosterRequests = 0;
  const tasks: Promise<void>[] = [];
  const failures: unknown[] = [];
  const local = (request: Request): boolean => {
    const url = new URL(request.url());
    return (
      url.protocol === "data:" ||
      [
        origin,
        new URL(issuer).origin,
        ...(jointGetTok ? ["http://127.0.0.1:18182"] : []),
        ...Object.values(social),
      ].includes(url.origin)
    );
  };
  const controlled = (request: Request): boolean => {
    if (
      request.url() !== poster ||
      request.method() !== "GET" ||
      request.resourceType() !== "image" ||
      request.postData() !== null ||
      request.isNavigationRequest() ||
      request.redirectedFrom() !== null
    )
      return false;
    try {
      const frame = request.frame();
      const page = frame.page();
      return (
        page.context() === context &&
        page.mainFrame() === frame &&
        page.url() === origin + "/"
      );
    } catch {
      return false;
    }
  };
  const brokerAuthorization = (
    request: Request,
  ): { origin: string; alias: "gitlab" | "google" } | undefined => {
    const url = new URL(request.url());
    if (
      request.method() !== "GET" ||
      request.postData() !== null ||
      !request.isNavigationRequest()
    )
      return undefined;
    if (
      social.gitlab !== undefined &&
      url.origin === "https://gitlab.com" &&
      url.pathname === "/oauth/authorize"
    )
      return { origin: social.gitlab, alias: "gitlab" };
    if (
      social.google !== undefined &&
      url.origin === "https://accounts.google.com" &&
      url.pathname === "/o/oauth2/v2/auth"
    )
      return { origin: social.google, alias: "google" };
    return undefined;
  };
  const brokerNavigation = (
    request: Request,
  ): { origin: string; alias: "gitlab" | "google" } | undefined => {
    if (
      request.method() !== "GET" ||
      request.postData() !== null ||
      !request.isNavigationRequest() ||
      request.redirectedFrom() !== null ||
      request.frame() !== request.frame().page().mainFrame()
    )
      return undefined;
    const url = new URL(request.url());
    const path = url.origin + url.pathname;
    for (const alias of ["gitlab", "google"] as const) {
      const peer = social[alias];
      if (
        peer !== undefined &&
        (path === issuer + "/broker/" + alias + "/login" ||
          (path === issuer + "/protocol/openid-connect/auth" &&
            url.searchParams.get("kc_idp_hint") === alias))
      ) {
        if (path === issuer + "/protocol/openid-connect/auth")
          assert.equal(url.searchParams.getAll("kc_idp_hint").length, 1);
        return { origin: peer, alias };
      }
    }
    return undefined;
  };
  context.on("request", (request) => {
    if (controlled(request)) controlledPosterRequests += 1;
    else if (!local(request) && brokerAuthorization(request) === undefined)
      unexpectedExternalRequests += 1;
  });
  context.on("page", (page) =>
    page.on("pageerror", () => {
      runtimeErrors += 1;
    }),
  );
  const handler = (route: Route): void => {
    const work = (async () => {
      const request = route.request();
      const broker = brokerAuthorization(request);
      const navigation = brokerNavigation(request);
      if (controlled(request)) {
        await route.fulfill({
          status: 200,
          contentType: "image/svg+xml",
          body: image,
        });
        fulfilledPosterRequests += 1;
      } else if (navigation !== undefined) {
        // Chromium does not route a redirected request again. Inspect only the
        // native pre-provider issuer hop, before the browser leaves Keycloak.
        let response = await route.fetch({ maxRedirects: 0, timeout: 5_000 });
        try {
          const location = (): URL => {
            const value = response.headers().location;
            assert.ok(value !== undefined);
            const target = new URL(value, response.url());
            assert.equal(target.username, "");
            assert.equal(target.password, "");
            assert.equal(target.hash, "");
            return target;
          };
          let target = location();
          if (
            target.origin + target.pathname ===
            issuer + "/broker/" + navigation.alias + "/login"
          ) {
            assert.equal(response.status(), 303);
            const previous = response;
            response = await route.fetch({
              url: target.href,
              headers: Object.fromEntries(
                Object.entries(await request.allHeaders()).filter(
                  ([name]) => name.toLowerCase() !== "cookie",
                ),
              ),
              maxRedirects: 0,
              timeout: 5_000,
            });
            await previous.dispose();
            target = location();
          }
          const authorization =
            navigation.alias === "gitlab"
              ? "https://gitlab.com/oauth/authorize"
              : "https://accounts.google.com/o/oauth2/v2/auth";
          if (target.origin + target.pathname === authorization) {
            assert.equal(response.status(), 303);
            // Preserve the broker's query and response cookies. The browser,
            // controlled peer and real Keycloak callback still own OAuth.
            await route.fulfill({
              response,
              headers: {
                ...response.headers(),
                location: navigation.origin + target.pathname + target.search,
              },
            });
          } else {
            assert.equal(response.status(), 302);
            // An existing authority session may skip the provider entirely.
            // Its product callback is consumed once by the browser, never here.
            assert.ok(
              [
                origin + "/api/auth/callback/identity",
                ...(jointGetTok
                  ? ["http://127.0.0.1:18182/api/v1/auth/central/callback"]
                  : []),
              ].includes(target.origin + target.pathname),
            );
            await route.fulfill({ response });
          }
        } finally {
          await response.dispose();
        }
      } else if (broker !== undefined) {
        const source = new URL(request.url());
        const response = await route.fetch({
          url: broker.origin + source.pathname + source.search,
          maxRedirects: 0,
          timeout: 5_000,
        });
        try {
          assert.equal(response.status(), 302);
          const target = new URL(response.headers().location ?? "");
          assert.equal(
            target.origin + target.pathname,
            issuer + "/broker/" + broker.alias + "/endpoint",
          );
          await route.fulfill({ response });
        } finally {
          await response.dispose();
        }
      } else if (local(request)) await route.continue();
      else await route.abort("blockedbyclient");
    })();
    tasks.push(work);
    void work.catch((error: unknown) => {
      failures.push(error);
    });
  };
  await context.route("**/*", handler);
  let closing: Promise<void> | undefined;
  return {
    context,
    observations: () => ({
      unexpectedExternalRequests,
      runtimeErrors,
      controlledPosterRequests,
      fulfilledPosterRequests,
    }),
    close: () =>
      (closing ??= (async () => {
        const cleanup: unknown[] = [];
        for (const close of [
          () => context.unroute("**/*", handler),
          () => context.close(),
        ]) {
          const result = await Promise.allSettled([close()]);
          cleanup.push(
            ...result.flatMap((entry) =>
              entry.status === "rejected" ? [entry.reason] : [],
            ),
          );
        }
        await Promise.allSettled(tasks);
        assert.equal(unexpectedExternalRequests, 0);
        assert.equal(runtimeErrors, 0);
        assert.equal(controlledPosterRequests, fulfilledPosterRequests);
        if (failures.length || cleanup.length)
          throw new AggregateError(
            [...failures, ...cleanup],
            "actual_web_browser_cleanup_failed",
          );
      })()),
  };
}
