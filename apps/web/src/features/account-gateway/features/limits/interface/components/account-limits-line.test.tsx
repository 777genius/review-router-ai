// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { AccountLimitsLine } from "./account-limits-line";
import {
  accountLimitsKey,
  extractAccountLimits,
} from "../../application/account-limits-query";
import type { AccountLimitsRefresh } from "../../application/account-limits-request";
import {
  AccountDiagnosisError,
  type AccountLimitsView,
} from "../../../../public";

// The parent supplies the Server Action transport; a failed transport reaches
// the line as a closed network diagnosis.
const refreshLimits = vi.fn<AccountLimitsRefresh>();
const transportFailure = () =>
  new AccountDiagnosisError({ code: "unavailable", source: "network" });

const now = "2026-10-22T10:00:00.000Z";
function snapshot(): AccountLimitsView {
  return {
    status: "snapshot",
    fetchedAt: now,
    displayToken: "generation-a",
    refreshAvailable: false,
    scope: "subscription",
    windows: [
      {
        label: "5h",
        durationSeconds: 18000,
        usedPercent: 37.5,
        remainingPercent: 62.5,
        progressPercent: 37.5,
        observedAt: now,
        resetAt: "2026-10-22T10:01:00.000Z",
        stale: false,
        reason: null,
      },
    ],
  };
}
const clients: QueryClient[] = [];
function fixture(
  initialData: AccountLimitsView = snapshot(),
  scope = "viewer-a",
) {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity } },
  });
  clients.push(client);
  const props = {
    scope,
    context: "personal-viewer.signature",
    connectionId: "account",
    client,
    initialData,
    refresh: refreshLimits,
  };
  return { client, props };
}
afterEach(() => {
  cleanup();
  for (const client of clients) client.clear();
  clients.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.mocked(refreshLimits).mockReset();
});

test("loads a new connection's supported quota once without running a model", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  vi.mocked(refreshLimits).mockResolvedValue({
    status: "ok",
    value: { ...snapshot(), refreshAvailable: true },
  });
  const { props } = fixture({
    status: "unknown",
    reason: "missing_snapshot",
    fetchedAt: now,
    displayToken: "generation-a",
    refreshAvailable: true,
  });
  render(<AccountLimitsLine {...props} />);
  expect(
    (await screen.findByRole("progressbar")).getAttribute("aria-valuenow"),
  ).toBe("62.5");
  expect(refreshLimits).toHaveBeenCalledExactlyOnceWith({
    context: props.context,
    connectionId: props.connectionId,
  });
  expect(fetch).not.toHaveBeenCalled();
});

function outdatedSnapshot(refreshAvailable: boolean): AccountLimitsView {
  const value = snapshot();
  if (value.status !== "snapshot") throw new Error();
  return {
    ...value,
    refreshAvailable,
    windows: [
      {
        ...value.windows[0]!,
        usedPercent: 100,
        remainingPercent: 0,
        progressPercent: 100,
        observedAt: "2026-10-22T09:40:00.000Z",
        resetAt: "2026-10-22T09:50:00.000Z",
        stale: true,
        reason: "reset_elapsed",
      },
    ],
  };
}

test("opening outdated refreshable limits fetches them once without running a model", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  vi.mocked(refreshLimits).mockResolvedValue({
    status: "ok",
    value: {
      ...snapshot(),
      fetchedAt: "2026-10-22T10:00:05.000Z",
      refreshAvailable: true,
    },
  });
  const { props } = fixture(outdatedSnapshot(true));
  const opened = { ...props, connectionId: "outdated-success" };
  const { unmount } = render(<AccountLimitsLine {...opened} />);
  await waitFor(() =>
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
      "62.5",
    ),
  );
  expect(screen.queryByText(/^as of /)).toBeNull();
  expect(refreshLimits).toHaveBeenCalledExactlyOnceWith({
    context: props.context,
    connectionId: opened.connectionId,
  });
  expect(fetch).not.toHaveBeenCalled();
  // Reopening keeps the refreshed limits and does not probe again.
  unmount();
  render(<AccountLimitsLine {...opened} />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(screen.queryByText(/^as of /)).toBeNull();
  expect(refreshLimits).toHaveBeenCalledTimes(1);
});

