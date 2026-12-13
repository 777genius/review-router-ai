import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  database: { kind: "TEST database" },
  getPrisma: vi.fn(),
  store: vi.fn(class Store {}),
  oauth: vi.fn(class OAuth {}),
  actor: vi.fn(),
  token: vi.fn(),
  readSession: vi.fn(),
  centralAuthorityValid: vi.fn(),
}));
vi.mock(
  "@reviewrouter/features-auth/github-connection",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@reviewrouter/features-auth/github-connection")
    >()),
    PrismaGitHubConnectionStore: mocks.store,
    OpenIdGitHubConnectionOAuth: mocks.oauth,
  }),
);
vi.mock("@reviewrouter/features-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@reviewrouter/features-auth")>()),
  resolveGitHubUserAuthorizationAppSlug: () => "connection-test",
}));
vi.mock("../../../../platform/database/prisma", () => ({
  getPrisma: mocks.getPrisma,
}));
vi.mock(
  "../../../workspace-access/adapters/server/dashboard-mutations",
  () => ({
    assertDashboardSignedInMutationActor: mocks.actor,
  }),
);
vi.mock(
  "../../../workflow-provisioning/adapters/server/codex-seed-script-url",
  () => ({
    resolveReviewRouterPublicWebUrl: () => "https://reviewrouter.example.test",
  }),
);
vi.mock("next-auth/jwt", () => ({ getToken: mocks.token }));
vi.mock("../../../auth/application/auth-deployment", () => ({
  webAuth: { readSession: mocks.readSession },
}));

import { createGitHubConnectionDependencies } from "./github-connection";

const request = new NextRequest(
  "https://reviewrouter.example.test/api/connections/github/begin",
);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.getPrisma.mockReturnValue(mocks.database);
  mocks.centralAuthorityValid.mockReturnValue(true);
  vi.stubEnv("GITHUB_APP_CLIENT_ID", "TEST-client");
  vi.stubEnv("GITHUB_APP_CLIENT_SECRET", "TEST-client-secret");
  vi.stubEnv("AUTH_SECRET", "TEST-auth-secret");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GitHub consent dependency configuration", () => {
  it.each(["GITHUB_APP_CLIENT_ID", "GITHUB_APP_CLIENT_SECRET", "AUTH_SECRET"])(
    "refuses missing or blank %s before constructing dependencies",
    (name) => {
      for (const value of [undefined, "", " \t\r\n"]) {
        vi.stubEnv(name, value);
        expect(() => createGitHubConnectionDependencies(request)).toThrowError(
          expect.objectContaining({ code: "connection-unavailable" }),
        );
        expect(mocks.getPrisma).not.toHaveBeenCalled();
        expect(mocks.store).not.toHaveBeenCalled();
        expect(mocks.oauth).not.toHaveBeenCalled();
        expect(mocks.actor).not.toHaveBeenCalled();
        expect(mocks.token).not.toHaveBeenCalled();
      }
    },
  );

  it("preserves configured credential bytes and defers principal reads until requested", async () => {
    vi.stubEnv("GITHUB_APP_CLIENT_SECRET", " TEST-client-secret ");
    vi.stubEnv("AUTH_SECRET", " TEST-auth-secret ");
    const dependencies = createGitHubConnectionDependencies(request);
    expect(mocks.getPrisma).toHaveBeenCalledOnce();
    expect(mocks.store).toHaveBeenCalledWith(mocks.database);
    expect(mocks.oauth).toHaveBeenCalledWith(
      {
        appSlug: "connection-test",
        clientId: "TEST-client",
        callbackUrl:
          "https://reviewrouter.example.test/api/connections/github/callback",
      },
      " TEST-client-secret ",
    );
    expect(mocks.actor).not.toHaveBeenCalled();
    expect(mocks.token).not.toHaveBeenCalled();
    mocks.actor.mockResolvedValue({
      userId: "TEST-user",
      sourceProvider: "github",
      externalUserId: "123",
    });
    mocks.token.mockResolvedValue({
      scmSessionId: "11111111-1111-4111-8111-111111111111",
      sourceProvider: "github",
      externalUserId: "123",
    });
    await expect(dependencies.principals.read()).resolves.toEqual({
      userId: "TEST-user",
      sessionId: "11111111-1111-4111-8111-111111111111",
    });
    expect(mocks.token).toHaveBeenCalledWith({
      req: request,
      secret: " TEST-auth-secret ",
    });
  });

  it("uses the persisted central generation without decoding a native JWT", async () => {
    const dependencies = createGitHubConnectionDependencies(request);
    const sessionId = "c" + "a".repeat(24);
    const localPrincipal = {
      userId: "TEST-user",
      sessionId,
      centralBinding: {
        bindingId: "TEST-binding",
        bindingRevision: "1",
        accountRevision: "1",
        securityEpoch: "1",
        attachmentGeneration: "1",
      },
    };
    const authenticated = {
      central: {
        user: { userId: localPrincipal.userId },
        session: {
          sessionId,
          bindingId: "TEST-binding",
          bindingRevision: 1n,
          accountRevision: 1n,
          securityEpoch: 1n,
          attachmentGeneration: 1n,
        },
      },
      authority: { valid: mocks.centralAuthorityValid },
    };
    mocks.readSession.mockResolvedValue(authenticated);
    mocks.actor.mockResolvedValue({
      sourceProvider: null,
      localPrincipal,
    });
    const actor = await dependencies.principals.read();
    expect(actor).toEqual({
      userId: "TEST-user",
      sessionId,
      centralAuthorityValid: expect.any(Function),
    });
    expect(actor?.centralAuthorityValid?.()).toBe(true);
    mocks.centralAuthorityValid.mockReturnValue(false);
    expect(actor?.centralAuthorityValid?.()).toBe(false);
    await expect(dependencies.principals.read()).resolves.toBeNull();
    mocks.centralAuthorityValid.mockReturnValue(true);
    mocks.readSession.mockResolvedValue({
      ...authenticated,
      central: {
        ...authenticated.central,
        session: {
          ...authenticated.central.session,
          sessionId: "c" + "b".repeat(24),
        },
      },
    });
    await expect(dependencies.principals.read()).resolves.toBeNull();
    mocks.readSession.mockResolvedValue(authenticated);
    for (const invalid of [
      null,
      "c" + "a".repeat(23),
      sessionId + " ",
      "11111111-1111-4111-8111-111111111111",
    ]) {
      mocks.actor.mockResolvedValue({
        sourceProvider: null,
        localPrincipal: { ...localPrincipal, sessionId: invalid },
      });
      await expect(dependencies.principals.read()).resolves.toBeNull();
    }
    mocks.actor.mockResolvedValue({
      sourceProvider: null,
      localPrincipal: { ...localPrincipal, centralBinding: null },
    });
    await expect(dependencies.principals.read()).resolves.toBeNull();
    expect(mocks.token).not.toHaveBeenCalled();
  });

  it("does not accept a central ID as a native JWT generation", async () => {
    const dependencies = createGitHubConnectionDependencies(request);
    mocks.actor.mockResolvedValue({
      userId: "TEST-user",
      sourceProvider: "github",
      externalUserId: "123",
    });
    for (const scmSessionId of [
      "c" + "a".repeat(24),
      "11111111-1111-3111-8111-111111111111",
      "11111111-1111-4111-7111-111111111111",
    ]) {
      mocks.token.mockResolvedValue({
        scmSessionId,
        sourceProvider: "github",
        externalUserId: "123",
      });
      await expect(dependencies.principals.read()).resolves.toBeNull();
    }
  });
});
