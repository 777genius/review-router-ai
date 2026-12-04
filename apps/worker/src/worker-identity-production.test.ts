import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const mocks = vi.hoisted(() => ({
  createLifecycleAuthority: vi.fn(),
  createClosureAuthority: vi.fn(),
  createDelivery: vi.fn(),
  createWorker: vi.fn(),
  consumeClosures: vi.fn(),
  authorityClose: vi.fn(),
  closureClose: vi.fn(),
  deliveryClose: vi.fn(),
  lifecycleClose: vi.fn(),
  lifecycleRun: vi.fn(),
}));

vi.mock("@reviewrouter/features-auth/identity/lifecycle", () => ({
  createIdentityLifecycleAuthority: mocks.createLifecycleAuthority,
}));
vi.mock("@reviewrouter/features-auth/identity/closure", () => ({
  createIdentityClosureAuthority: mocks.createClosureAuthority,
}));
vi.mock("@reviewrouter/features-auth/identity/delivery", () => ({
  IdentityLifecycleDelivery: { create: mocks.createDelivery },
}));

vi.mock("@reviewrouter/features-auth/central-session", () => ({
  consumeCentralClosures: mocks.consumeClosures,
  PrismaCentralLifecycleStore: class {
    constructor() {}
  },
  PrismaCentralSessionStore: class {
    constructor() {}
  },
}));

vi.mock("./central-lifecycle-worker-runtime", () => ({
  createCentralLifecycleWorker: mocks.createWorker,
}));

import { createProductionWorkerIdentityLifecycle } from "./worker-identity-production";

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.createLifecycleAuthority.mockReturnValue({
    close: mocks.authorityClose,
  });
  mocks.createClosureAuthority.mockReturnValue({
    close: mocks.closureClose,
  });
  mocks.createDelivery.mockResolvedValue({
    close: mocks.deliveryClose,
  });
  mocks.lifecycleRun.mockResolvedValue("idle");
  mocks.lifecycleClose.mockImplementation(async () => {
    await mocks.authorityClose();
    await mocks.deliveryClose();
  });
  mocks.createWorker.mockReturnValue({
    runMaintenance: mocks.lifecycleRun,
    close: mocks.lifecycleClose,
  });
  mocks.consumeClosures.mockResolvedValue({
    nextAfterAccountId: "account-2",
    reported: 1,
  });
});

function stubWorkerConfiguration(
  overrides: Record<string, string> = {},
): void {
  const values: Record<string, string> = {
    IDENTITY_ENDPOINT: "https://identity.example/api",
    IDENTITY_ISSUER: "https://identity.example/realms/shared",
    IDENTITY_AUTHORITY_ID: "shared-identity",
    IDENTITY_AUTHORITY_INCARNATION: "reviewed-incarnation",
    IDENTITY_CONSUMER_ID: "reviewrouter",
    IDENTITY_REQUEST_TIMEOUT_MS: "5000",
    IDENTITY_MAXIMUM_STATUS_AGE_MS: "60000",
    IDENTITY_CLOCK_UNCERTAINTY_MS: "1000",
    IDENTITY_WORKER_STATUS_CLIENT_ID: "reviewrouter-worker-status",
    IDENTITY_WORKER_STATUS_CLIENT_SECRET: "worker-status-secret",
    IDENTITY_TERMINAL_CLIENT_ID: "reviewrouter-terminal",
    IDENTITY_TERMINAL_CLIENT_SECRET: "terminal-secret",
    IDENTITY_LIFECYCLE_NATS_URL: "tls://nats.example:4222",
    IDENTITY_LIFECYCLE_NATS_USER: "reviewrouter-lifecycle",
    IDENTITY_LIFECYCLE_NATS_PASSWORD: "nats-secret",
    IDENTITY_LIFECYCLE_NATS_STREAM: "IDENTITY_LIFECYCLE",
    IDENTITY_LIFECYCLE_NATS_DURABLE: "reviewrouter-lifecycle",
    ...overrides,
  };
  for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);
}

