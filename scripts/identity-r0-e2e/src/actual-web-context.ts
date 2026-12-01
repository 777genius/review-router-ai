import assert from "node:assert/strict";
import type { Browser, BrowserContext, Request, Route } from "playwright-core";
import { issuer, origin } from "./config.ts";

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

/** Exact TEST poster response; every other off-origin request is refused. */
export async function openActualWebContext(
  browser: Browser,
  jointGetTok = false,
): Promise<ActualWebContext> {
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
  context.on("request", (request) => {
    if (controlled(request)) controlledPosterRequests += 1;
    else if (!local(request)) unexpectedExternalRequests += 1;
  });
  context.on("page", (page) =>
    page.on("pageerror", () => {
      runtimeErrors += 1;
    }),
  );
  const handler = (route: Route): void => {
    const work = (async () => {
      const request = route.request();
      if (controlled(request)) {
        await route.fulfill({
          status: 200,
          contentType: "image/svg+xml",
          body: image,
        });
        fulfilledPosterRequests += 1;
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
