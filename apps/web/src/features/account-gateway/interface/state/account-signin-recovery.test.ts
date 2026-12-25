// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import {
  readSignInRecoveries,
  removeSignInRecovery,
  saveSignInRecovery,
} from "./account-signin-recovery";

const browserStorage = (
  globalThis as typeof globalThis & { jsdom: { window: Window } }
).jsdom.window.localStorage;
const first = "12345678-1234-4567-8123-123456789abc";
const second = "9874b2bc-e987-4456-9212-7f94f58932da";

beforeEach(() => {
  vi.stubGlobal("localStorage", browserStorage);
  browserStorage.clear();
});

it("keeps locators isolated by owner scope and deletes only the selected one", () => {
  const now = Date.now();
  saveSignInRecovery("alice", {
    nonce: first,
    startedAt: now,
    workspaceId: "w",
  });
  saveSignInRecovery("alice", {
    nonce: second,
    startedAt: now,
    connectionId: "c",
  });
  saveSignInRecovery("bob", {
    nonce: first,
    startedAt: now,
    workspaceId: "other",
  });
  expect(readSignInRecoveries("alice")).toHaveLength(2);
  removeSignInRecovery("alice", first);
  expect(readSignInRecoveries("alice").map((entry) => entry.nonce)).toEqual([
    second,
  ]);
  expect(readSignInRecoveries("bob")).toEqual([
    { nonce: first, startedAt: now, workspaceId: "other" },
  ]);
});

it("never restores malformed, expired, future or conflicting locators", () => {
  const now = Date.now();
  const key = (scope: string, nonce: string) =>
    `rr-signin-recovery:${scope}:${nonce}`;
  browserStorage.setItem(
    key("alice", first),
    JSON.stringify({ nonce: first, startedAt: now - 86_400_001 }),
  );
  browserStorage.setItem(
    key("alice", second),
    JSON.stringify({ nonce: second, startedAt: now + 60_000 }),
  );
  browserStorage.setItem(key("alice", "invalid"), "not json");
  expect(readSignInRecoveries("alice")).toEqual([]);
  expect(browserStorage.getItem(key("alice", first))).toBeNull();
  browserStorage.setItem(
    key("alice", first),
    JSON.stringify({
      nonce: first,
      startedAt: now,
      workspaceId: "w",
      connectionId: "c",
    }),
  );
  expect(readSignInRecoveries("alice")).toEqual([]);
});

it("degrades to the same-tab path when persistent storage is blocked", () => {
  const blocked = () => {
    throw new DOMException("blocked", "SecurityError");
  };
  vi.stubGlobal("localStorage", {
    get length() {
      return blocked();
    },
    setItem: blocked,
    removeItem: blocked,
  });
  saveSignInRecovery("alice", { nonce: first, startedAt: Date.now() });
  removeSignInRecovery("alice", first);
  expect(readSignInRecoveries("alice")).toEqual([]);
});
