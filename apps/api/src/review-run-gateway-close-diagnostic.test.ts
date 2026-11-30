import { afterEach, expect, it, vi } from "vitest";
import { observeRelayCloseFailure } from "./review-run-gateway-close-diagnostic";

afterEach(() => vi.restoreAllMocks());

it("projects only allowlisted fields and does not read hostile getters", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const secret = "SECRET_SENTINEL_DO_NOT_LOG";
  const error = Object.assign(new Error(secret), {
    code: "P2010",
    meta: {
      driverAdapterError: { cause: { originalCode: "42501", message: secret } },
      message: secret,
    },
    response: { status: 503, body: secret },
    arbitrary: secret,
  });
  const getter = vi.fn(() => {
    throw new Error(secret);
  });
  Object.defineProperty(error, "httpStatus", { get: getter });
  observeRelayCloseFailure("termination_write", error, "internal-auth", null);
  expect(getter).not.toHaveBeenCalled();
  expect(warn.mock.calls).toEqual([
    [
      "review_run_gateway_close_failure",
      {
        phase: "termination_write",
        authorizationRef: expect.stringMatching(/^[a-f0-9]{64}$/),
        sessionRef: expect.stringMatching(/^[a-f0-9]{64}$/),
        errorKind: "Error",
        category: "permission_denied",
        sqlState: "42501",
        httpStatus: 503,
        prismaCode: "P2010",
      },
    ],
  ]);
  expect(JSON.stringify(warn.mock.calls)).not.toContain(secret);
  expect(JSON.stringify(warn.mock.calls)).not.toContain("internal-auth");
});

it("classifies the SDK HTTP status without reading error prose", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  observeRelayCloseFailure(
    "remote_close",
    { httpStatus: 503, statusCode: 400, message: "secret" },
    "auth",
  );
  expect(warn.mock.calls).toEqual([
    [
      "review_run_gateway_close_failure",
      expect.objectContaining({
        phase: "remote_close",
        category: "dependency_unavailable",
        httpStatus: 503,
      }),
    ],
  ]);
  expect(JSON.stringify(warn.mock.calls)).not.toContain("secret");
});

it("does not let a successful status mask a later error status", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  observeRelayCloseFailure(
    "remote_close",
    { httpStatus: 200, status: 200, statusCode: 503 },
    "auth",
  );
  expect(warn.mock.calls).toEqual([
    [
      "review_run_gateway_close_failure",
      expect.objectContaining({
        category: "dependency_unavailable",
        httpStatus: 503,
      }),
    ],
  ]);
});

it("keeps correlation stable across phases and separates allocations", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const error = { code: "untrusted-secret" };
  observeRelayCloseFailure("reclaim_close", error, "auth", "first");
  observeRelayCloseFailure("remote_close", error, "auth", "first");
  observeRelayCloseFailure("remote_close", error, "auth", "second");
  observeRelayCloseFailure("termination_write", error, "auth");
  const entries = warn.mock.calls.map(
    ([, data]) =>
      data as { authorizationRef: string; sessionRef?: string; phase: string },
  );
  expect(new Set(entries.map((entry) => entry.authorizationRef)).size).toBe(1);
  expect(entries[0]?.sessionRef).toBe(entries[1]?.sessionRef);
  expect(entries[0]?.sessionRef).not.toBe(entries[2]?.sessionRef);
  expect(entries[3]).not.toHaveProperty("sessionRef");
  expect(JSON.stringify(entries)).not.toContain("untrusted-secret");
});

it("cannot replace an observed exception when the diagnostic sink throws", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {
    throw new Error("logger failure");
  });
  expect(() =>
    observeRelayCloseFailure("cleanup_release", new Error("original"), "auth"),
  ).not.toThrow();
  expect(warn).toHaveBeenCalledTimes(1);
});
