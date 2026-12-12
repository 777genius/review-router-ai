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
import {
  prMonitorListKey,
  prMonitorSnapshotKey,
} from "../../adapters/outbound-http/pr-monitor-api";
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
const repositories = [
  {
    id: scope.repositoryId,
    owner: "fixture",
    name: "sample",
    fullName: "fixture/sample",
  },
  {
    id: "repository-b",
    owner: "fixture",
    name: "other",
    fullName: "fixture/other",
  },
];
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
function repositoryResponse(url: string, title?: string): Response {
  const request = new URL(url, window.location.origin);
  const repository = repositories.find(
    (entry) => entry.id === request.searchParams.get("repositoryId"),
  )!;
  const value = snapshot(
    Number(
      request.searchParams.get("number") ??
        (repository.id === scope.repositoryId ? 3 : 4),
    ),
  );
  const pullRequest = {
    ...value.pullRequest,
    title: title ?? value.pullRequest.title,
    repository: {
      provider: "github" as const,
      owner: repository.owner,
      repo: repository.name,
    },
    url: `https://github.com/${repository.fullName}/pull/${value.pullRequest.number}`,
  };
  return response(
    request.pathname.endsWith("/snapshot")
      ? { ...value, pullRequest }
      : { items: [pullRequest], nextPage: null, fetchedAt: now },
    { ...scope, repositoryId: repository.id },
  );
}
async function chooseRepository(name: string) {
  fireEvent.click(screen.getByRole("combobox", { name: "Repository" }));
  const option = await screen.findByRole("option", { name });
  fireEvent.mouseMove(option);
  fireEvent.click(option);
  // Allow the inactive repository's scheduled query garbage collection to run.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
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
    repositories: repositories.slice(0, 1),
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
  fetcher = vi.fn(async (url: string) => repositoryResponse(url));
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("EventSource", FixtureEvents);
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.unstubAllGlobals();
});

