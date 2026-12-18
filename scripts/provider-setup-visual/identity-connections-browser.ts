import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  chromium,
  type BrowserContext,
  type Page,
  type Request,
} from "playwright-core";
import type { PrismaClient } from "@prisma/client";
import type { Pool } from "pg";
import {
  createUiFixture,
  uiSessionCookie,
  uiLongLogin,
} from "./identity-connections-fixture.js";
import {
  requiredUiChecks,
  runConnectionJourney,
} from "./identity-connections-journey.js";

export interface UiShot {
  readonly file: string;
  readonly state: "missing" | "connected" | "signout-error";
  readonly width: number;
  readonly theme: "light" | "dark";
  readonly bytes: number;
  readonly sha256: string;
}

export async function qualifyConnectionsUi(input: {
  readonly root: string;
  readonly origin: string;
  readonly output: string;
  readonly prisma: PrismaClient;
  readonly sql: Pool;
  readonly authSecret: string;
  readonly encryptionKey: string;
  readonly executablePath?: string;
}) {
  await mkdir(join(input.output, "screens"), { recursive: true, mode: 0o700 });
  const browser = await chromium.launch({
    headless: true,
    ...(input.executablePath ? { executablePath: input.executablePath } : {}),
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const shots: UiShot[] = [];
  const cases: {
    width: number;
    theme: "light" | "dark";
    checks: readonly string[];
    controlledHomePosterRequests: number;
    locallyFulfilledHomePosterRequests: number;
  }[] = [];
  let textScaleChecks = 0;
  let unexpectedRequests = 0;
  let controlledHomePosterRequests = 0;
  let locallyFulfilledHomePosterRequests = 0;
  let pageErrors = 0;
  const runtimeErrors: ReturnType<typeof safeBrowserError>[] = [];
  try {
    let index = 0;
    for (const width of [390, 900, 1440] as const) {
      for (const theme of ["light", "dark"] as const) {
        const fixture = await createUiFixture({
          ...input,
          index: index++,
          provider: width === 1440 ? "github" : "gitlab",
        });
        const context = await browser.newContext({
          baseURL: input.origin,
          viewport: { width, height: width === 390 ? 844 : 1000 },
          deviceScaleFactor: 1,
          colorScheme: theme,
          reducedMotion: "reduce",
          locale: "en-US",
          timezoneId: "UTC",
        });
        let posterObserved = 0;
        let posterFulfilled = 0;
        let posterClaimed = false;
        const posterTasks: Promise<void>[] = [];
        let operationFailure: { readonly error: unknown } | undefined;
        let cleanupFailure: { readonly error: unknown } | undefined;
        try {
          context.on("request", (request) => {
            if (isControlledHomePoster(request, context, input.origin)) {
              posterObserved++;
              controlledHomePosterRequests++;
              return;
            }
            const url = new URL(request.url());
            if (url.origin !== input.origin && url.protocol !== "data:")
              unexpectedRequests++;
          });
          context.on("page", (page) => {
            page.on("pageerror", (error) => {
              pageErrors++;
              if (runtimeErrors.length < 8)
                runtimeErrors.push(
                  safeBrowserError(
                    error,
                    page.url(),
                    input.origin,
                    width,
                    theme,
                  ),
                );
            });
          });
          await context.addCookies([
            {
              name: uiSessionCookie,
              value: fixture.cookie,
              url: input.origin,
              httpOnly: true,
              sameSite: "Lax",
            },
          ]);
          await context.addInitScript(
            ({ origin, preference }) => {
              if (window.location.origin === origin)
                localStorage.setItem("reviewrouter-theme", preference);
            },
            { origin: input.origin, preference: theme },
          );
          await context.route("**/*", async (route) => {
            if (
              isControlledHomePoster(route.request(), context, input.origin)
            ) {
              const task = (async () => {
                try {
                  assert.equal(
                    posterClaimed,
                    false,
                    "Duplicate local home poster",
                  );
                  posterClaimed = true;
                  await route.fulfill({
                    status: 200,
                    contentType: "image/svg+xml",
                    headers: { "Cache-Control": "no-store" },
                    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="#102033"/></svg>',
                  });
                  posterFulfilled++;
                  locallyFulfilledHomePosterRequests++;
                } catch (error) {
                  await Promise.allSettled([route.abort("blockedbyclient")]);
                  throw error;
                }
              })();
              posterTasks.push(task);
              // Retain and join rejection below; do not emit an unhandled event.
              void task.catch(() => undefined);
              return task;
            }
            const url = new URL(route.request().url());
            if (url.origin === input.origin || url.protocol === "data:")
              return route.continue();
            await route.abort("blockedbyclient");
          });
          context.setDefaultTimeout(30_000);
          context.setDefaultNavigationTimeout(120_000);
          const page = await context.newPage();
          const checks = await runConnectionJourney({
            context,
            page,
            fixture,
            origin: input.origin,
            width,
            async capture(current, state) {
              const location = new URL(current.url());
              assert.equal(location.origin, input.origin);
              assert.equal(location.pathname, "/account/repositories");
              assert.equal(
                pageErrors,
                0,
                "A browser runtime error preceded capture",
              );
              await assertPage(current, width, theme);
              if (state === "connected") await assertConnectedTextFits(current);
              assert.equal(await current.locator("owner").count(), 0);
              const file =
                "screens/" + state + "-" + width + "-" + theme + ".png";
              await current.screenshot({
                path: join(input.output, file),
                fullPage: true,
                animations: "disabled",
                caret: "hide",
              });
              const bytes = await readFile(join(input.output, file));
              assert.ok(bytes.byteLength > 0 && bytes.byteLength <= 8_388_608);
              shots.push({
                file,
                state,
                width,
                theme,
                bytes: bytes.byteLength,
                sha256: createHash("sha256").update(bytes).digest("hex"),
              });
              if (state === "connected" && width === 900 && theme === "light") {
                await checkTextScale(current, width, theme);
                textScaleChecks++;
              }
            },
          });
          assert.deepEqual(checks, [...requiredUiChecks]);
          await Promise.all(posterTasks);
          assert.equal(
            posterObserved,
            1,
            "The real landing page must request its declared poster",
          );
          assert.equal(
            posterFulfilled,
            1,
            "The declared poster must be fulfilled locally",
          );
          cases.push({
            width,
            theme,
            checks,
            controlledHomePosterRequests: posterObserved,
            locallyFulfilledHomePosterRequests: posterFulfilled,
          });
        } catch (error) {
          operationFailure = { error };
        } finally {
          const unroute = await Promise.allSettled([
            context.unrouteAll({ behavior: "wait" }),
          ]);
          const settled = await Promise.allSettled(posterTasks);
          const closed = await Promise.allSettled([context.close()]);
          const failed = [...unroute, ...settled, ...closed].find(
            (result) => result.status === "rejected",
          );
          if (failed) cleanupFailure = { error: failed.reason };
        }
        if (operationFailure) throw operationFailure.error;
        if (cleanupFailure) throw cleanupFailure.error;
      }
    }
    assert.equal(cases.length, 6);
    assert.equal(shots.length, 18);
    assert.equal(new Set(shots.map((shot) => shot.file)).size, 18);
    assert.equal(textScaleChecks, 1);
    assert.equal(controlledHomePosterRequests, 6);
    assert.equal(locallyFulfilledHomePosterRequests, 6);
    assert.equal(unexpectedRequests, 0, "Unexpected external browser request");
    assert.equal(
      pageErrors,
      0,
      "The actual app raised a browser runtime error",
    );
    return {
      browserVersion: browser.version(),
      cases,
      shots,
      textScale: "200-percent-computed-root-text-size",
      textScaleChecks,
      controlledHomePosterRequests,
      locallyFulfilledHomePosterRequests,
      unexpectedExternalBrowserRequests: unexpectedRequests,
      browserRuntimeErrors: pageErrors,
      browserRuntimeErrorDetails: runtimeErrors,
      browserRuntimeErrorDetailsOmitted: pageErrors - runtimeErrors.length,
    };
  } finally {
    await browser.close();
    await writeFile(
      join(input.output, "browser-progress.json"),
      JSON.stringify(
        {
          cases,
          shots,
          textScaleChecks,
          controlledHomePosterRequests,
          locallyFulfilledHomePosterRequests,
          unexpectedExternalBrowserRequests: unexpectedRequests,
          browserRuntimeErrors: pageErrors,
          browserRuntimeErrorDetails: runtimeErrors,
          browserRuntimeErrorDetailsOmitted: pageErrors - runtimeErrors.length,
        },
        null,
        2,
      ) + "\n",
      { mode: 0o600 },
    );
  }
}

/** Only the source-pinned landing poster is a local asset fixture. */
function isControlledHomePoster(
  request: Request,
  context: BrowserContext,
  origin: string,
): boolean {
  if (
    request.url() !==
      "https://image.mux.com/tOiEMS00iLuVtkCfCSgmtjYw00NCQYXh3QmdHJdnVuV3w/thumbnail.webp?time=2.5&width=1280&fit_mode=preserve" ||
    request.method() !== "GET" ||
    request.resourceType() !== "image" ||
    request.postData() !== null ||
    request.isNavigationRequest() ||
    request.redirectedFrom() !== null
  )
    return false;
  try {
    const frame = request.frame();
    return (
      frame === frame.page().mainFrame() &&
      frame.page().context() === context &&
      frame.url() === origin + "/"
    );
  } catch {
    // Requests without an owned document frame remain unexpected and blocked.
    return false;
  }
}

async function assertPage(
  page: Page,
  width: number,
  theme: "light" | "dark",
): Promise<void> {
  await page
    .getByRole("heading", { name: "Repositories", exact: true })
    .waitFor();
  await page.waitForFunction(() => document.fonts.status === "loaded");
  const observation = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    errorScreen:
      /Application error|Internal Server Error|Unhandled Runtime Error/u.test(
        document.body.innerText,
      ),
    width: window.innerWidth,
    overflow:
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
    outsideControls: [...document.querySelectorAll("button, a, input")].filter(
      (node) => {
        const box = node.getBoundingClientRect();
        return (
          box.width > 0 &&
          box.height > 0 &&
          (box.left < -1 || box.right > window.innerWidth + 1)
        );
      },
    ).length,
  }));
  assert.equal(
    observation.errorScreen,
    false,
    "An application error is not UI evidence",
  );
  assert.equal(observation.theme, theme);
  assert.equal(observation.width, width);
  assert.ok(
    observation.overflow <= 1,
    "The changed interface overflows its viewport",
  );
  assert.equal(
    observation.outsideControls,
    0,
    "A visible control is outside the viewport",
  );
}

