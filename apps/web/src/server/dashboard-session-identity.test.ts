import type { Session } from "next-auth";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSessionSourceIdentity } from "./dashboard-session-identity";

const gitlabUser = {
  sourceProvider: "gitlab" as const,
  externalUserId: "123",
  sourceLogin: "gitlab-user",
};
const expires = "2026-12-01T00:00:00.000Z";

afterEach(() => vi.unstubAllEnvs());

describe("dashboard GitLab instance identity", () => {
  it("does not fill an older GitLab session from current configuration or GitHub metadata", () => {
    vi.stubEnv("GITLAB_OAUTH_BASE_URL", "https://current.example.test");
    const session: Session = {
      expires,
      user: { ...gitlabUser, githubUserId: "999", githubLogin: "other-owner" },
    };
    expect(readSessionSourceIdentity(session)).toBeNull();
  });

  it.each([null, "", "   "])(
    "refuses a present unusable GitLab instance %j",
    (sourceInstance) => {
      expect(
        readSessionSourceIdentity({
          expires,
          user: { ...gitlabUser, sourceInstance },
        }),
      ).toBeNull();
    },
  );

  it("retains the signed exact instance when the deployment's configured instance changes", () => {
    vi.stubEnv("GITLAB_OAUTH_BASE_URL", "https://later.example.test");
    expect(
      readSessionSourceIdentity({
        expires,
        user: {
          ...gitlabUser,
          sourceInstance: "https://original.example.test/team",
        },
      }),
    ).toMatchObject({
      sourceProvider: "gitlab",
      externalUserId: "123",
      sourceInstance: "https://original.example.test/team",
    });
  });

  it("preserves the existing native GitHub legacy-session compatibility", () => {
    expect(
      readSessionSourceIdentity({
        expires,
        user: { githubUserId: "123", githubLogin: "github-user" },
      }),
    ).toMatchObject({
      sourceProvider: "github",
      externalUserId: "123",
      sourceInstance: null,
    });
  });
});
