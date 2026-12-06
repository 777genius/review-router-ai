import { describe, expect, it } from "vitest";
import { createPrMonitorEventStream } from "../adapters/event-stream";
import { PrMonitorAccessError } from "../adapters/errors";

describe("PR Monitor scoped event stream", () => {
  it("pushes initial/revised invalidation and closes on fresh authorization revocation", async () => {
    let revision: string | null = null;
    let allowed = true;
    const stream = createPrMonitorEventStream({
      authorize: async () => {
        if (!allowed) throw new PrMonitorAccessError(403);
      },
      readRevision: async () => revision,
      signal: new AbortController().signal,
      intervalMs: 5,
      maxDurationMs: 500,
    }).getReader();
    const decoder = new TextDecoder();
    expect(decoder.decode((await stream.read()).value)).toContain(
      '"revision":"initial"',
    );
    revision = "changed:delivery-2";
    expect(decoder.decode((await stream.read()).value)).toContain(
      '"revision":"changed:delivery-2"',
    );
    allowed = false;
    expect(decoder.decode((await stream.read()).value)).toContain(
      "event: denied",
    );
    expect((await stream.read()).done).toBe(true);
  });

  it("rechecks scope after reading the cursor so a race cannot publish an invalidation", async () => {
    let allowed = true;
    let authorizations = 0;
    const stream = createPrMonitorEventStream({
      authorize: async () => {
        authorizations++;
        if (!allowed) throw new PrMonitorAccessError(403);
      },
      readRevision: async () => {
        allowed = false;
        return "wrong-scope";
      },
      signal: new AbortController().signal,
      intervalMs: 5,
    }).getReader();
    const output = new TextDecoder().decode((await stream.read()).value);
    expect(output).toContain("event: denied");
    expect(output).not.toContain("wrong-scope");
    expect(authorizations).toBe(1);
    expect((await stream.read()).done).toBe(true);
  });

  it.each(["authorization", "cursor"])(
    "stops following operations when the client disconnects during %s",
    async (pendingOperation) => {
      let release!: () => void;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      let entered!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      let authorizations = 0;
      let reads = 0;
      const stream = createPrMonitorEventStream({
        authorize: async () => {
          authorizations++;
          if (pendingOperation === "authorization") {
            entered();
            await pending;
          }
        },
        readRevision: async () => {
          reads++;
          if (pendingOperation === "cursor") {
            entered();
            await pending;
          }
          return "after-disconnect";
        },
        signal: new AbortController().signal,
      }).getReader();
      await started;
      await stream.cancel();
      release();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(authorizations).toBe(pendingOperation === "authorization" ? 1 : 0);
      expect(reads).toBe(1);
      expect((await stream.read()).done).toBe(true);
    },
  );

  it("closes at the deadline even while a cursor read is pending", async () => {
    let release!: (value: string) => void;
    const pending = new Promise<string>((resolve) => {
      release = resolve;
    });
    let authorizations = 0;
    let cursorSignal: AbortSignal | undefined;
    const stream = createPrMonitorEventStream({
      authorize: async () => {
        authorizations++;
      },
      readRevision: (signal) => {
        cursorSignal = signal;
        return pending;
      },
      signal: new AbortController().signal,
      maxDurationMs: 20,
    }).getReader();
    expect((await stream.read()).done).toBe(true);
    expect(cursorSignal?.aborted).toBe(true);
    release("too-late");
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(authorizations).toBe(0);
  });

  it("stops work when the client disconnects and never exposes a thrown provider message", async () => {
    let reads = 0;
    const stream = createPrMonitorEventStream({
      authorize: async () => {},
      readRevision: async () => {
        reads++;
        return null;
      },
      signal: new AbortController().signal,
      intervalMs: 100,
    }).getReader();
    await stream.read();
    await stream.cancel();
    expect(reads).toBe(1);
    const failed = createPrMonitorEventStream({
      authorize: async () => {},
      readRevision: async () => {
        throw new Error("SECRET_PROVIDER_BODY");
      },
      signal: new AbortController().signal,
    }).getReader();
    const output = new TextDecoder().decode((await failed.read()).value);
    expect(output).toContain("event: unavailable");
    expect(output).not.toContain("SECRET_PROVIDER_BODY");
    expect((await failed.read()).done).toBe(true);
  });
});
