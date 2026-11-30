/**
 * Browser traffic for the real local GitLab profile. Every page and request uses
 * owned TEST origins; no provider route is fulfilled, rewritten or mocked.
 */
import type { Browser, BrowserContext, Route } from "playwright-core";
import { issuer, origin } from "./config.ts";
import { gitLabTestProfile } from "./gitlab-profile.ts";

export interface GitLabBrowserOwner {
  readonly context: BrowserContext;
  observations(): {
    readonly unexpectedExternalRequests: number;
    readonly runtimeErrors: number;
  };
  close(): Promise<void>;
}

/** Admit only the four fixed origins needed by the two actual OAuth clients. */
export async function openGitLabBrowserContext(
  browser: Browser,
): Promise<GitLabBrowserOwner> {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    colorScheme: "light",
    locale: "en-US",
    serviceWorkers: "block",
  });
  context.setDefaultTimeout(10_000);
  context.setDefaultNavigationTimeout(15_000);
  const allowed = new Set([
    origin,
    new URL(issuer).origin,
    gitLabTestProfile.providerInstance,
    new URL(gitLabTestProfile.protocolCallbackUrl).origin,
  ]);
  let unexpectedExternalRequests = 0;
  let runtimeErrors = 0;
  const failures: unknown[] = [];
  const tasks: Promise<void>[] = [];
  const local = (value: string): boolean => {
    const url = new URL(value);
    return url.protocol === "data:" || allowed.has(url.origin);
  };
  context.on("request", (request) => {
    if (!local(request.url())) unexpectedExternalRequests++;
  });
  context.on("page", (page) =>
    page.on("pageerror", () => {
      runtimeErrors++;
    }),
  );
  const route = (request: Route): void => {
    const task = local(request.request().url())
      ? request.continue()
      : request.abort("blockedbyclient");
    tasks.push(task);
    void task.catch((error: unknown) => {
      failures.push(error);
    });
  };
  try {
    await context.route("**/*", route);
  } catch (error) {
    try {
      await context.close();
    } catch (cleanup) {
      throw new AggregateError(
        [error, cleanup],
        "gitlab_fixture_browser_setup_cleanup_failed",
        { cause: cleanup },
      );
    }
    throw error;
  }
  let closing: Promise<void> | undefined;
  return {
    context,
    observations: () => ({ unexpectedExternalRequests, runtimeErrors }),
    close: () =>
      (closing ??= (async () => {
        const cleanup: PromiseSettledResult<void>[] = [];
        for (const close of [
          () => context.unroute("**/*", route),
          () => context.close(),
        ])
          cleanup.push(...(await Promise.allSettled([close()])));
        await Promise.allSettled(tasks);
        const problems: unknown[] = [
          ...failures,
          ...cleanup.flatMap((entry) =>
            entry.status === "rejected" ? [entry.reason as unknown] : [],
          ),
        ];
        if (unexpectedExternalRequests !== 0)
          problems.push(new Error("gitlab_fixture_external_browser_request"));
        if (runtimeErrors !== 0)
          problems.push(new Error("gitlab_fixture_browser_runtime_error"));
        if (problems.length > 0)
          throw new AggregateError(
            problems,
            "gitlab_fixture_browser_cleanup_failed",
          );
      })()),
  };
}
