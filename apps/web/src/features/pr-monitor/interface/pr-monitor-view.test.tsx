// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PullRequestPage, PullRequestSnapshot } from "@pr-monitor/core";
import { PrMonitorView, type PrMonitorViewProps } from "./pr-monitor-view";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

class FixtureEvents extends EventTarget {
  static readonly CLOSED = 2;
  static instances: FixtureEvents[] = [];
  readyState = 0;
  closed = false;
  constructor(readonly url: string) {
    super();
    FixtureEvents.instances.push(this);
  }
  close() {
    this.closed = true;
    this.readyState = FixtureEvents.CLOSED;
  }
  emit(name: string, data: unknown = {}) {
    this.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(data) }));
  }
}
const clients: QueryClient[] = [];
const scope = {
  actorId: "actor-a",
  workspaceId: "workspace-a",
  repositoryId: "repository-a",
};
let passed: boolean;
let now: string;
let fetcher: ReturnType<typeof vi.fn>;
function snapshot(number = 3): PullRequestSnapshot {
  const headSha = "a".repeat(40);
  return {
    pullRequest: {
      repository: { provider: "github", owner: "fixture", repo: "sample" },
      number,
      title: `TEST pull request ${number}`,
      url: `https://github.com/fixture/sample/pull/${number}`,
      author: "contributor",
      headSha,
      headBranch: "topic",
      baseBranch: "main",
      state: "open",
      draft: false,
      createdAt: now,
      updatedAt: now,
    },
    checks: [
      {
        id: "check-1",
        context: "build",
        name: "Build",
        headSha,
        status: passed ? "completed" : "queued",
        conclusion: passed ? "success" : null,
        startedAt: null,
        completedAt: null,
        url: null,
        source: "check",
      },
    ],
    runs: [],
    reviews: [],
    merge: { mergeable: true, state: "clean" },
    coverage: {
      checks: "complete",
      workflows: "complete",
      jobs: "complete",
      reviews: "complete",
    },
    issues: [],
    fetchedAt: now,
  };
}
function page(): PullRequestPage {
  return { items: [snapshot().pullRequest], nextPage: null, fetchedAt: now };
}
function response(value: unknown, responseScope = scope): Response {
  return new Response(
    JSON.stringify({ scope: responseScope, result: { ok: true, value } }),
  );
}
function setup(changes: Partial<PrMonitorViewProps> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  const props: PrMonitorViewProps = {
    actorId: scope.actorId,
    workspaceId: scope.workspaceId,
    seedId: "seed-a",
    repositories: [
      {
        id: scope.repositoryId,
        owner: "fixture",
        name: "sample",
        fullName: "fixture/sample",
      },
    ],
    initialRepositoryId: scope.repositoryId,
    initialPage: { ok: true, value: page() },
    now,
    ...changes,
  };
  const component = (next = props) => (
    <QueryClientProvider client={client}>
      <PrMonitorView {...next} />
    </QueryClientProvider>
  );
  const view = render(component());
  return {
    ...view,
    client,
    props,
    rerenderProps: (next: Partial<PrMonitorViewProps>) =>
      view.rerender(component({ ...props, ...next })),
  };
}
beforeEach(() => {
  passed = false;
  now = new Date().toISOString();
  FixtureEvents.instances = [];
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: false,
  });
  window.history.replaceState(null, "", "/dashboard?section=pull-requests");
  fetcher = vi.fn(async (url: string) =>
    response(
      url.includes("/snapshot?")
        ? snapshot(
            Number(
              new URL(url, window.location.origin).searchParams.get("number"),
            ),
          )
        : page(),
    ),
  );
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("EventSource", FixtureEvents);
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.unstubAllGlobals();
});