test("a failed refresh on open keeps the saved limits and is not retried on reopen", async () => {
  vi.mocked(refreshLimits).mockRejectedValue(transportFailure());
  const { props } = fixture(outdatedSnapshot(true));
  const opened = { ...props, connectionId: "outdated-failure" };
  const { unmount } = render(<AccountLimitsLine {...opened} />);
  expect(
    await screen.findByText(/service is temporarily unavailable/),
  ).toBeTruthy();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
    "0",
  );
  expect(screen.getByText("as of 20m ago")).toBeTruthy();
  unmount();
  render(<AccountLimitsLine {...opened} />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(screen.getByText("as of 20m ago")).toBeTruthy();
  expect(refreshLimits).toHaveBeenCalledTimes(1);
});

test("a refresh that returns no newer limits says so beside the old observation age", async () => {
  // The source answered, but with the same past-reset observation.
  vi.mocked(refreshLimits).mockResolvedValue({
    status: "ok",
    value: { ...outdatedSnapshot(true), fetchedAt: "2026-10-22T10:00:05.000Z" },
  });
  const { props } = fixture(outdatedSnapshot(true));
  render(<AccountLimitsLine {...props} connectionId="outdated-unchanged" />);
  expect(
    await screen.findByText(/Refresh returned no newer limits/),
  ).toBeTruthy();
  expect(screen.getByText("as of 20m ago")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Refresh limits" })).toBeTruthy();
  expect(refreshLimits).toHaveBeenCalledTimes(1);
});

test("a refresh with a newer observation never claims nothing changed, even if a reset already passed", async () => {
  const stillPastReset = outdatedSnapshot(true);
  if (stillPastReset.status !== "snapshot") throw new Error("fixture");
  vi.mocked(refreshLimits).mockResolvedValue({
    status: "ok",
    value: {
      ...stillPastReset,
      fetchedAt: "2026-10-22T10:00:05.000Z",
      windows: [
        {
          ...stillPastReset.windows[0]!,
          observedAt: "2026-10-22T10:00:04.000Z",
        },
      ],
    },
  });
  const { props } = fixture(outdatedSnapshot(true));
  render(<AccountLimitsLine {...props} connectionId="outdated-newer" />);
  await waitFor(() => expect(refreshLimits).toHaveBeenCalledTimes(1));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(screen.queryByText(/Refresh returned no newer limits/)).toBeNull();
});

test("outdated limits without refresh capability stay cached-only on open", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const { props } = fixture(outdatedSnapshot(false));
  render(<AccountLimitsLine {...props} connectionId="outdated-cached" />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(screen.getByText("Reset pending")).toBeTruthy();
  expect(screen.getByText("as of 20m ago")).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Reload saved limits" }),
  ).toBeTruthy();
  expect(refreshLimits).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

test("a failed explicit refresh keeps the old observation and does not retry", async () => {
  vi.mocked(refreshLimits).mockRejectedValue(transportFailure());
  const { props } = fixture({ ...snapshot(), refreshAvailable: true });
  render(<AccountLimitsLine {...props} />);
  expect(refreshLimits).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Refresh limits" }));
  expect(
    await screen.findByText(/service is temporarily unavailable/),
  ).toBeTruthy();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
    "62.5",
  );
  expect(refreshLimits).toHaveBeenCalledTimes(1);
});

test.each(["automatic", "manual"] as const)(
  "does not disclose an unexpected %s refresh error in the limits UI",
  async (mode) => {
    vi.mocked(refreshLimits).mockRejectedValue(
      new Error("private provider details"),
    );
    const { props } = fixture(
      mode === "automatic"
        ? outdatedSnapshot(true)
        : { ...snapshot(), refreshAvailable: true },
    );
    render(<AccountLimitsLine {...props} connectionId={`raw-${mode}`} />);
    if (mode === "manual") {
      expect(refreshLimits).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Refresh limits" }));
    }

    expect(
      await screen.findByText(/The request could not be completed/),
    ).toBeTruthy();
    expect(screen.getByText(/Saved observations are unchanged/)).toBeTruthy();
    expect(screen.queryByText(/private provider details/)).toBeNull();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
      mode === "automatic" ? "0" : "62.5",
    );
    expect(refreshLimits).toHaveBeenCalledTimes(1);
  },
);