describe("production shared Identity worker configuration", () => {
  it("rejects controlled peer overrides outside the test environment", async () => {
    vi.stubEnv("NODE_ENV", "production");

    await expect(
      createProductionWorkerIdentityLifecycle(
        {
          prisma: {} as never,
          signal: new AbortController().signal,
        },
        {} as never,
      ),
    ).rejects.toThrow("central_identity_test_overrides_forbidden");
    expect(mocks.createLifecycleAuthority).not.toHaveBeenCalled();
    expect(mocks.createClosureAuthority).not.toHaveBeenCalled();
    expect(mocks.createDelivery).not.toHaveBeenCalled();
  });

  it("fails closed when the Identity endpoint is missing", async () => {
    await expect(
      createProductionWorkerIdentityLifecycle({
        prisma: {} as never,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("central_identity_configuration_missing");
  });

  it("rejects a consumer outside ReviewRouter before opening adapters", async () => {
    stubWorkerConfiguration({ IDENTITY_CONSUMER_ID: "another-consumer" });

    await expect(
      createProductionWorkerIdentityLifecycle({
        prisma: {} as never,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("central_identity_consumer_mismatch");
    expect(mocks.createLifecycleAuthority).not.toHaveBeenCalled();
    expect(mocks.createClosureAuthority).not.toHaveBeenCalled();
    expect(mocks.createDelivery).not.toHaveBeenCalled();
  });

  it("rejects a shared status and terminal workload client", async () => {
    stubWorkerConfiguration({
      IDENTITY_TERMINAL_CLIENT_ID: "reviewrouter-worker-status",
      IDENTITY_TERMINAL_CLIENT_SECRET: "worker-status-secret",
    });

    await expect(
      createProductionWorkerIdentityLifecycle({
        prisma: {} as never,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("central_identity_client_separation_invalid");
    expect(mocks.createLifecycleAuthority).not.toHaveBeenCalled();
    expect(mocks.createClosureAuthority).not.toHaveBeenCalled();
    expect(mocks.createDelivery).not.toHaveBeenCalled();
  });

  it("runs lifecycle and closure reconciliation and closes every owned adapter", async () => {
    stubWorkerConfiguration();
    const signal = new AbortController().signal;
    const worker = await createProductionWorkerIdentityLifecycle({
      prisma: {} as never,
      signal,
    });

    expect(mocks.createLifecycleAuthority).toHaveBeenCalledWith(
      expect.objectContaining({
        transportSecurity: "https",
        statusCredential: {
          clientId: "reviewrouter-worker-status",
          clientSecret: "worker-status-secret",
        },
      }),
    );
    expect(mocks.createClosureAuthority).toHaveBeenCalledWith(
      expect.objectContaining({
        transportSecurity: "https",
        terminalCredential: {
          clientId: "reviewrouter-terminal",
          clientSecret: "terminal-secret",
        },
      }),
    );
    expect(mocks.createDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        transportSecurity: "tls",
        consumerId: "reviewrouter",
      }),
    );

    const lifecycleCall = mocks.createWorker.mock.calls.at(0);
    expect(lifecycleCall).toBeDefined();
    const lifecycleSignal = lifecycleCall?.[0]?.signal as AbortSignal;
    expect(lifecycleSignal).toBeInstanceOf(AbortSignal);
    expect(lifecycleSignal).not.toBe(signal);
    expect(lifecycleSignal.aborted).toBe(false);

    await expect(worker.runMaintenance()).resolves.toBe("acknowledged");
    expect(mocks.consumeClosures).toHaveBeenCalledWith(
      expect.objectContaining({
        afterAccountId: "",
        signal: expect.any(AbortSignal),
      }),
      expect.objectContaining({
        authority: expect.objectContaining({ close: expect.any(Function) }),
      }),
    );
    const closureCall = mocks.consumeClosures.mock.calls.at(0);
    expect(closureCall).toBeDefined();
    const closureSignal = closureCall?.[0]?.signal as AbortSignal;
    expect(closureSignal).toBeInstanceOf(AbortSignal);
    expect(closureSignal).toBe(lifecycleSignal);
    expect(closureSignal).not.toBe(signal);
    expect(closureSignal.aborted).toBe(false);

    await worker.close();
    await worker.close();
    expect(lifecycleSignal.aborted).toBe(true);
    expect(closureSignal.aborted).toBe(true);
    expect(mocks.lifecycleClose).toHaveBeenCalledOnce();
    expect(mocks.authorityClose).toHaveBeenCalledOnce();
    expect(mocks.deliveryClose).toHaveBeenCalledOnce();
    expect(mocks.closureClose).toHaveBeenCalledOnce();
  });
});