describe("PR Monitor interactions", () => {
  it("reconciles an SSE invalidation into the real shared CI/review/merge lanes", async () => {
    setup();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Open pull request #3: TEST pull request 3 (Open)",
      }),
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole("region", { name: "CI lane" })).getByText(
          "Queued",
        ),
      ).toBeTruthy(),
    );
    passed = true;
    act(() =>
      FixtureEvents.instances[0]!.emit("invalidate", {
        revision: "revision-2",
      }),
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole("region", { name: "CI lane" })).getByText(
          "Passed",
        ),
      ).toBeTruthy(),
    );
    expect(
      within(screen.getByRole("region", { name: "Review lane" })).getByText(
        "Awaiting approval on this head",
      ),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Merge lane" })).getByText(
        "Eligibility not established",
      ),
    ).toBeTruthy();
  });
  it("clears data and cancels publication of a slow response after stream denial", async () => {
    let finish!: (value: Response) => void;
    fetcher.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    const view = setup();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Open pull request #3: TEST pull request 3 (Open)",
      }),
    );
    await waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    act(() => FixtureEvents.instances[0]!.emit("denied"));
    await waitFor(() =>
      expect(screen.queryByText("TEST pull request 3")).toBeNull(),
    );
    await act(async () => {
      finish(response(snapshot()));
    });
    expect(screen.queryByRole("region", { name: "CI lane" })).toBeNull();
    expect(FixtureEvents.instances[0]!.closed).toBe(true);
    expect(
      view.client.getQueryCache().findAll({
        queryKey: ["pr-monitor", scope.actorId, scope.workspaceId],
      }),
    ).toHaveLength(0);
    view.rerenderProps({});
    expect(screen.getByRole("button", { name: "Reload access" })).toBeTruthy();
  });
  it("lets an in-flight read finish when multiple stream events arrive", async () => {
    setup();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Open pull request #3: TEST pull request 3 (Open)",
      }),
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole("region", { name: "CI lane" })).getByText(
          "Queued",
        ),
      ).toBeTruthy(),
    );
    let finish!: (value: Response) => void;
    let detailReads = 0;
    let activeSignal: AbortSignal | undefined;
    fetcher.mockImplementation(async (url: string, init: RequestInit) => {
      if (!url.includes("/snapshot?")) return response(page());
      detailReads++;
      activeSignal = init.signal ?? undefined;
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    });
    act(() =>
      FixtureEvents.instances[0]!.emit("invalidate", {
        revision: "while-reading-1",
      }),
    );
    await waitFor(() => expect(detailReads).toBe(1));
    act(() =>
      FixtureEvents.instances[0]!.emit("invalidate", {
        revision: "while-reading-2",
      }),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 180));
    });
    expect(detailReads).toBe(1);
    expect(activeSignal?.aborted).toBe(false);
    passed = true;
    await act(async () => {
      finish(response(snapshot()));
    });
    await waitFor(() =>
      expect(
        within(screen.getByRole("region", { name: "CI lane" })).getByText(
          "Passed",
        ),
      ).toBeTruthy(),
    );
  });
  it.each(["reader-error", "partial-snapshot"])(
    "clears previously rendered private data after GitHub permission loss: %s",
    async (mode) => {
      const view = setup();
      fireEvent.click(
        screen.getByRole("button", {
          name: "Open pull request #3: TEST pull request 3 (Open)",
        }),
      );
      await waitFor(() =>
        expect(screen.getByRole("region", { name: "CI lane" })).toBeTruthy(),
      );
      fetcher.mockImplementation(async (url: string) => {
        if (mode === "partial-snapshot")
          return response(
            url.includes("/snapshot?")
              ? {
                  ...snapshot(),
                  issues: [
                    {
                      section: "checks",
                      code: "forbidden",
                      message: "SECRET_PROVIDER",
                      retryAt: null,
                    },
                  ],
                }
              : page(),
          );
        return new Response(
          JSON.stringify({
            scope,
            result: {
              ok: false,
              error: {
                kind: "forbidden",
                message: "SECRET_PROVIDER",
                retryAt: null,
              },
            },
          }),
        );
      });
      act(() =>
        FixtureEvents.instances[0]!.emit("invalidate", {
          revision: "permissions-removed",
        }),
      );
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Reload access" }),
        ).toBeTruthy(),
      );
      expect(screen.queryByRole("region", { name: "CI lane" })).toBeNull();
      expect(
        screen.queryByRole("button", { name: /Open pull request/ }),
      ).toBeNull();
      expect(
        view.client.getQueryCache().findAll({
          queryKey: ["pr-monitor", scope.actorId, scope.workspaceId],
        }),
      ).toHaveLength(0);
      expect(document.body.textContent).not.toContain("SECRET_PROVIDER");
    },
  );
  it("retains the authorized PR with explicit incomplete history when an old attempt disappears", async () => {
    passed = true;
    setup();
    fetcher.mockImplementation(async (url: string) =>
      response(
        url.includes("/snapshot?")
          ? {
              ...snapshot(),
              coverage: { ...snapshot().coverage, jobs: "partial" },
              issues: [
                {
                  section: "workflows",
                  code: "not_found",
                  message: "A historical workflow attempt is unavailable.",
                  retryAt: null,
                },
              ],
            }
          : page(),
      ),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Open pull request #3: TEST pull request 3 (Open)",
      }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("complementary", { name: "Incomplete data" }),
      ).toBeTruthy(),
    );
    expect(
      screen.getByRole("button", { name: /Open pull request/ }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reload access" })).toBeNull();
    expect(
      within(screen.getByRole("region", { name: "Merge lane" })).getByText(
        "Eligibility not established",
      ),
    ).toBeTruthy();
  });
  it("does not let SSE or refresh bypass GitHub Retry-After", async () => {
    setup();
    const deadline = new Date(Date.now() + 300_000).toISOString();
    fetcher.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            scope,
            result: {
              ok: false,
              error: {
                kind: "rate_limited",
                message: "SECRET_PROVIDER",
                retryAt: deadline,
              },
            },
          }),
        ),
    );
    act(() =>
      FixtureEvents.instances[0]!.emit("invalidate", { revision: "limited" }),
    );
    await waitFor(() =>
      expect(
        screen.getAllByText(/GitHub has temporarily limited requests/).length,
      ).toBeGreaterThan(0),
    );
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "Refresh" })
          .hasAttribute("disabled"),
      ).toBe(true),
    );
    const calls = fetcher.mock.calls.length;
    act(() =>
      FixtureEvents.instances[0]!.emit("invalidate", {
        revision: "after-limit",
      }),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 180));
    });
    expect(fetcher).toHaveBeenCalledTimes(calls);
    expect(document.body.textContent).not.toContain("SECRET_PROVIDER");
    expect(
      screen.queryByText("No open pull requests in this repository."),
    ).toBeNull();
  });
  it("preserves a longer partial-snapshot cooldown when an older list read returns a shorter limit", async () => {
    const longDeadline = new Date(Date.now() + 300_000).toISOString();
    let finishList!: (value: Response) => void;
    fetcher.mockImplementation(async (url: string) => {
      if (url.includes("/snapshot?"))
        return response({
          ...snapshot(),
          coverage: { ...snapshot().coverage, jobs: "partial" },
          issues: [
            {
              section: "workflows",
              code: "rate_limited",
              message: "GitHub rate limit reached. Wait before refreshing.",
              retryAt: longDeadline,
            },
          ],
        });
      return new Promise<Response>((resolve) => {
        finishList = resolve;
      });
    });
    const view = setup({ initialPage: null, initialNumber: 3 });
    await waitFor(() =>
      expect(
        screen.getByRole("complementary", { name: "Incomplete data" }),
      ).toBeTruthy(),
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
    const shortDeadline = new Date(Date.now() + 10_000).toISOString();
    await act(async () => {
      finishList(
        new Response(
          JSON.stringify({
            scope,
            result: {
              ok: false,
              error: {
                kind: "rate_limited",
                message: "SECRET_PROVIDER",
                retryAt: shortDeadline,
              },
            },
          }),
        ),
      );
    });
    await waitFor(() => expect(view.client.isFetching()).toBe(0));
    const clock = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse(shortDeadline) + 1);
    try {
      act(() =>
        FixtureEvents.instances[0]!.emit("invalidate", {
          revision: "after-shorter-limit",
        }),
      );
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 180));
      });
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(
        screen
          .getByRole("button", { name: "Refresh" })
          .hasAttribute("disabled"),
      ).toBe(true);
      expect(document.body.textContent).not.toContain("SECRET_PROVIDER");
    } finally {
      clock.mockRestore();
    }
  });
  it("reconciles after visibility resumes and closes its stream on unmount", async () => {
    const view = setup();
    const original = FixtureEvents.instances[0]!;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(original.closed).toBe(true);
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    const resumed = FixtureEvents.instances.at(-1)!;
    expect(resumed).not.toBe(original);
    act(() => {
      original.emit("denied");
      original.emit("error");
      original.emit("invalidate", { revision: "stale-stream" });
    });
    expect(screen.queryByRole("button", { name: "Reload access" })).toBeNull();
    expect(resumed.closed).toBe(false);
    act(() => resumed.emit("open"));
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    view.unmount();
    expect(resumed.closed).toBe(true);
  });
});
