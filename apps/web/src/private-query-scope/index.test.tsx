import { act, renderHook } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import {
  privateSeedKey,
  usePrivateQueryScope,
} from "./private-query-scope/index.ts";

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

describe("private query seed marker lifecycle", () => {
  it("keeps a same-tick remount protected and retires per-seed markers after the final lease", async () => {
    const client = new QueryClient();
    const wrapper = wrapperFor(client);
    const first = renderHook(
      () => usePrivateQueryScope(identity, () => false, () => false),
      { wrapper },
    );
    expect(first.result.current.seedTrusted).toBe(true);
    client.setQueryData(privateSeedKey(identity), { private: true });
    expect(client.getQueryData(consumedKey)).toBe(true);

    first.unmount();
    const second = renderHook(
      () => usePrivateQueryScope(identity, () => false, () => false),
      { wrapper },
    );
    expect(second.result.current.seedTrusted).toBe(false);
    await flushSeedCleanup();
    expect(client.getQueryData(consumedKey)).toBe(true);

    second.unmount();
    await flushSeedCleanup();
    expect(client.getQueryData(consumedKey)).toBeUndefined();
    expect(client.getQueryData(deniedKey)).toBeUndefined();
    expect(client.getQueryData(privateSeedKey(identity))).toBeUndefined();
    client.clear();
  });

  it("retains the scope-level denial barrier after retiring the per-seed marker", async () => {
    const client = new QueryClient();
    const wrapper = wrapperFor(client);
    const first = renderHook(
      () => usePrivateQueryScope(identity, () => false, () => false),
      { wrapper },
    );
    act(() => {
      first.result.current.rejectAccess();
    });
    expect(client.getQueryData(hadDenialKey)).toBe(true);
    first.unmount();
    await flushSeedCleanup();
    expect(client.getQueryData(deniedKey)).toBeUndefined();
    expect(client.getQueryData(hadDenialKey)).toBe(true);

    const next = renderHook(
      () => usePrivateQueryScope(identity, () => false, () => false),
      { wrapper },
    );
    expect(next.result.current.seedTrusted).toBe(false);
    next.unmount();
    await flushSeedCleanup();
    client.clear();
  });
});
