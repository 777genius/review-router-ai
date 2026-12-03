import { access } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  appClose: vi.fn(),
  nativeClose: vi.fn(),
  fixtureClose: vi.fn(),
  nativeGateway: vi.fn(),
  reset: vi.fn(),
  action: vi.fn(),
  scopes: vi.fn(),
}));
vi.mock("fastify", () => ({ default: () => ({ close: mocks.appClose }) }));
vi.mock("../../apps/api/src/test-support/gateway-paired-fixture", () => ({
  nativeGateway: mocks.nativeGateway,
}));
vi.mock(
  "../review-action-v2-production-e2e/support/review-action-v2-e2e-harness",
  () => ({
    resetReviewActionV2E2EDatabase: mocks.reset,
    createReviewActionV2E2EHarness: async () => ({
      close: mocks.fixtureClose,
      runWorkerMaintenanceOnce: async () => ({ failures: [] }),
    }),
  }),
);
vi.mock("./action-fixture", () => ({ createActionFixture: mocks.action }));
vi.mock("./scope-fixture", () => ({
  createScopes: mocks.scopes,
  models: [],
  profileId: "fixture",
}));
import { createWorkloadFixture, readSafeHttpFailure } from "./workload-fixture";

const networkFetch = globalThis.fetch;
const options = {
  databaseUrl: "postgresql://127.0.0.1/review_router_relay_test",
  actionSourceDir: "/unused-fixture",
  reviews: 1,
  requestDelayMs: 1,
  profile: "short" as const,
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("DATABASE_URL", options.databaseUrl);
  mocks.nativeGateway.mockResolvedValue({
    origin: "http://127.0.0.1:1",
    close: mocks.nativeClose,
  });
  mocks.action.mockResolvedValue({ approved: {} });
});
afterEach(() => {
  globalThis.fetch = networkFetch;
  vi.unstubAllEnvs();
});

describe("workload fixture safety", () => {
  it("rejects a different local test database before native creation or reset", async () => {
    await expect(
      createWorkloadFixture({
        ...options,
        databaseUrl: "postgresql://127.0.0.1/another_test",
      }),
    ).rejects.toThrow("relay_load_requires_the_local_disposable_test_database");
    expect(mocks.reset).not.toHaveBeenCalled();
    expect(mocks.nativeGateway).not.toHaveBeenCalled();
  });

  it("attempts every cleanup, restores fetch and removes scratch while retaining the setup failure", async () => {
    const setup = new Error("setup_failed");
    const app = new Error("app_close_failed");
    const fixture = new Error("fixture_close_failed");
    const native = new Error("native_close_failed");
    mocks.appClose.mockRejectedValue(app);
    mocks.fixtureClose.mockRejectedValue(fixture);
    mocks.nativeClose.mockRejectedValue(native);
    mocks.scopes.mockImplementation(async () => {
      globalThis.fetch = vi.fn();
      throw setup;
    });
    const failure = await createWorkloadFixture(options).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).cause).toBe(setup);
    expect((failure as AggregateError).errors[0]).toBe(setup);
    expect((failure as AggregateError).errors[1].errors).toEqual([
      app,
      fixture,
      native,
    ]);
    expect(mocks.appClose).toHaveBeenCalledOnce();
    expect(mocks.fixtureClose).toHaveBeenCalledOnce();
    expect(mocks.nativeClose).toHaveBeenCalledOnce();
    expect(globalThis.fetch).toBe(networkFetch);
    await expect(
      access(mocks.action.mock.calls[0]![0] as string),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("keeps the original setup exception when cleanup succeeds", async () => {
    const setup = new Error("setup_failed");
    mocks.scopes.mockRejectedValue(setup);
    await expect(createWorkloadFixture(options)).rejects.toBe(setup);
    expect(mocks.nativeClose).toHaveBeenCalledOnce();
    await expect(
      access(mocks.action.mock.calls[0]![0] as string),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("accepts string and structured allowlisted errors without retaining bodies or unknown values", () => {
    expect(readSafeHttpFailure('{"error":"authorization_denied"}')).toEqual({
      code: "authorization_denied",
      effect: null,
    });
    expect(
      readSafeHttpFailure(
        '{"error":{"errorCode":"relay_saturated","effect":"not_dispatched"}}',
      ),
    ).toEqual({ code: "relay_saturated", effect: "not_dispatched" });
    for (const payload of [
      "invalid JSON",
      "null",
      '{"error":null}',
      '{"error":"secret response body"}',
      '{"error":{"code":"secret","effect":"secret"}}',
      '{"error":"authorization_denied"}' + " ".repeat(16_384),
    ])
      expect(readSafeHttpFailure(payload)).toEqual({
        code: "unclassified",
        effect: null,
      });
  });
});