async function checkTextScale(
  page: Page,
  width: number,
  theme: "light" | "dark",
): Promise<void> {
  const original = await page.evaluate(() =>
    Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
  );
  assert.ok(Number.isFinite(original) && original > 0);
  // An explicit user text-size stress check; this is not browser page zoom.
  const sheet = await page.addStyleTag({
    content: "html { font-size: " + original * 2 + "px !important; }",
  });
  try {
    assert.equal(
      await page.evaluate(() =>
        Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
      ),
      original * 2,
    );
    await assertPage(page, width, theme);
    await assertConnectedTextFits(page);
  } finally {
    await sheet.evaluate((node) => {
      node.parentNode?.removeChild(node);
    });
  }
}

/** Range geometry detects text clipped by Card or body overflow rules. */
async function assertConnectedTextFits(page: Page): Promise<void> {
  const text = page.locator("main section p").filter({
    hasText: "Your own GitHub consent is active as " + uiLongLogin + ".",
  });
  assert.equal(await text.count(), 1);
  const observation = await text.evaluate((node) => {
    const card = node.closest("section");
    if (!card) throw new Error("identity_connections_ui_card_missing");
    const box = card.getBoundingClientRect();
    const style = getComputedStyle(card);
    const bounds = {
      left:
        box.left +
        Number.parseFloat(style.borderLeftWidth) +
        Number.parseFloat(style.paddingLeft),
      right:
        box.right -
        Number.parseFloat(style.borderRightWidth) -
        Number.parseFloat(style.paddingRight),
      top:
        box.top +
        Number.parseFloat(style.borderTopWidth) +
        Number.parseFloat(style.paddingTop),
      bottom:
        box.bottom -
        Number.parseFloat(style.borderBottomWidth) -
        Number.parseFloat(style.paddingBottom),
    };
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter(
      (rect) => rect.width > 0 && rect.height > 0,
    );
    const controls = [...card.querySelectorAll("button, a, input")]
      .map((control) => control.getBoundingClientRect())
      .filter((rect) => rect.width > 0 && rect.height > 0);
    return {
      textRectangles: rects.length,
      // Keep serialized callbacks independent of tsx's module-scope name helper.
      clippedText: rects.some(
        (rect) =>
          rect.left < bounds.left - 1 ||
          rect.right > bounds.right + 1 ||
          rect.top < bounds.top - 1 ||
          rect.bottom > bounds.bottom + 1 ||
          rect.left < -1 ||
          rect.right > window.innerWidth + 1,
      ),
      clippedControls: controls.some(
        (rect) =>
          rect.left < bounds.left - 1 ||
          rect.right > bounds.right + 1 ||
          rect.top < bounds.top - 1 ||
          rect.bottom > bounds.bottom + 1 ||
          rect.left < -1 ||
          rect.right > window.innerWidth + 1,
      ),
    };
  });
  assert.ok(observation.textRectangles > 0);
  assert.equal(
    observation.clippedText,
    false,
    "Card clipping hides the connected account label",
  );
  assert.equal(
    observation.clippedControls,
    false,
    "Card clipping hides an interactive control",
  );
}

