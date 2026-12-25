import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createCentralWebAuth: vi.fn(),
  createIdentitySessionAuthority: vi.fn(),
  cancelConsent: vi.fn(),
  getPrisma: vi.fn(),
  identityAuthorityClose: vi.fn(),
  sessionStoreArguments: [] as unknown[][],
  centralAuthDependencies: undefined as Record<string, unknown> | undefined,
  composition: {
    environment: vi.fn(),
    publicConfiguration: vi.fn(),
    handleRoute: vi.fn(),
    readSession: vi.fn(),
  },
}));

vi.mock("@reviewrouter/features-auth/central-session", () => ({
  PrismaCentralSessionStore: class {
    constructor(...args: unknown[]) {
      mocks.sessionStoreArguments.push(args);
    }
  },
}));

vi.mock("@reviewrouter/features-auth/github-connection", () => ({
  PrismaGitHubConnectionStore: class {
    cancelSession = mocks.cancelConsent;
  },
}));

vi.mock("@reviewrouter/features-auth/identity/session", () => ({
  createIdentitySessionAuthority: mocks.createIdentitySessionAuthority,
}));

vi.mock("../../../platform/database/prisma", () => ({
  getPrisma: mocks.getPrisma,
}));

vi.mock("./central-composition", () => ({
  createCentralWebAuth: mocks.createCentralWebAuth,
}));

import { createProductionCentralWebAuth } from "./central-production-composition";

function stubValidConfiguration(overrides: Record<string, string> = {}): void {
  const values: Record<string, string> = {
    NEXTAUTH_URL: "https://reviewrouter.example",
    AUTH_SECRET: "a-secure-nextauth-secret-with-at-least-32-characters",
    IDENTITY_ENDPOINT: "https://identity.example/api",
    IDENTITY_ISSUER: "https://identity.example/realms/shared",
    IDENTITY_AUTHORITY_ID: "shared-identity",
    IDENTITY_AUTHORITY_INCARNATION: "reviewed-incarnation",
    IDENTITY_CONSUMER_ID: "reviewrouter",
    IDENTITY_ACCEPTED_POLICY_ID: "reviewrouter-web",
    IDENTITY_REQUEST_TIMEOUT_MS: "5000",
    IDENTITY_MAXIMUM_STATUS_AGE_MS: "60000",
    IDENTITY_CLOCK_UNCERTAINTY_MS: "1000",
    IDENTITY_LOCAL_SESSION_MAX_AGE_MS: "300000",
    IDENTITY_MAXIMUM_LIVE_SESSIONS: "10000",
    IDENTITY_WEB_CLIENT_ID: "reviewrouter-human",
    IDENTITY_WEB_CLIENT_SECRET: "human-secret",
    IDENTITY_WEB_STATUS_CLIENT_ID: "reviewrouter-web-status",
    IDENTITY_WEB_STATUS_CLIENT_SECRET: "status-secret",
    IDENTITY_SESSION_COOKIE: "__Host-reviewrouter-identity",
    IDENTITY_SESSION_MAX_AGE_SECONDS: "300",
    IDENTITY_GITHUB_BROKER_HINT: "github-app",
    ...overrides,
  };
  for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getPrisma.mockReturnValue({});
  mocks.identityAuthorityClose.mockResolvedValue(undefined);
  mocks.createIdentitySessionAuthority.mockReturnValue({
    close: mocks.identityAuthorityClose,
  });
  mocks.createCentralWebAuth.mockImplementation((dependencies) => {
    mocks.centralAuthDependencies = dependencies;
    return mocks.composition;
  });
});

