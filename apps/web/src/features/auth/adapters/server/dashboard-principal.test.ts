import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WebAuthSession } from "../../application/composition";
import {
  dashboardSignInPath,
  dashboardSignInRedirectWhenSignedOut,
  getDashboardMutationStatus,
} from "./dashboard-principal";

const mocks = vi.hoisted(() => ({
  readSession: vi.fn<() => Promise<WebAuthSession>>(),
  readDashboardUserByLocalId: vi.fn(),
  referer: vi.fn<() => string | null>(),
}));

vi.mock("next/headers", () => ({
  headers: async () => ({ get: () => mocks.referer() }),
}));

vi.mock("../../application/auth-deployment", () => ({
  webAuth: {
    environment: () => ({ configured: true, missing: [] }),
    readSession: mocks.readSession,
  },
}));
vi.mock("./dashboard-user-source", () => ({
  readDashboardUserByLocalId: mocks.readDashboardUserByLocalId,
  readDashboardUserBySourceIdentity: vi.fn(),
}));
vi.mock("../../../../platform/database/prisma", () => ({ getPrisma: vi.fn() }));
vi.mock("../../../dashboard-mutations/server", () => ({
  DashboardMutationRefusedError: class extends Error {},
}));

function identitySession(
  expiresAt = new Date("2030-01-01T00:00:00Z"),
): WebAuthSession {
  return {
    session: { user: { name: "Your account" }, expires: "" },
    sessionId: "session-1",
    central: {
      user: {
        userId: "local-user",
        primaryEmail: null,
        avatarUrl: "https://avatars.githubusercontent.com/u/1",
      },
      session: {
        userId: "local-user",
        sessionId: "session-1",
        tokenDigest: "a".repeat(64),
        bindingId: "binding-1",
        bindingRevision: 1n,
        accountRevision: 1n,
        securityEpoch: 1n,
        attachmentGeneration: 1n,
        expiresAt,
      },
    } as never,
    authority: { valid: () => true },
  };
}

describe("dashboard display identity of an Identity session", () => {
  beforeEach(() => {
    mocks.readSession.mockImplementation(async () => identitySession());
  });

  it("shows the local owner's GitHub login and avatar", async () => {
    mocks.readDashboardUserByLocalId.mockResolvedValue({
      id: "local-user",
      githubUserId: "1",
      githubLogin: "octocat",
    });

    await expect(getDashboardMutationStatus()).resolves.toMatchObject({
      signedIn: true,
      sourceProvider: null,
      sourceLogin: "octocat",
      sourceAvatarUrl: "https://avatars.githubusercontent.com/u/1",
      githubLogin: "octocat",
    });
  });

  it("keeps the neutral label for an owner without GitHub", async () => {
    mocks.readDashboardUserByLocalId.mockResolvedValue({
      id: "local-user",
      githubUserId: null,
      githubLogin: null,
    });

    await expect(getDashboardMutationStatus()).resolves.toMatchObject({
      signedIn: true,
      sourceLogin: "Your account",
      githubLogin: null,
    });
  });

  it("accepts a session renewed between its two reads, never a shortened one", async () => {
    const [earlier, later] = [
      new Date("2030-01-01T00:00:00Z"),
      new Date("2030-01-01T00:05:00Z"),
    ];
    mocks.readDashboardUserByLocalId.mockResolvedValue({
      id: "local-user",
      githubUserId: null,
      githubLogin: null,
    });
    mocks.readSession
      .mockResolvedValueOnce(identitySession(earlier))
      .mockResolvedValueOnce(identitySession(later));
    await expect(getDashboardMutationStatus()).resolves.toMatchObject({
      signedIn: true,
    });
    mocks.readSession
      .mockResolvedValueOnce(identitySession(later))
      .mockResolvedValueOnce(identitySession(earlier));
    await expect(getDashboardMutationStatus()).rejects.toThrow(
      "dashboard_session_changed",
    );
  });
});

describe("sign-in return for a server action after the session ended", () => {
  const origin = "https://reviewrouter.org";

  it("keeps only a same-origin page as the destination", () => {
    const signIn = (referer: string | null) =>
      new URL(dashboardSignInPath(referer, origin), origin).searchParams.get(
        "callbackUrl",
      );
    expect(signIn(origin + "/dashboard/setup?workspace=w#x")).toBe(
      "/dashboard/setup?workspace=w",
    );
    expect(signIn("https://evil.example/dashboard")).toBe("/dashboard");
    expect(signIn("https://reviewrouter.org.evil.example/x")).toBe(
      "/dashboard",
    );
    expect(signIn(origin + "//evil.example/x")).toBe("/dashboard");
    expect(signIn(origin + "/auth/signin?callbackUrl=%2Fx")).toBe("/dashboard");
    expect(signIn(origin + "/api/auth/session")).toBe("/dashboard");
    expect(signIn("not a url")).toBe("/dashboard");
    expect(signIn(null)).toBe("/dashboard");
    expect(dashboardSignInPath(origin + "/x", undefined)).toBe(
      "/auth/signin?callbackUrl=%2Fdashboard",
    );
  });

  describe("redirect decision", () => {
    beforeEach(() => {
      vi.stubEnv("REVIEW_ROUTER_ENABLE_DASHBOARD_MUTATIONS", "1");
      vi.stubEnv("NEXTAUTH_URL", origin);
      mocks.referer.mockReturnValue(origin + "/dashboard/setup");
      mocks.readSession.mockReset();
    });

    it("sends a browser without a session to sign-in", async () => {
      mocks.readSession.mockResolvedValue({
        session: null,
        sessionId: null,
        central: null,
        authority: null,
      });
      await expect(dashboardSignInRedirectWhenSignedOut()).resolves.toBe(
        "/auth/signin?callbackUrl=%2Fdashboard%2Fsetup",
      );
    });

    it("never redirects a live session, an unreadable session or a disabled dashboard", async () => {
      // A redirect here would loop: sign-in returns a signed-in browser.
      mocks.readSession.mockResolvedValue(identitySession());
      await expect(dashboardSignInRedirectWhenSignedOut()).resolves.toBeNull();
      mocks.readSession.mockRejectedValue(new Error("unavailable"));
      await expect(dashboardSignInRedirectWhenSignedOut()).resolves.toBeNull();
      vi.stubEnv("REVIEW_ROUTER_ENABLE_DASHBOARD_MUTATIONS", "0");
      mocks.readSession.mockResolvedValue({
        session: null,
        sessionId: null,
        central: null,
        authority: null,
      });
      await expect(dashboardSignInRedirectWhenSignedOut()).resolves.toBeNull();
    });
  });
});
