// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePrMonitorEvents } from "./use-pr-monitor-events";

class FixtureEvents extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: FixtureEvents[] = [];
  readyState = FixtureEvents.CONNECTING;
  constructor(readonly url: string) {
    super();
    FixtureEvents.instances.push(this);
  }
  close() {
    this.readyState = FixtureEvents.CLOSED;
  }
  emit(name: string) {
    this.dispatchEvent(new Event(name));
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  FixtureEvents.instances = [];
  vi.stubGlobal("EventSource", FixtureEvents);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 204 })),
  );
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: false,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  const invalidate = vi.fn(() => true);
  const denied = vi.fn();
  const view = renderHook(() =>
    usePrMonitorEvents(
      {
        actorId: "TEST-actor",
        workspaceId: "TEST-workspace",
        repositoryId: "TEST-repo",
      },
      true,
      invalidate,
      denied,
    ),
  );
  return { ...view, invalidate, denied };
}

it("replaces terminal CLOSED streams with bounded backoff and leaves native CONNECTING retries alone", () => {
  setup();
  const first = FixtureEvents.instances[0]!;
  act(() => {
    first.readyState = FixtureEvents.CLOSED;
    first.emit("error");
    vi.advanceTimersByTime(999);
  });
  expect(FixtureEvents.instances).toHaveLength(1);
  act(() => vi.advanceTimersByTime(1));
  expect(FixtureEvents.instances).toHaveLength(2);
  const second = FixtureEvents.instances[1]!;
  act(() => {
    second.readyState = FixtureEvents.CLOSED;
    second.emit("error");
    vi.advanceTimersByTime(1999);
  });
  expect(FixtureEvents.instances).toHaveLength(2);
  act(() => vi.advanceTimersByTime(1));
  expect(FixtureEvents.instances).toHaveLength(3);
  act(() => {
    FixtureEvents.instances[2]!.emit("error");
    vi.advanceTimersByTime(60_000);
  });
  expect(FixtureEvents.instances).toHaveLength(3);
});

it("cancels the pending terminal reconnect and reconciliation when unmounted", () => {
  const view = setup();
  act(() => {
    FixtureEvents.instances[0]!.readyState = FixtureEvents.CLOSED;
    FixtureEvents.instances[0]!.emit("error");
  });
  view.unmount();
  act(() => vi.advanceTimersByTime(60_000));
  expect(FixtureEvents.instances).toHaveLength(1);
  expect(view.invalidate).not.toHaveBeenCalled();
});

it("closes on denial and ignores later transport errors without reconnecting", () => {
  const view = setup();
  const source = FixtureEvents.instances[0]!;
  act(() => {
    source.emit("denied");
    source.emit("error");
    vi.advanceTimersByTime(60_000);
  });
  expect(source.readyState).toBe(FixtureEvents.CLOSED);
  expect(FixtureEvents.instances).toHaveLength(1);
  expect(view.denied).toHaveBeenCalledOnce();
  expect(view.invalidate).not.toHaveBeenCalled();
});

it("does not acknowledge a skipped reconciliation", async () => {
  const view = setup();
  view.invalidate.mockReturnValueOnce(false);
  const source = FixtureEvents.instances[0]!;
  await act(async () => {
    source.dispatchEvent(
      new MessageEvent("invalidate", {
        data: JSON.stringify({ revision: "skipped" }),
      }),
    );
    await vi.advanceTimersByTimeAsync(120);
  });
  expect(view.result.current.reconciledRevision).toBeNull();
  await act(async () => {
    source.dispatchEvent(
      new MessageEvent("invalidate", {
        data: JSON.stringify({ revision: "read" }),
      }),
    );
    await vi.advanceTimersByTimeAsync(120);
  });
  expect(view.result.current.reconciledRevision).toBe("read");
});

it("does not acknowledge a synchronous reconciliation failure and recovers", async () => {
  const view = setup();
  view.invalidate.mockImplementationOnce(() => {
    throw new Error("TEST reconciliation failure");
  });
  const source = FixtureEvents.instances[0]!;
  await act(async () => {
    source.dispatchEvent(
      new MessageEvent("invalidate", {
        data: JSON.stringify({ revision: "failed" }),
      }),
    );
    await vi.advanceTimersByTimeAsync(120);
  });
  expect(view.result.current.reconciledRevision).toBeNull();
  await act(async () => {
    source.dispatchEvent(
      new MessageEvent("invalidate", {
        data: JSON.stringify({ revision: "recovered" }),
      }),
    );
    await vi.advanceTimersByTimeAsync(120);
  });
  expect(view.result.current.reconciledRevision).toBe("recovered");
});

it.each([401, 403])(
  "revokes a still-open stream on fresh session denial %i without a provider reconciliation",
  async (status) => {
    const view = setup();
    const source = FixtureEvents.instances[0]!;
    const probe = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal("fetch", probe);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_999);
    });
    expect(probe).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(probe).toHaveBeenCalledOnce();
    expect(probe).toHaveBeenCalledWith(
      source.url,
      expect.objectContaining({
        method: "HEAD",
        credentials: "same-origin",
        cache: "no-store",
      }),
    );
    expect(view.denied).toHaveBeenCalledOnce();
    expect(view.invalidate).not.toHaveBeenCalled();
    expect(source.readyState).toBe(FixtureEvents.CLOSED);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(probe).toHaveBeenCalledOnce();
  },
);

it.each([401, 403])(
  "revokes access during terminal SSE reconnect backoff on fresh session denial %i",
  async (status) => {
    const view = setup();
    view.invalidate.mockReturnValue(false);
    const probe = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal("fetch", probe);
    act(() => {
      const first = FixtureEvents.instances[0]!;
      first.readyState = FixtureEvents.CLOSED;
      first.emit("error");
      vi.advanceTimersByTime(1_000);
      const second = FixtureEvents.instances[1]!;
      second.readyState = FixtureEvents.CLOSED;
      second.emit("error");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999);
    });
    expect(probe).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(probe).toHaveBeenCalledOnce();
    expect(view.denied).toHaveBeenCalledOnce();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(FixtureEvents.instances).toHaveLength(2);
    expect(probe).toHaveBeenCalledOnce();
  },
);

it("ignores a late denial from a replaced stream and aborts its probe", async () => {
  const view = setup();
  let complete!: (response: Response) => void;
  const probe = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(
    () =>
      new Promise<Response>((resolve) => {
        complete = resolve;
      }),
  );
  vi.stubGlobal("fetch", probe);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10_000);
  });
  const signal = probe.mock.calls[0]![1].signal;
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(signal?.aborted).toBe(true);
  await act(async () => complete(new Response(null, { status: 403 })));
  expect(view.denied).not.toHaveBeenCalled();
  expect(FixtureEvents.instances).toHaveLength(2);
});
