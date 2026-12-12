// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { privateSeedKey, usePrivateQueryScope } from "./private-query-scope";

const identity = {
  namespace: "pr-monitor" as const,
  actorId: "actor_a",
  workspaceId: "team_a",
  seedId: "seed_a",
};

function wrapperFor(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}

const consumedKey = [
  "private-query-consumed-seed",
  ...privateSeedKey(identity),
] as const;
const deniedKey = [
  "private-query-denied-seed",
  ...privateSeedKey(identity),
] as const;
const hadDenialKey = [
  "private-query-had-denial",
  identity.namespace,
  identity.actorId,
  identity.workspaceId,
] as const;

async function flushSeedCleanup() {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

afterEach(cleanup);

describe("private query seed marker lifecycle", () => {
  it("keeps cached remounts untrusted while retiring private data after the final lease", async () => {
    const client = new QueryClient();
    const wrapper = wrapperFor(client);
    const first = renderHook(
      () =>
        usePrivateQueryScope(
          identity,
          () => false,
          () => false,
        ),
      { wrapper },
    );
    expect(first.result.current.seedTrusted).toBe(true);
    client.setQueryData(privateSeedKey(identity), { private: true });
    expect(client.getQueryData(consumedKey)).toBe(true);

    first.unmount();
    const second = renderHook(
      () =>
        usePrivateQueryScope(
          identity,
          () => false,
          () => false,
        ),
      { wrapper },
    );
    expect(second.result.current.seedTrusted).toBe(false);
    await flushSeedCleanup();
    expect(client.getQueryData(consumedKey)).toBe(true);

    second.unmount();
    await flushSeedCleanup();
    expect(client.getQueryData(consumedKey)).toBe(true);
    expect(client.getQueryData(deniedKey)).toBeUndefined();
    expect(client.getQueryData(privateSeedKey(identity))).toBeUndefined();

    const later = renderHook(
      () =>
        usePrivateQueryScope(
          identity,
          () => false,
          () => false,
        ),
      { wrapper },
    );
    expect(later.result.current.seedTrusted).toBe(false);
    later.unmount();
    await flushSeedCleanup();
    client.clear();
  });

  it("retains both denial barriers on a cached seed and requires fresh authorization", async () => {
    const client = new QueryClient();
    const wrapper = wrapperFor(client);
    const first = renderHook(
      () =>
        usePrivateQueryScope(
          identity,
          () => false,
          () => false,
        ),
      { wrapper },
    );
    act(() => {
      first.result.current.rejectAccess();
    });
    expect(client.getQueryData(hadDenialKey)).toBe(true);
    first.unmount();
    await flushSeedCleanup();
    expect(client.getQueryData(deniedKey)).toBe(true);
    expect(client.getQueryData(hadDenialKey)).toBe(true);

    const next = renderHook(
      () =>
        usePrivateQueryScope(
          identity,
          () => false,
          () => false,
        ),
      { wrapper },
    );
    expect(next.result.current.denied).toBe(true);
    expect(next.result.current.seedTrusted).toBe(false);
    next.unmount();
    await flushSeedCleanup();

    const fresh = renderHook(
      () =>
        usePrivateQueryScope(
          { ...identity, seedId: "fresh_seed" },
          () => false,
          () => false,
        ),
      { wrapper },
    );
    expect(fresh.result.current.denied).toBe(false);
    expect(fresh.result.current.seedTrusted).toBe(false);
    await act(async () => {
      await fresh.result.current.request(async () => ({ authorized: true }));
    });
    expect(fresh.result.current.seedTrusted).toBe(true);
    fresh.unmount();
    await flushSeedCleanup();
    client.clear();
  });
});
