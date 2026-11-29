import type { PrismaClient } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readDashboardUserBySource } from "./dashboard-user-source";

vi.mock("./prisma", () => ({ getPrisma: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("dashboard source association", () => {
  function fixture(legacyId: bigint | null, grantId: bigint) {
    vi.stubEnv("GITHUB_APP_SLUG", "reviewrouter");
    const findUnique = vi.fn().mockResolvedValue({
      user: {
        id: "local-user",
        githubUserId: legacyId,
        githubLogin: legacyId === null ? null : "legacy-login",
        githubAuthorizations: [
          { githubUserId: grantId, githubLogin: "consented-login" },
        ],
      },
    });
    return {
      prisma: { userExternalIdentity: { findUnique } } as unknown as Pick<
        PrismaClient,
        "userExternalIdentity"
      >,
      findUnique,
    };
  }

  it("reads the local user's explicit GitHub association without changing a GitLab sign-in identity", async () => {
    const { prisma, findUnique } = fixture(null, 123n);
    await expect(
      readDashboardUserBySource(
        "gitlab",
        "gitlab-7",
        "https://gitlab.example.test",
        prisma,
      ),
    ).resolves.toEqual({
      id: "local-user",
      githubUserId: "123",
      githubLogin: "consented-login",
    });
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          provider_externalUserId: {
            provider: "gitlab",
            externalUserId: "gitlab-7",
          },
          providerInstance: "https://gitlab.example.test",
        },
      }),
    );
  });

  it("refuses conflicting retained native and grant owners before projecting usable GitHub metadata", async () => {
    const { prisma } = fixture(456n, 123n);
    await expect(
      readDashboardUserBySource("github", "456", null, prisma),
    ).rejects.toThrow("github_connection_owner_conflict");
  });

  it.each([null, "", "   "])(
    "refuses an unscoped GitLab session before a user lookup (%j)",
    async (sourceInstance) => {
      const { prisma, findUnique } = fixture(null, 123n);
      await expect(
        readDashboardUserBySource("gitlab", "gitlab-7", sourceInstance, prisma),
      ).resolves.toBeNull();
      expect(findUnique).not.toHaveBeenCalled();
    },
  );

  it("does not retry without the exact GitLab instance after a namespaced lookup misses", async () => {
    const { prisma, findUnique } = fixture(null, 123n);
    findUnique.mockResolvedValue(null);
    await expect(
      readDashboardUserBySource(
        "gitlab",
        "gitlab-7",
        "https://other.example.test",
        prisma,
      ),
    ).resolves.toBeNull();
    expect(findUnique).toHaveBeenCalledTimes(1);
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          provider_externalUserId: {
            provider: "gitlab",
            externalUserId: "gitlab-7",
          },
          providerInstance: "https://other.example.test",
        },
      }),
    );
  });
});