/** Public diagnostics never retain messages, URLs, query values or raw stacks. */
function safeBrowserError(
  error: Error,
  pageUrl: string,
  origin: string,
  width: 390 | 900 | 1440,
  theme: "light" | "dark",
) {
  const errorClass =
    (
      [
        "Error",
        "TypeError",
        "ReferenceError",
        "RangeError",
        "SyntaxError",
        "URIError",
        "EvalError",
        "SecurityError",
        "QuotaExceededError",
        "ChunkLoadError",
      ] as const
    ).find((name) => name === error.name) ?? "Other";
  const message = error.message.slice(0, 512);
  const reactCode = (["418", "419", "422", "423"] as const).find((code) =>
    message.startsWith("Minified React error #" + code + ";"),
  );
  const hydration =
    /^Hydration failed because the server rendered (text|HTML) didn't match the client\./u.test(
      message,
    ) ||
    message.startsWith(
      "A tree hydrated but some attributes of the server rendered HTML didn't match the client properties.",
    ) ||
    message.startsWith(
      "There was an error while hydrating but React was able to recover by instead client rendering",
    );
  const category =
    errorClass === "SecurityError"
      ? "security"
      : errorClass === "QuotaExceededError"
        ? "storage-quota"
        : errorClass === "ChunkLoadError"
          ? "chunk-load"
          : reactCode || hydration
            ? "react-hydration"
            : "javascript";
  const runtimeCode =
    reactCode ??
    (hydration
      ? "react-hydration-development"
      : errorClass === "SecurityError"
        ? "dom-security-error"
        : errorClass === "QuotaExceededError"
          ? "dom-quota-exceeded"
          : errorClass === "ChunkLoadError"
            ? "webpack-chunk-load"
            : "unclassified");
  return {
    width,
    theme,
    errorClass,
    category,
    runtimeCode,
    document: safeDocumentKind(pageUrl, origin),
    sourceFrame: safeBrowserFrame(error.stack, origin),
  };
}

