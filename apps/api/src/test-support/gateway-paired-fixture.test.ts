import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import { nativeGateway } from "./gateway-paired-fixture";

vi.mock("node:timers/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:timers/promises")>();
  return { ...actual, setTimeout: vi.fn(actual.setTimeout) };
});

async function prepared(options: Parameters<typeof nativeGateway>[0]) {
  const native = await nativeGateway(options);
  const profileId = "openrouter-openai-responses-apikey-v1";
  native.accounts.set("account-1", {
    accountRef: "account-1",
    ownerRef: "owner-1",
    profileId,
    displayName: "Fixture",
    metadataRevision: 1,
    authorizationEpoch: 7,
    state: "active",
  });
  const response = await fetch(`${native.origin}/internal/v1/run-access`, {
    method: "POST",
    headers: {
      authorization: "Bearer disposable-multi-control",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      operationId: "prepare-1",
      invocationRef: "invocation-1",
      attemptRef: "attempt-1",
      accountRefs: ["account-1"],
      subjectRef: "subject-1",
      policyRevision: 1,
      bindingRevision: 1,
      profileId,
      limits: {
        requests: 8,
        concurrency: 2,
        requestBytes: 8192,
        outputBytes: 16384,
        tokens: 256,
      },
      deadline: "2027-01-01T00:00:00.000Z",
    }),
  });
  expect(response.status).toBe(200);
  const wire = (await response.json()) as {
    bearer: string;
    admission: unknown;
    operation: { result: { executionRef: string } };
  };
  const execution = wire.operation.result.executionRef;
  const request = (requestRef: string) =>
    fetch(`${native.origin}/v1/executions/${execution}/requests`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${wire.bearer}`,
        "content-type": "application/json",
        "x-gateway-admission": JSON.stringify(wire.admission),
        "x-gateway-request-id": requestRef,
      },
      body: JSON.stringify({
        model: "openai/gpt-5.4-mini",
        input: "fixture",
        stream: true,
      }),
    });
  return { native, wire, execution, request };
}

describe("paired native fixture lifecycle", () => {
  it("retains distinct admission-time response IDs when requests finish out of order", async () => {
    const f = await prepared({ slowFirstRequestMs: 1, requestDelayMs: 1 });
    let releaseFirst!: () => void;
    const firstCompletion = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    // Hold the first admitted request until the second has actually completed.
    vi.mocked(delay).mockReturnValueOnce(firstCompletion);
    try {
      const first = await f.request("request-1");
      const second = await f.request("request-2");
      expect(await second.text()).toContain('"id":"response-2"');
      expect(f.native.requests.get("request-1")?.completed).toBe(false);
      expect(f.native.maxActive).toBe(2);
      releaseFirst();
      expect(await first.text()).toContain('"id":"response-1"');
    } finally {
      releaseFirst();
      await f.native.close();
      vi.mocked(delay).mockReset();
    }
  });

  it("aborts a slow stream, awaits its handler and releases active ownership without completing it", async () => {
    const f = await prepared({ slowFirstRequestMs: 60_000 });
    try {
      const response = await f.request("request-1");
      const reader = response.body!.getReader();
      expect(new TextDecoder().decode((await reader.read()).value)).toContain(
        "response.created",
      );
      const bodyEnd = reader.read().catch(() => null);
      await f.native.close();
      await bodyEnd;
      expect(f.native.executions.get(f.execution)?.active).toBe(0);
      expect(f.native.requests.get("request-1")).toMatchObject({
        completed: false,
        completedAt: undefined,
      });
      expect(f.native.closes).toEqual([]);
    } finally {
      await f.native.close();
    }
  }, 2_000);

  it("aborts delayed native close without inventing a close or ACK", async () => {
    const f = await prepared({ closeDelayMs: 60_000 });
    try {
      const pending = fetch(
        `${f.native.origin}/v1/executions/${f.execution}/close`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${f.wire.bearer}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ operationId: "close-1" }),
        },
      ).catch(() => null);
      await vi.waitFor(() => expect(f.native.closeAttempts).toHaveLength(1));
      await f.native.close();
      await pending;
      expect(f.native.executions.get(f.execution)).toMatchObject({
        closed: false,
      });
      expect(f.native.executions.get(f.execution)?.closedAt).toBeUndefined();
      expect(f.native.closeAttempts[0]?.acknowledgedAt).toBeUndefined();
      expect(f.native.closes).toEqual([]);
    } finally {
      await f.native.close();
    }
  }, 2_000);
});
