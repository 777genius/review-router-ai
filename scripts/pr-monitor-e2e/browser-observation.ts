import type { Page, Request } from "playwright-core";
import { withDeadline } from "./runtime.ts";

type ObservationWindow = Window & {
  __prMonitorRevision?: string;
  __prMonitorFirstPassedRevision?: string | null;
};

/** Observe genuine scoped EventSource delivery without emitting or replacing events. */
export async function observeMonitor(
  page: Page,
  scope: { readonly workspaceId: string; readonly repositoryId: string },
) {
  await page.addInitScript((expected) => {
    const NativeEventSource = globalThis.EventSource;
    globalThis.EventSource = class extends NativeEventSource {
      constructor(url: string | URL, options?: EventSourceInit) {
        super(url, options);
        const endpoint = new URL(url, location.href);
        if (
          endpoint.origin !== location.origin ||
          endpoint.pathname !== "/api/dashboard/pr-monitor/events" ||
          endpoint.searchParams.get("workspaceId") !== expected.workspaceId ||
          endpoint.searchParams.get("repositoryId") !== expected.repositoryId
        )
          return;
        this.addEventListener("invalidate", (event) => {
          if (!(event instanceof MessageEvent)) return;
          const data: unknown = event.data;
          if (typeof data !== "string" || data.length > 1024) return;
          try {
            const value: unknown = JSON.parse(data);
            if (
              typeof value !== "object" ||
              value === null ||
              !("revision" in value) ||
              typeof value.revision !== "string" ||
              value.revision.length > 256
            )
              return;
            const revision = value.revision;
            // The following task runs after the application's event listener.
            setTimeout(() => {
              (window as ObservationWindow).__prMonitorRevision = revision;
            }, 0);
          } catch {
            // Malformed hints do not count as a delivered revision.
          }
        });
      }
    };
  }, scope);
  let reads = 0;
  const pending = new Set<Request>();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      [
        "/api/dashboard/pr-monitor",
        "/api/dashboard/pr-monitor/snapshot",
      ].includes(url.pathname) &&
      url.origin === new URL(page.url()).origin
    ) {
      reads++;
      pending.add(request);
    }
  });
  page.on("requestfinished", (request) => pending.delete(request));
  page.on("requestfailed", (request) => pending.delete(request));
  return {
    reads: () => reads,
    revision: () =>
      page.evaluate(() => (window as ObservationWindow).__prMonitorRevision),
    async watchFirstPassed() {
      await page.evaluate(() => {
        const state = window as ObservationWindow;
        delete state.__prMonitorFirstPassedRevision;
        const inspect = () => {
          const lane = document.querySelector('[aria-label="CI lane"]');
          if (
            Array.from(lane?.querySelectorAll("*") ?? []).some(
              (element) => element.textContent?.trim() === "Passed",
            )
          ) {
            state.__prMonitorFirstPassedRevision =
              state.__prMonitorRevision ?? null;
            observer.disconnect();
          }
        };
        const observer = new globalThis.MutationObserver(inspect);
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          characterData: true,
        });
        inspect();
      });
    },
    firstPassedRevision: () =>
      page.evaluate(
        () => (window as ObservationWindow).__prMonitorFirstPassedRevision,
      ),
    async after(
      previous: string | undefined,
      timeout = 15_000,
      expected?: string,
    ) {
      await withDeadline(timeout, async (deadline) => {
        await deadline.wait(() =>
          page.waitForFunction(
            ({ old, expectedRevision }) => {
              const value = (window as ObservationWindow).__prMonitorRevision;
              return (
                value !== undefined &&
                value !== old &&
                (expectedRevision === undefined ||
                  value === expectedRevision) &&
                document
                  .querySelector("[data-pr-monitor-reconciled-revision]")
                  ?.getAttribute("data-pr-monitor-reconciled-revision") ===
                  value
              );
            },
            { old: previous, expectedRevision: expected },
            { timeout: deadline.remaining() },
          ),
        );
        // Only an actual successful reconciliation acknowledges a revision.
      });
    },
    async received(previous: string | undefined, expected?: string) {
      await page.waitForFunction(
        ({ old, expectedRevision }) => {
          const value = (window as ObservationWindow).__prMonitorRevision;
          return (
            value !== undefined &&
            value !== old &&
            (expectedRevision === undefined || value === expectedRevision)
          );
        },
        { old: previous, expectedRevision: expected },
        { timeout: 15_000 },
      );
    },
    async settled() {
      await withDeadline(15_000, async (deadline) => {
        while (pending.size > 0) {
          await deadline.wait(
            () =>
              new Promise<void>((resolve) => {
                const finish = () => {
                  page.off("requestfinished", finish);
                  page.off("requestfailed", finish);
                  deadline.signal.removeEventListener("abort", finish);
                  resolve();
                };
                page.on("requestfinished", finish);
                page.on("requestfailed", finish);
                deadline.signal.addEventListener("abort", finish, {
                  once: true,
                });
              }),
          );
        }
      });
    },
  };
}