function safeDocumentKind(pageUrl: string, origin: string) {
  if (pageUrl === "" || pageUrl === "about:blank") return "initial-blank";
  try {
    return new URL(pageUrl).origin === origin ? "application" : "other";
  } catch {
    return "other";
  }
}

function safeBrowserFrame(stack: string | undefined, origin: string) {
  const appFiles = [
    "app/layout.tsx",
    "app/theme-toggle.tsx",
    "app/navigation-feedback.tsx",
    "app/header-profile-menu.tsx",
    "app/primary-nav.tsx",
    "app/github-sign-in-button.tsx",
    "app/query-provider.tsx",
    "app/app-toaster.tsx",
    "app/dashboard-aware-footer.tsx",
    "app/account/repositories/page.tsx",
  ] as const;
  const runtimeFiles = [
    "react-dom/cjs/react-dom-client.development.js",
    "react-dom/cjs/react-dom-client.production.js",
    "next/dist/client/react-client-callbacks/report-global-error.js",
    "next/dist/client/react-client-callbacks/on-recoverable-error.js",
  ] as const;
  const chunkFiles = [
    "/_next/static/chunks/webpack.js",
    "/_next/static/chunks/main-app.js",
    "/_next/static/chunks/app-pages-internals.js",
    "/_next/static/chunks/app/layout.js",
    "/_next/static/chunks/app/account/repositories/page.js",
  ] as const;
  for (const line of (stack ?? "").slice(0, 8192).split("\n").slice(0, 17)) {
    const frame = /^\s+at (.{1,1024}):([0-9]{1,7}):([0-9]{1,7})\)?$/u.exec(
      line,
    );
    if (!frame) continue;
    const row = Number(frame[2]);
    const column = Number(frame[3]);
    if (row < 1 || row > 1_000_000 || column < 1 || column > 1_000_000)
      continue;
    const location = frame[1]!;
    const separator = location.indexOf(" (");
    const source = separator === -1 ? location : location.slice(separator + 2);
    if (source === "<anonymous>")
      return { kind: "anonymous", file: "<anonymous>", line: row, column };
    if (source.startsWith("webpack-internal:///")) {
      const file = [...appFiles, ...runtimeFiles].find((name) =>
        source.endsWith("/" + name),
      );
      if (file) return { kind: "webpack-source", file, line: row, column };
      continue;
    }
    try {
      const url = new URL(source);
      const file = chunkFiles.find((name) => name === url.pathname);
      if (url.origin === origin && file)
        return { kind: "public-chunk", file, line: row, column };
    } catch {
      continue;
    }
  }
  return null;
}