describe("PR Monitor interactions", () => {
  it("ignores an initial PR number outside the snapshot route bound", async () => {
    setup({ initialNumber: 2_147_483_647 });
    await screen.findByRole("button", {
      name: "Open pull request #3: TEST pull request 3 (Open)",
    });
    expect(
      fetcher.mock.calls.some(([url]) => String(url).includes("/snapshot?")),
    ).toBe(false);
    expect(screen.queryByRole("region", { name: "CI lane" })).toBeNull();
  });
  it("preserves an uncached list retry deadline when the repository remounts", async () => {
    const retryAt = new Date(Date.now() + 120_000).toISOString();
    let limitedReads = 0;
    fetcher.mockImplementation(async (url: string) => {
      if (!url.includes("repositoryId=repository-a"))
        return repositoryResponse(url);
      limitedReads++;
      return new Response(
        JSON.stringify({
          scope,
          result: {
            ok: false,
            error: { kind: "rate_limited", message: "", retryAt },
          },
        }),
      );
    });
    const view = setup({ repositories, initialPage: null });
    const retryNotice = await screen.findByText(/Updates resume after/);
    expect(retryNotice.closest('[role="alert"]')?.textContent).toContain(
      "GitHub has temporarily limited requests",
    );
    expect(retryNotice.querySelector("time")?.dateTime).toBe(retryAt);
    expect(
      screen.getByRole("button", { name: "Refresh" }).hasAttribute("disabled"),
    ).toBe(true);
    await waitFor(() => expect(view.client.isFetching()).toBe(0));
    await chooseRepository("fixture/other");
    await screen.findByRole("button", { name: /Open pull request #4:/ });
    await chooseRepository("fixture/sample");
    const remountNotice = await screen.findByText(/Updates resume after/);
    expect(remountNotice.closest('[role="alert"]')?.textContent).toContain(
      "GitHub has temporarily limited requests",
    );
    expect(remountNotice.querySelector("time")?.dateTime).toBe(retryAt);
    expect(
      screen.getByRole("button", { name: "Refresh" }).hasAttribute("disabled"),
    ).toBe(true);
    await waitFor(() => expect(view.client.isFetching()).toBe(0));
    expect(limitedReads).toBe(1);
  });
  it("retains the latest list and snapshot when returning to a repository after a failed refresh", async () => {
    const view = setup({ repositories, initialNumber: 3 });
    await screen.findByRole("region", { name: "CI lane" });
    passed = true;
    fetcher.mockImplementation(async (url: string) =>
      repositoryResponse(url, "Latest repository A observation"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    const latestName =
      "Open pull request #3: Latest repository A observation (Open)";
    await screen.findByRole("button", { name: latestName });
    await waitFor(() => expect(view.client.isFetching()).toBe(0));
    await chooseRepository("fixture/other");
    await screen.findByRole("button", { name: /Open pull request #4:/ });

    const failedReads = { list: 0, snapshot: 0 };
    fetcher.mockImplementation(async (url: string) => {
      failedReads[url.includes("/snapshot?") ? "snapshot" : "list"]++;
      return new Response(null, { status: 503 });
    });
    const updatedAt = Math.max(
      view.client.getQueryState(prMonitorListKey(scope, "seed-a"))
        ?.dataUpdatedAt ?? 0,
      view.client.getQueryState(prMonitorSnapshotKey(scope, "seed-a", 3))
        ?.dataUpdatedAt ?? 0,
    );
    const clock = vi.spyOn(Date, "now").mockReturnValue(updatedAt + 31_000);
    try {
      await chooseRepository("fixture/sample");
      await waitFor(() => expect(failedReads.list).toBeGreaterThan(0));
      await waitFor(() => expect(view.client.isFetching()).toBe(0));
      fireEvent.click(screen.getByRole("button", { name: latestName }));
      await waitFor(() => expect(failedReads.snapshot).toBeGreaterThan(0));
      await waitFor(() => expect(view.client.isFetching()).toBe(0));
      expect(
        screen.getByRole("heading", {
          name: "Latest repository A observation",
        }),
      ).toBeTruthy();
      expect(
        within(screen.getByRole("region", { name: "CI lane" })).getByText(
          "Passed",
        ),
      ).toBeTruthy();
      expect(screen.getByText(/Showing a saved snapshot/)).toBeTruthy();
      expect(screen.queryByText("TEST pull request 3")).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });
  it.each(["denial", "unmount", "actor-change", "workspace-change"])(
    "clears active and retained repository observations on %s",
    async (ending) => {
      const view = setup({ repositories, initialNumber: 3 });
      await screen.findByRole("region", {
        name: "Timeline for pull request #3",
      });
      await chooseRepository("fixture/other");
      fireEvent.click(
        await screen.findByRole("button", { name: /Open pull request #4:/ }),
      );
      await screen.findByRole("region", {
        name: "Timeline for pull request #4",
      });
      const other = { ...scope, repositoryId: "repository-b" };
      for (const [repository, number] of [
        [scope, 3],
        [other, 4],
      ] as const) {
        expect(
          view.client.getQueryData(prMonitorListKey(repository, "seed-a")),
        ).toBeTruthy();
        expect(
          view.client.getQueryData(
            prMonitorSnapshotKey(repository, "seed-a", number),
          ),
        ).toBeTruthy();
      }
      if (ending === "denial") {
        act(() => FixtureEvents.instances.at(-1)!.emit("denied"));
        await screen.findByRole("button", { name: "Reload access" });
      } else if (ending === "unmount") view.unmount();
      else {
        fetcher.mockImplementation(
          async () => new Response(null, { status: 503 }),
        );
        view.rerenderProps({
          initialPage: null,
          ...(ending === "actor-change"
            ? { actorId: "actor-b" }
            : { workspaceId: "workspace-b" }),
        });
      }
      await waitFor(() =>
        expect(
          view.client
            .getQueryCache()
            .findAll({
              queryKey: [
                "pr-monitor",
                scope.actorId,
                scope.workspaceId,
                "seed-a",
              ],
            })
            .map((query) => ({ key: query.queryKey, data: query.state.data })),
        ).toEqual([]),
      );
      expect(screen.queryByRole("region", { name: "CI lane" })).toBeNull();
      expect(
        screen.queryByRole("button", { name: /Open pull request/ }),
      ).toBeNull();
    },
  );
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
    const view = setup({
      initialPage: { ok: true, value: { ...page(), nextPage: 2 } },
    });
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
    let finishFresh!: (value: Response) => void;
    let detailReads = 0;
    let activeSignal: AbortSignal | undefined;
    fetcher.mockImplementation(async (url: string, init: RequestInit) => {
      if (!url.includes("/snapshot?"))
        return response({ ...page(), nextPage: 2 });
      detailReads++;
      if (detailReads > 1)
        return new Promise<Response>((resolve) => {
          finishFresh = resolve;
        });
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
    await waitFor(() =>
      expect(
        view.client.getQueryState(prMonitorListKey(scope, "seed-a"))
          ?.fetchStatus,
      ).toBe("idle"),
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /load more/i })).toBeNull(),
    );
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
    const earlier = response(snapshot());
    passed = true;
    await act(async () => {
      finish(earlier);
    });
    await waitFor(() => expect(detailReads).toBe(2));
    expect(
      document
        .querySelector("[data-pr-monitor-reconciled-revision]")
        ?.getAttribute("data-pr-monitor-reconciled-revision"),
    ).not.toBe("while-reading-2");
    expect(
      within(screen.getByRole("region", { name: "CI lane" })).getByText(
        "Queued",
      ),
    ).toBeTruthy();
    await act(async () => {
      finishFresh(response(snapshot()));
    });
    await waitFor(() =>
      expect(
        within(screen.getByRole("region", { name: "CI lane" })).getByText(
          "Passed",
        ),
      ).toBeTruthy(),
    );
    expect(detailReads).toBe(2);
    await screen.findByRole("button", { name: /load more/i });
    await waitFor(() =>
      expect(
        document
          .querySelector("[data-pr-monitor-reconciled-revision]")
          ?.getAttribute("data-pr-monitor-reconciled-revision"),
      ).toBe("while-reading-2"),
    );
  });
  it.each([false, true])(
    "retains incomplete checks only on the same head (new head: %s)",
    async (newHead) => {
      passed = true;
      const view = setup({ initialNumber: 3 });
      const checks = await screen.findByRole("region", { name: "Checks" });
      expect(within(checks).getByText("Build")).toBeTruthy();
      await waitFor(() => expect(view.client.isFetching()).toBe(0));
      const complete = snapshot();
      const partial: PullRequestSnapshot = {
        ...complete,
        pullRequest: {
          ...complete.pullRequest,
          headSha: newHead ? "b".repeat(40) : complete.pullRequest.headSha,
        },
        checks: [],
        coverage: { ...complete.coverage, checks: "unavailable" },
        issues: [
          {
            section: "checks",
            code: "rate_limited",
            message: "Check observations are temporarily unavailable.",
            retryAt: new Date(Date.now() + 120_000).toISOString(),
          },
        ],
      };
      fetcher.mockImplementation(async (url: string) =>
        response(url.includes("/snapshot?") ? partial : page()),
      );
      fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
      await screen.findByRole("complementary", { name: "Incomplete data" });
      expect(Boolean(within(checks).queryByText("Build"))).toBe(!newHead);
      expect(
        within(screen.getByRole("region", { name: "CI lane" })).queryByText(
          "Passed",
        ),
      ).toBeNull();
    },
  );
  it.each([false, true])(
    "retains attempt and job history (truncated: %s)",
    async (truncated) => {
      const complete = snapshot();
      const run: PullRequestSnapshot["runs"][number] = {
        id: 50,
        workflowId: 6,
        attempt: 2,
        name: "Verify",
        headSha: complete.pullRequest.headSha,
        status: "completed",
        conclusion: "success",
        createdAt: now,
        startedAt: now,
        updatedAt: now,
        url: "https://github.com/fixture/sample/actions/runs/50",
        jobs: [
          {
            id: 92,
            name: "Saved matrix job",
            status: "completed",
            conclusion: "success",
            createdAt: now,
            startedAt: now,
            completedAt: now,
            url: null,
          },
        ],
      };
      let observation: PullRequestSnapshot = {
        ...complete,
        runs: [
          { ...run, attempt: 1, jobs: [] },
          run,
          { ...run, id: 51, jobs: [] },
        ],
      };
      fetcher.mockImplementation(async (url: string) =>
        response(url.includes("/snapshot?") ? observation : page()),
      );
      const view = setup({ initialNumber: 3 });
      await screen.findByText("Saved matrix job");
      await screen.findByRole("region", { name: "Workflow run 51 attempt 2" });
      await waitFor(() => expect(view.client.isFetching()).toBe(0));
      observation = {
        ...complete,
        runs: [{ ...run, jobs: [] }],
        coverage: {
          ...complete.coverage,
          jobs: "partial",
          workflows: truncated ? "partial" : "complete",
        },
        issues: [
          ...(truncated
            ? [
                {
                  section: "workflows",
                  code: "truncated",
                  message: "Workflow list truncated.",
                  retryAt: null,
                } as const,
              ]
            : []),
          {
            section: "workflows",
            code: "offline",
            message: "An earlier attempt could not be read.",
            retryAt: null,
          },
        ],
      };
      fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
      await screen.findByRole("complementary", { name: "Incomplete data" });
      expect(screen.getByText("Saved matrix job")).toBeTruthy();
      expect(
        screen.getByRole("region", { name: "Workflow run 50 attempt 1" }),
      ).toBeTruthy();
      expect(
        screen.queryByRole("region", { name: "Workflow run 51 attempt 2" }),
      ).toBeNull();
      await waitFor(() => expect(view.client.isFetching()).toBe(0));
      observation = complete;
      fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
      await waitFor(() =>
        expect(screen.queryByText("Saved matrix job")).toBeNull(),
      );
    },
  );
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
                      section: "head",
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
  it("keeps an empty authorized list distinct from a missing selected pull request", async () => {
    fetcher.mockImplementation(async (url: string) =>
      url.includes("/snapshot?")
        ? new Response(
            JSON.stringify({
              scope,
              result: {
                ok: false,
                error: { kind: "not_found", message: "", retryAt: null },
              },
            }),
          )
        : response({ ...page(), items: [] }),
    );
    setup({
      initialNumber: 999,
      initialPage: { ok: true, value: { ...page(), items: [] } },
    });
    await screen.findByText(
      /This pull request or repository is no longer available/,
    );
    expect(
      screen.getByText("No open pull requests in this repository."),
    ).toBeTruthy();
    expect(screen.queryByText("Pull requests could not be loaded.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reload access" })).toBeNull();
  });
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
    setup({ initialPage: { ok: true, value: { ...page(), nextPage: 2 } } });
    expect(screen.getByRole("button", { name: /load more/i })).toBeTruthy();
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
    expect(screen.queryByRole("button", { name: /load more/i })).toBeNull();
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
  it("preserves partial-snapshot cooldowns across repository changes without blocking another repository", async () => {
    const deadline = new Date(Date.now() + 300_000).toISOString();
    const shorterDeadline = new Date(Date.now() + 10_000).toISOString();
    fetcher.mockImplementation(async (url: string) => {
      const request = new URL(url, window.location.origin);
      if (
        request.pathname.endsWith("/snapshot") &&
        request.searchParams.get("repositoryId") === scope.repositoryId
      )
        return response({
          ...snapshot(),
          coverage: { ...snapshot().coverage, jobs: "partial" },
          issues: [shorterDeadline, deadline].map((retryAt) => ({
            section: "workflows",
            code: "rate_limited",
            message: "GitHub rate limit reached. Wait before refreshing.",
            retryAt,
          })),
        });
      return repositoryResponse(url);
    });
    const view = setup({ repositories, initialNumber: 3 });
    await screen.findByRole("complementary", { name: "Incomplete data" });
    await waitFor(() => expect(view.client.isFetching()).toBe(0));
    const repositoryReads = () =>
      fetcher.mock.calls.filter(
        ([url]) =>
          new URL(String(url), window.location.origin).searchParams.get(
            "repositoryId",
          ) === scope.repositoryId,
      ).length;
    const before = repositoryReads();
    await chooseRepository("fixture/other");
    fireEvent.click(
      await screen.findByRole("button", { name: /Open pull request #4:/ }),
    );
    await screen.findByRole("region", { name: "Timeline for pull request #4" });
    expect(
      screen.getByRole("button", { name: "Refresh" }).hasAttribute("disabled"),
    ).toBe(false);
    const clock = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse(now) + 31_000);
    try {
      await chooseRepository("fixture/sample");
      fireEvent.click(
        await screen.findByRole("button", { name: /Open pull request #3:/ }),
      );
      await screen.findByRole("region", {
        name: "Timeline for pull request #3",
      });
      act(() =>
        FixtureEvents.instances.at(-1)!.emit("invalidate", {
          revision: "returned-during-limit",
        }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 180));
      });
      expect(repositoryReads()).toBe(before);
      expect(
        screen
          .getByRole("button", { name: "Refresh" })
          .hasAttribute("disabled"),
      ).toBe(true);

      fetcher.mockImplementation(async (url: string) =>
        repositoryResponse(url),
      );
      clock.mockReturnValue(Date.parse(deadline) + 1);
      act(() =>
        FixtureEvents.instances.at(-1)!.emit("invalidate", {
          revision: "after-repository-limit",
        }),
      );
      await waitFor(() => expect(repositoryReads()).toBeGreaterThan(before));
      await waitFor(() => expect(view.client.isFetching()).toBe(0));
      expect(
        screen
          .getByRole("button", { name: "Refresh" })
          .hasAttribute("disabled"),
      ).toBe(false);
    } finally {
      clock.mockRestore();
    }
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
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 180));
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Reload access" })).toBeNull();
    expect(resumed.closed).toBe(false);
    act(() => resumed.emit("open"));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    view.unmount();
    expect(resumed.closed).toBe(true);
  });
});