describe("production shared Identity Web configuration", () => {
  it("fails closed when the canonical origin is missing", () => {
    stubValidConfiguration();
    vi.stubEnv("NEXTAUTH_URL", "");

    expect(() => createProductionCentralWebAuth()).toThrow(
      "central_identity_configuration_missing",
    );
  });

  it("rejects a consumer outside ReviewRouter", () => {
    stubValidConfiguration({ IDENTITY_CONSUMER_ID: "another-consumer" });

    expect(() => createProductionCentralWebAuth()).toThrow(
      "central_identity_consumer_mismatch",
    );
  });

  it("rejects a shared human and status client", () => {
    stubValidConfiguration({
      IDENTITY_WEB_STATUS_CLIENT_ID: "reviewrouter-human",
    });

    expect(() => createProductionCentralWebAuth()).toThrow(
      "central_identity_client_separation_invalid",
    );
  });

  it("rejects a non-host-only session cookie", () => {
    stubValidConfiguration({
      IDENTITY_SESSION_COOKIE: "reviewrouter-session",
    });

    expect(() => createProductionCentralWebAuth()).toThrow(
      "central_identity_cookie_policy_invalid",
    );
  });

  it("rejects a non-canonical Web origin", () => {
    stubValidConfiguration({
      NEXTAUTH_URL: "https://reviewrouter.example/",
    });

    expect(() => createProductionCentralWebAuth()).toThrow(
      "central_identity_origin_invalid",
    );
  });

  it("wires the GitHub and GitLab brokers and owned close while restricting TEST peers", async () => {
    stubValidConfiguration();
    const testPeers = { brokerHints: { github: "TEST_github" } };
    for (const environment of ["production", "development", undefined]) {
      vi.stubEnv("NODE_ENV", environment);
      expect(() => createProductionCentralWebAuth(testPeers)).toThrow(
        "central_identity_test_overrides_forbidden",
      );
    }
    vi.stubEnv("NODE_ENV", "production");
    createProductionCentralWebAuth();
    expect(mocks.centralAuthDependencies).toMatchObject({
      configuration: { brokerHints: { github: "github-app" } },
    });
    vi.stubEnv("IDENTITY_GITLAB_BROKER_HINT", "gitlab-com");
    const webAuth = createProductionCentralWebAuth();

    expect(mocks.centralAuthDependencies).toMatchObject({
      configuration: {
        origin: "https://reviewrouter.example",
        clientId: "reviewrouter-human",
        sessionCookie: "__Host-reviewrouter-identity",
        sessionMaxAgeSeconds: 300,
        brokerHints: { github: "github-app", gitlab: "gitlab-com" },
      },
    });
    expect(mocks.centralAuthDependencies).not.toHaveProperty("adoption");
    expect(mocks.sessionStoreArguments).toHaveLength(2);

    const dependencies = mocks.centralAuthDependencies as {
      createAuthority: () => unknown;
      cancelConsent: (sessionId: string) => Promise<void>;
    };
    dependencies.createAuthority();
    await webAuth.close();
    await webAuth.close();
    expect(mocks.identityAuthorityClose).toHaveBeenCalledOnce();

    vi.stubEnv("NODE_ENV", "test");
    createProductionCentralWebAuth(testPeers);
    expect(mocks.centralAuthDependencies).toMatchObject({
      configuration: { brokerHints: testPeers.brokerHints },
    });
  });

  it("can end stored sign-ins at Identity whether or not renewal is on", () => {
    const client = {
      clientId: "reviewrouter-human",
      clientSecret: "human-secret",
    };
    const signInClient = () => {
      createProductionCentralWebAuth();
      (
        mocks.centralAuthDependencies as { createAuthority: () => unknown }
      ).createAuthority();
      return mocks.createIdentitySessionAuthority.mock.lastCall?.[1] as unknown;
    };
    stubValidConfiguration();
    expect(signInClient()).toEqual({ client });
    vi.stubEnv("IDENTITY_PERSISTENT_SIGN_IN", "enabled");
    vi.stubEnv("REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY", "TEST_".repeat(8));
    expect(signInClient()).toEqual({
      client,
      renewalStore: expect.anything() as unknown,
    });
  });

  it("keeps new-account creation closed unless the operator opens it", () => {
    stubValidConfiguration();
    createProductionCentralWebAuth();
    expect(mocks.centralAuthDependencies).toMatchObject({
      configuration: { accountCreation: "closed" },
    });
    vi.stubEnv("IDENTITY_ACCOUNT_CREATION", "automatic");
    createProductionCentralWebAuth();
    expect(mocks.centralAuthDependencies).toMatchObject({
      configuration: { accountCreation: "automatic" },
    });
    for (const invalid of ["true", "AUTOMATIC", "open"]) {
      vi.stubEnv("IDENTITY_ACCOUNT_CREATION", invalid);
      expect(() => createProductionCentralWebAuth()).toThrow(
        "central_identity_configuration_invalid",
      );
    }
  });
});
