import { access } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  appClose: vi.fn(),
  nativeClose: vi.fn(),
  fixtureClose: vi.fn(),
  observerClose: vi.fn(),
  observerQuery: vi.fn<() => Promise<Array<{ count: bigint }>>>(),
  nativeGateway: vi.fn(),
  reset: vi.fn(),
  action: vi.fn(),
  run: vi.fn(),
  scopes: vi.fn(),
  listen: vi.fn(),
  maintenance: vi.fn<
    () => Promise<{
      failures: Array<{ phase: string; safeErrorSummary: string }>;
    }>
  >(),
}));
vi.mock("fastify", () => ({
  default: () => ({
    close: mocks.appClose,
    addHook: vi.fn(),
    get: vi.fn(),
    all: vi.fn(),
    listen: mocks.listen,
    server: { address: () => ({ port: 12345 }) },
  }),
}));
vi.mock("../../packages/platform/db/src/index", () => ({
  createPrismaClient: () => ({
    $queryRaw: mocks.observerQuery,
    $disconnect: mocks.observerClose,
  }),
}));
vi.mock(
  "../../packages/features/action-control-plane/src/v2/interface/index",
  () => ({
    registerReviewActionV2ProtocolInfoRoute: vi.fn(),
    registerReviewEvidenceV2Routes: vi.fn(),
    registerReviewExecutionV2Routes: vi.fn(),
    registerReviewPublicationRequestV2Routes: vi.fn(),
    registerReviewRunControlV2Routes: vi.fn(),
    registerReviewSnapshotReadV2Routes: vi.fn(),
  }),
);
vi.mock("../../apps/api/src/review-run-gateway-checkout", () => ({
  registerReviewRunGatewayCheckoutRoute: vi.fn(),
}));
vi.mock("../../apps/api/src/review-run-gateway-relay", () => ({
  registerReviewRunGatewayRelayRoutes: vi.fn(),
}));
vi.mock("../../apps/api/src/review-run-skills", () => ({
  registerReviewRunSkillsRoute: vi.fn(),
}));
vi.mock("../../apps/api/src/test-support/gateway-paired-fixture", () => ({
  nativeGateway: mocks.nativeGateway,
}));
vi.mock(
  "../review-action-v2-production-e2e/support/review-action-v2-e2e-harness",
  () => ({
    resetReviewActionV2E2EDatabase: mocks.reset,
    createReviewActionV2E2EHarness: async () => ({
      close: mocks.fixtureClose,
      runWorkerMaintenanceOnce: mocks.maintenance,
      routes: { runControl: {} },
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

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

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
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  vi.stubEnv("DATABASE_URL", options.databaseUrl);
  mocks.nativeGateway.mockResolvedValue({
    origin: "http://127.0.0.1:1",
    close: mocks.nativeClose,
  });
  mocks.action.mockResolvedValue({ approved: {}, run: mocks.run });
  mocks.scopes.mockResolvedValue([]);
  mocks.observerQuery.mockResolvedValue([{ count: 0n }]);
  mocks.maintenance.mockResolvedValue({ failures: [] });
});
afterEach(() => {
  globalThis.fetch = networkFetch;
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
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

  it("withholds the fixture and background timer until one observed maintenance pass succeeds", async () => {
    const entered = deferred<void>();
    const pass = deferred<{ failures: [] }>();
    mocks.maintenance.mockImplementationOnce(() => {
      entered.resolve();
      return pass.promise;
    });
    let returned = false;
    const setup = createWorkloadFixture(options).then((fixture) => {
      returned = true;
      return fixture;
    });
    await entered.promise;
    expect(mocks.listen).toHaveBeenCalledOnce();
    expect(returned).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(mocks.run).not.toHaveBeenCalled();
    pass.resolve({ failures: [] });
    const fixture = await setup;
    try {
      expect(mocks.maintenance).toHaveBeenCalledOnce();
      expect(fixture.workerDiagnostics.maintenancePasses).toBe(1);
      expect(fixture.checkWorker).not.toThrow();
      expect(vi.getTimerCount()).toBe(1);
      expect(mocks.run).not.toHaveBeenCalled();
    } finally {
      await fixture.close();
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it("awaits the observer preflight before exposing Actions or starting worker maintenance", async () => {
    const entered = deferred<void>();
    const query = deferred<Array<{ count: bigint }>>();
    mocks.observerQuery.mockImplementationOnce(() => {
      entered.resolve();
      return query.promise;
    });
    let returned = false;
    const setup = createWorkloadFixture(options).then((fixture) => {
      returned = true;
      return fixture;
    });
    await entered.promise;
    expect(returned).toBe(false);
    expect(mocks.maintenance).not.toHaveBeenCalled();
    expect(mocks.run).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    query.resolve([{ count: 0n }]);
    const fixture = await setup;
    try {
      expect(fixture.databaseObserverPreflightPassed).toBe(true);
      expect(mocks.maintenance).toHaveBeenCalledOnce();
    } finally {
      await fixture.close();
    }
    expect(mocks.observerClose).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("preserves an observer preflight failure and closes every acquired owner", async () => {
    const failure = new Error(
      "Connection terminated due to connection timeout",
    );
    mocks.observerQuery.mockRejectedValueOnce(failure);
    await expect(createWorkloadFixture(options)).rejects.toBe(failure);
    expect(mocks.observerQuery).toHaveBeenCalledOnce();
    expect(mocks.maintenance).not.toHaveBeenCalled();
    expect(mocks.run).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(mocks.appClose).toHaveBeenCalledOnce();
    expect(mocks.fixtureClose).toHaveBeenCalledOnce();
    expect(mocks.observerClose).toHaveBeenCalledOnce();
    expect(mocks.nativeClose).toHaveBeenCalledOnce();
    expect(globalThis.fetch).toBe(networkFetch);
    await expect(
      access(mocks.action.mock.calls[0]![0] as string),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("still closes the observer after an earlier cleanup error and preserves both failures", async () => {
    const fixture = await createWorkloadFixture(options);
    const productionFailure = new Error("production_close_failed");
    const observerFailure = new Error("observer_close_failed");
    mocks.fixtureClose.mockRejectedValueOnce(productionFailure);
    mocks.observerClose.mockRejectedValueOnce(observerFailure);
    await expect(fixture.close()).rejects.toMatchObject({
      errors: [productionFailure, observerFailure],
    });
    expect(mocks.observerClose).toHaveBeenCalledOnce();
    expect(mocks.nativeClose).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    expect(globalThis.fetch).toBe(networkFetch);
    await expect(access(fixture.root)).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("fails setup on a returned readiness failure without retrying or starting Actions", async () => {
    mocks.maintenance.mockResolvedValueOnce({
      failures: [
        { phase: "review_v2.recovery", safeErrorSummary: "unclassified" },
      ],
    });
    await expect(createWorkloadFixture(options)).rejects.toThrow(
      "load_worker_returned_failures",
    );
    expect(mocks.maintenance).toHaveBeenCalledOnce();
    expect(mocks.run).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(mocks.appClose).toHaveBeenCalledOnce();
    expect(mocks.fixtureClose).toHaveBeenCalledOnce();
    expect(mocks.nativeClose).toHaveBeenCalledOnce();
    expect(globalThis.fetch).toBe(networkFetch);
    await expect(
      access(mocks.action.mock.calls[0]![0] as string),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("preserves a thrown readiness error and performs cleanup before rejecting setup", async () => {
    const error = new Error("Connection terminated due to connection timeout");
    mocks.maintenance.mockRejectedValueOnce(error);
    await expect(createWorkloadFixture(options)).rejects.toBe(error);
    expect(mocks.maintenance).toHaveBeenCalledOnce();
    expect(mocks.run).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(mocks.fixtureClose).toHaveBeenCalledOnce();
    expect(mocks.nativeClose).toHaveBeenCalledOnce();
    expect(globalThis.fetch).toBe(networkFetch);
  });

  it("does not start readiness after the original case deadline", async () => {
    vi.spyOn(performance, "now").mockReturnValue(100);
    await expect(
      createWorkloadFixture({ ...options, retryDeadlineAtMs: 100 }),
    ).rejects.toThrow("load_worker_readiness_deadline_reached");
    expect(mocks.maintenance).not.toHaveBeenCalled();
    expect(mocks.run).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(mocks.fixtureClose).toHaveBeenCalledOnce();
  });

  it("charges readiness to the original deadline and awaits settlement before cleanup", async () => {
    let now = 99;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const entered = deferred<void>();
    const pass = deferred<{ failures: [] }>();
    mocks.maintenance.mockImplementationOnce(() => {
      entered.resolve();
      return pass.promise;
    });
    const setup = createWorkloadFixture({
      ...options,
      retryDeadlineAtMs: 100,
    });
    await entered.promise;
    now = 100;
    expect(mocks.fixtureClose).not.toHaveBeenCalled();
    pass.resolve({ failures: [] });
    await expect(setup).rejects.toThrow(
      "load_worker_readiness_deadline_reached",
    );
    expect(mocks.maintenance).toHaveBeenCalledOnce();
    expect(mocks.run).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(mocks.fixtureClose).toHaveBeenCalledOnce();
  });

  it("never clears observed failures after a subsequent successful maintenance pass", async () => {
    const fixture = await createWorkloadFixture(options);
    try {
      mocks.maintenance.mockResolvedValueOnce({
        failures: [
          { phase: "review_v2.recovery", safeErrorSummary: "unclassified" },
        ],
      });
      await fixture.fixture.runWorkerMaintenanceOnce();
      await fixture.fixture.runWorkerMaintenanceOnce();
      expect(fixture.workerDiagnostics.maintenancePasses).toBe(3);
      expect(fixture.workerDiagnostics.returnedFailureCount).toBe(1);
      expect(fixture.workerDiagnostics.returnedFailures).toEqual([
        {
          phase: "review_v2.recovery",
          code: "unclassified",
          observedAtMs: expect.any(Number),
        },
      ]);
      expect(fixture.checkWorker).toThrow("load_worker_returned_failures");
    } finally {
      await fixture.close();
    }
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
