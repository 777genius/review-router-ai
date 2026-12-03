import type { Profile } from "next-auth";
import type { JWT } from "next-auth/jwt";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authOptions } from "./auth-options";

vi.mock("../../../platform/database/prisma", () => ({ getPrisma: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const user = { id: "framework-user" };
const githubProfile: Profile & {
  readonly id: number;
  readonly login: string;
} = { id: 123, login: "native-github" };
const gitlabProfile: Profile & {
  readonly id: number;
  readonly username: string;
} = { id: 456, username: "native-gitlab" };

describe("SCM consent generation in ordinary sign-in", () => {
  it("creates a new generation only on an authenticated native provider callback", async () => {
    const callback = authOptions.callbacks?.jwt;
    if (!callback) throw new Error("jwt_callback_required");
    const first = await callback({
      token: {},
      user,
      account: { provider: "github", providerAccountId: "123", type: "oauth" },
      profile: githubProfile,
    });
    const original = first.scmSessionId;
    expect(original).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
    const rolling = await callback({
      token: { ...first },
      user,
      account: null,
    });
    expect(rolling.scmSessionId).toBe(original);
    const next = await callback({
      token: { ...first },
      user,
      account: { provider: "gitlab", providerAccountId: "456", type: "oauth" },
      profile: gitlabProfile,
    });
    expect(next.scmSessionId).not.toBe(original);
    expect(next.sourceProvider).toBe("gitlab");
    expect(next.externalUserId).toBe("456");
  });

  it("preserves older sessions without granting consent through rolling or caller-supplied update data", async () => {
    const callback = authOptions.callbacks?.jwt;
    if (!callback) throw new Error("jwt_callback_required");
    const legacy: JWT = {
      sourceProvider: "github",
      externalUserId: "123",
      githubUserId: "123",
      githubLogin: "legacy",
    };
    const result = await callback({
      token: { ...legacy },
      user,
      account: null,
      trigger: "update",
      session: { scmSessionId: "caller-chosen-generation" },
    });
    expect(result).toEqual(legacy);
    expect(result).not.toHaveProperty("scmSessionId");
  });

  it("does not expose consent generations or server credentials in the public session", async () => {
    const callback = authOptions.callbacks?.session;
    if (!callback) throw new Error("session_callback_required");
    const result = await callback({
      session: {
        user: { name: "Native user", email: null, image: null },
        expires: "2026-12-01T00:00:00.000Z",
      },
      user: {
        id: "framework-user",
        email: "test@example.test",
        emailVerified: null,
      },
      token: {
        sourceProvider: "github",
        externalUserId: "123",
        githubUserId: "123",
        githubLogin: "native-github",
        scmSessionId: "private-generation",
        accessToken: "private-access-token",
        refreshToken: "private-refresh-token",
      },
      newSession: {},
      trigger: "update",
    });
    expect(result.user).toMatchObject({
      sourceProvider: "github",
      externalUserId: "123",
      githubLogin: "native-github",
    });
    expect(JSON.stringify(result)).not.toContain("private-");
  });
});