test.each(["new-generation", "newer-observation"])(
  "a late quota refresh cannot replace a %s",
  async (change) => {
    let finish!: (value: Awaited<ReturnType<typeof refreshLimits>>) => void;
    vi.mocked(refreshLimits).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { client, props } = fixture({
      ...snapshot(),
      refreshAvailable: true,
    });
    render(<AccountLimitsLine {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Refresh limits" }));
    await waitFor(() => expect(refreshLimits).toHaveBeenCalledTimes(1));
    const current = {
      ...snapshot(),
      fetchedAt: "2026-10-22T10:02:00.000Z",
      displayToken:
        change === "new-generation" ? "generation-b" : "generation-a",
      refreshAvailable: true,
    };
    await act(async () => {
      client.setQueryData(accountLimitsKey(props.scope, props.connectionId), {
        status: "ok",
        value: current,
      });
      finish({
        status: "ok",
        value: { ...snapshot(), refreshAvailable: true },
      });
      await Promise.resolve();
    });
    expect(
      client.getQueryData(accountLimitsKey(props.scope, props.connectionId)),
    ).toEqual({ status: "ok", value: current });
  },
);

test("SSR includes observed usage and UTC timestamps without reading the network", () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const { props } = fixture();
  const html = renderToString(<AccountLimitsLine {...props} />);
  expect(html).toContain("62.5% left");
  expect(html).toContain("37.5% used");
  expect(html).toContain("2026-10-22 10:00:00 UTC+00:00");
  expect(html).toContain('aria-label="5h remaining"');
  expect(html).toContain('aria-valuenow="62.5"');
  expect(fetch).not.toHaveBeenCalled();
  // The age is computed from the read time, so SSR and hydration agree.
  const old = renderToString(
    <AccountLimitsLine {...fixture(outdatedSnapshot(false)).props} />,
  );
  expect(old).toContain("as of 20m ago");
  expect(old).not.toContain("Outdated");
});

test("summarizes at most two known plan windows and keeps monthly/rate observations in Details", () => {
  const value = snapshot();
  if (value.status !== "snapshot") throw new Error();
  const base = value.windows[0]!;
  const { props } = fixture({
    ...value,
    windows: [
      {
        ...base,
        label: "Request rate",
        dimension: "rate_limit",
        unit: "requests",
      },
      { ...base, label: "5h", dimension: "plan_quota", unit: "credits" },
      { ...base, label: "Week", dimension: "plan_quota", unit: "credits" },
      {
        ...base,
        label: "Month",
        dimension: "plan_quota",
        unit: "credits",
        usedPercent: null,
        remainingPercent: null,
        progressPercent: null,
      },
    ],
  });
  render(<AccountLimitsLine {...props} />);
  expect(screen.getAllByRole("progressbar")).toHaveLength(2);
  expect(
    screen.getByRole("progressbar", { name: "5h remaining" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("progressbar", { name: "Week remaining" }),
  ).toBeTruthy();
  expect(
    screen.queryByRole("progressbar", { name: "Request rate remaining" }),
  ).toBeNull();
  expect(screen.queryByText("Remaining unknown")).toBeNull();
  const details = screen.getByText("Details").closest("details")!;
  expect(details.textContent).toContain("Month");
  expect(details.textContent).toContain("Used unknown");
  expect(details.textContent).toContain("Rate limit · requests");
  expect(details.textContent).toContain("Plan quota · credits");
});

test("shows a provider billing reset even when the remaining quota was not reported", () => {
  const value = snapshot();
  if (value.status !== "snapshot") throw new Error();
  const { props } = fixture({
    ...value,
    windows: [
      {
        ...value.windows[0]!,
        label: "Month",
        dimension: "plan_quota",
        unit: "unknown",
        usedPercent: null,
        remainingPercent: null,
        progressPercent: null,
        resetAt: "2026-10-22T12:15:00.000Z",
      },
    ],
  });
  render(<AccountLimitsLine {...props} />);
  expect(
    screen.getByText("Remaining not reported").closest("details"),
  ).toBeNull();
  expect(screen.getByText("Resets in 2h 15m").closest("details")).toBeNull();
  expect(screen.queryByRole("progressbar")).toBeNull();
});

test("remaining and reset stay in the compact summary, with saved observations in Details", () => {
  const value = snapshot();
  if (value.status !== "snapshot") throw new Error();
  const { props } = fixture({
    ...value,
    windows: [{ ...value.windows[0]!, resetAt: "2026-10-22T12:15:00.000Z" }],
  });
  render(<AccountLimitsLine {...props} />);
  const details = screen.getByText("Details").closest("details");
  expect(details?.open).toBe(false);
  expect(screen.getByText("62.5% left").closest("details")).toBeNull();
  expect(screen.getByText("Resets in 2h 15m").closest("details")).toBeNull();
  expect(
    screen.getByRole("progressbar", { name: "5h remaining" }),
  ).toBeTruthy();
  const reload = screen.getByRole("button", { name: "Reload saved limits" });
  expect(reload.getAttribute("title")).toContain(
    "Does not contact the provider",
  );
  fireEvent.click(screen.getByText("Details"));
  expect(details?.open).toBe(true);
  expect(screen.getByText(/37.5% used/)).toBeTruthy();
  expect(screen.getByText(/^As of:/)).toBeTruthy();
  expect(screen.getByText(/shared across all activity/)).toBeTruthy();
  expect(
    screen.getByText(
      "Ready describes the connection, not its remaining quota.",
    ),
  ).toBeTruthy();
});

test("over-limit observations keep reported usage while showing no remaining quota", () => {
  const value = snapshot();
  if (value.status !== "snapshot") throw new Error();
  const { props } = fixture({
    ...value,
    windows: [
      {
        ...value.windows[0]!,
        usedPercent: 127.5,
        remainingPercent: 0,
        progressPercent: 100,
      },
    ],
  });
  render(<AccountLimitsLine {...props} />);
  expect(screen.getByText("0% left")).toBeTruthy();
  const progress = screen.getByRole("progressbar", { name: "5h remaining" });
  expect(progress.getAttribute("aria-valuenow")).toBe("0");
  expect(progress.getAttribute("aria-valuetext")).toBe(
    "0% remaining; 127.5% used",
  );
  fireEvent.click(screen.getByText("Details"));
  expect(screen.getByText(/127.5% used/)).toBeTruthy();
});

test.each([false, true])(
  "a passed reset says Reset pending without an age, zeroing usage or fetching on mount/focus (refresh available: %s)",
  async (refreshAvailable) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2040-01-01T00:00:00Z"));
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { props } = fixture({ ...snapshot(), refreshAvailable });
    render(<AccountLimitsLine {...props} />);
    expect(screen.queryByText(/^as of /)).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    fireEvent.focus(window);
    expect(screen.getByText("Reset pending")).toBeTruthy();
    // A passed reset alone is said by "Reset pending", not by an age.
    expect(screen.queryByText(/^as of /)).toBeNull();
    expect(screen.getByText("62.5% left")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuetext")).toBe(
      "62.5% remaining; 37.5% used",
    );
    expect(fetch).not.toHaveBeenCalled();
    // Limits that age while the card stays open are never polled.
    expect(refreshLimits).not.toHaveBeenCalled();
  },
);

test("observation age shows from five minutes, as quiet text rather than a badge", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  const value = snapshot();
  if (value.status !== "snapshot") throw new Error();
  const { props } = fixture({
    ...value,
    windows: [{ ...value.windows[0]!, resetAt: null }],
  });
  render(<AccountLimitsLine {...props} />);
  await act(async () => {
    vi.advanceTimersByTime(299_000);
  });
  expect(screen.queryByText(/^as of /)).toBeNull();
  await act(async () => {
    vi.advanceTimersByTime(1_000);
  });
  expect(screen.getByText("as of 5m ago")).toBeTruthy();
  expect(screen.queryByText("Outdated")).toBeNull();
});

test("unknown, unsupported, restricted and partial windows never imply free quota", () => {
  const { props } = fixture();
  const { rerender } = render(
    <AccountLimitsLine
      {...props}
      initialData={{
        ...snapshot(),
        status: "unknown",
        reason: "missing_snapshot",
      }}
    />,
  );
  expect(screen.getByText("No limits saved yet")).toBeTruthy();
  expect(screen.queryByRole("progressbar")).toBeNull();
  // Changing account identity gives each state its own query, as real rows do.
  rerender(
    <AccountLimitsLine
      {...props}
      connectionId="unsupported"
      initialData={{
        ...snapshot(),
        status: "unsupported",
        reason: "unsupported_profile",
      }}
    />,
  );
  expect(screen.getByText("Limits not supported")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
  rerender(
    <AccountLimitsLine
      {...props}
      connectionId="unavailable"
      initialData={{
        ...snapshot(),
        status: "unavailable",
        reason: "source_unavailable",
      }}
    />,
  );
  expect(screen.queryByText("Limits source unavailable")).toBeNull();
  expect(screen.getByLabelText("Account limits").textContent).toBe("");
  expect(
    screen.getByRole("button", { name: "Reload saved limits" }),
  ).toBeTruthy();
  expect(screen.queryByRole("progressbar")).toBeNull();
  rerender(
    <AccountLimitsLine
      {...props}
      connectionId="restricted"
      initialData={{
        ...snapshot(),
        status: "restricted",
        reason: "owner_only",
      }}
    />,
  );
  expect(screen.getByText(/visible to the owner/)).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
  const partial = snapshot();
  if (partial.status !== "snapshot") throw new Error();
  rerender(
    <AccountLimitsLine
      {...props}
      connectionId="partial"
      initialData={{
        ...partial,
        windows: [
          {
            ...partial.windows[0]!,
            usedPercent: null,
            remainingPercent: null,
            progressPercent: null,
            observedAt: null,
          },
        ],
      }}
    />,
  );
  expect(screen.getByText("Remaining unknown")).toBeTruthy();
  expect(screen.getByText(/Used unknown/)).toBeTruthy();
  expect(screen.getByText("As of: unknown")).toBeTruthy();
  expect(screen.getByText("as of unknown time")).toBeTruthy();
  expect(screen.queryByRole("progressbar")).toBeNull();
});

test.each(["denied", "invalid"] as const)(
  "only explicit saved read fetches, preserves observation on failure, and %s masks figures without an ownership claim",
  async (status) => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status }),
      });
    vi.stubGlobal("fetch", fetch);
    const { props } = fixture();
    render(<AccountLimitsLine {...props} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Reload saved limits" }),
    );
    expect(
      await screen.findByText("Could not reload saved limits."),
    ).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
      "62.5",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Reload saved limits" }),
    );
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
    expect(screen.queryByText(/visible to the owner/)).toBeNull();
    expect(screen.queryByLabelText("Account limits")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
  },
);

