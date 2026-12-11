import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WebAuthSession } from "../../application/composition";
import { getDashboardMutationStatus } from "./dashboard-principal";

const mocks = vi.hoisted(() => ({
  readSession: vi.fn<() => Promise<WebAuthSession>>(),
  readDashboardUserByLocalId: vi.fn(),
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

function identitySession(): WebAuthSession {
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
        expiresAt: new Date("2030-01-01T00:00:00Z"),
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
});