test("scope switch aborts an old read and removes its cached figures", async () => {
  let signal: AbortSignal | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn((_url, options) => {
      signal = options.signal;
      return new Promise(() => {});
    }),
  );
  const { props, client } = fixture();
  const { rerender } = render(<AccountLimitsLine {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Reload saved limits" }));
  rerender(
    <AccountLimitsLine
      {...props}
      scope="viewer-b"
      initialData={{
        ...snapshot(),
        status: "restricted",
        reason: "owner_only",
      }}
    />,
  );
  await act(async () => {
    await Promise.resolve();
  });
  expect(signal?.aborted).toBe(true);
  expect(
    client.getQueryData(accountLimitsKey("viewer-a", "account")),
  ).toBeUndefined();
  expect(screen.queryByRole("progressbar")).toBeNull();
});

test("inventory transfers the SSR projection to one account cache", () => {
  const { client } = fixture();
  const result = extractAccountLimits(client, "viewer-a", {
    status: "ok",
    value: {
      accounts: [
        {
          connectionId: "account",
          label: "Account",
          profileId: "codex",
          profileLabel: "Codex",
          state: "active",
          gatewayRevision: 1,
          mirrorRevision: 1,
          binding: null,
          limits: snapshot(),
        },
      ],
    },
  });
  if (result.status !== "ok") throw new Error();
  expect(result.value.accounts[0]).not.toHaveProperty("limits");
  expect(client.getQueryData(accountLimitsKey("viewer-a", "account"))).toEqual({
    status: "ok",
    value: snapshot(),
  });
});

test("two rapid saved-read clicks share one request", async () => {
  const fetch = vi.fn(() => new Promise(() => {}));
  vi.stubGlobal("fetch", fetch);
  const { props } = fixture();
  render(<AccountLimitsLine {...props} />);
  const button = screen.getByRole("button", { name: "Reload saved limits" });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(fetch).toHaveBeenCalledTimes(1);
  await waitFor(() => {
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });
});

test("a new authenticated bootstrap token hides old figures before hydration effects", () => {
  const { props, client } = fixture();
  client.setQueryData(accountLimitsKey(props.scope, props.connectionId), {
    status: "ok",
    value: snapshot(),
  });
  const html = renderToString(
    <AccountLimitsLine
      {...props}
      expectedDisplayToken="restricted"
      expectedStatus="restricted"
    />,
  );
  expect(html).toContain("Limits visible to the owner only");
  expect(html).not.toContain("37.5");
  expect(html).not.toContain("progressbar");
  expect(html).not.toContain("Reload saved limits");
  const unavailable = renderToString(
    <AccountLimitsLine
      {...props}
      expectedDisplayToken="unavailable"
      expectedStatus="unavailable"
    />,
  );
  expect(unavailable).not.toContain("62.5");
  expect(unavailable).not.toContain("progressbar");
  expect(unavailable).not.toContain("visible to the owner");
  expect(unavailable).not.toContain("No limits saved yet");
});

test("an authenticated client observation newer than SSR crosses the bootstrap token gate", () => {
  const { props, client } = fixture();
  const value = {
    ...snapshot(),
    displayToken: "generation-b",
    fetchedAt: "2026-10-22T10:02:00.000Z",
  };
  client.setQueryData(accountLimitsKey(props.scope, props.connectionId), {
    status: "ok",
    value,
  });
  const html = renderToString(
    <AccountLimitsLine
      {...props}
      expectedDisplayToken="generation-a"
      expectedFetchedAt={now}
      expectedStatus="snapshot"
    />,
  );
  expect(html).toContain("62.5% left");
  expect(html).toContain("37.5% used");
  expect(html).toContain("progressbar");
});

test("shows a closed provider retry diagnosis without replacing the stale quota", async () => {
  vi.mocked(refreshLimits).mockResolvedValue({
    status: "unavailable",
    diagnosis: {
      code: "rate_limited",
      source: "provider",
      httpStatus: 429,
      retryAt: "2026-11-05T12:05:00.000Z",
    },
  });
  const { props } = fixture({ ...snapshot(), refreshAvailable: true });
  render(<AccountLimitsLine {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Refresh limits" }));
  expect(
    await screen.findByText(/Requests are temporarily limited/),
  ).toBeTruthy();
  expect(screen.getByText(/2026-11-05 12:05:00 UTC/)).toBeTruthy();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
    "62.5",
  );
  expect(refreshLimits).toHaveBeenCalledTimes(1);
});
