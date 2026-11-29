import { describe, expect, it } from "vitest";
import { parseNextAuthGitLabProfile } from "../interface/next/gitlab-profile";

describe("parseNextAuthGitLabProfile", () => {
  it("maps GitLab profile ids and login fallback deterministically", () => {
    expect(
      parseNextAuthGitLabProfile(
        {
          id: 123,
          nickname: "gitlab-maintainer",
          email: "maintainer@example.com",
          avatar_url: "https://gitlab.com/uploads/avatar.png",
        },
        "https://gitlab.example.test/team/",
      ),
    ).toMatchObject({
      provider: "gitlab",
      providerInstance: "https://gitlab.example.test/team",
      externalUserId: "123",
      login: "gitlab-maintainer",
      primaryEmail: "maintainer@example.com",
      avatarUrl: "https://gitlab.com/uploads/avatar.png",
    });
  });

  it("fails fast when GitLab omits an identity or login", () => {
    expect(() =>
      parseNextAuthGitLabProfile(
        { username: "maintainer" },
        "https://gitlab.example.test",
      ),
    ).toThrow("gitlab_profile_external_user_id_missing");
    expect(() =>
      parseNextAuthGitLabProfile({ id: 123 }, "https://gitlab.example.test"),
    ).toThrow("gitlab_profile_login_missing");
  });

  it("takes the instance only from trusted callback configuration", () => {
    const identity = parseNextAuthGitLabProfile(
      {
        id: 123,
        username: "gitlab-maintainer",
        providerInstance: "https://untrusted.example.test",
        sourceInstance: "https://untrusted.example.test",
        web_url: "https://untrusted.example.test/gitlab-maintainer",
      },
      "https://trusted.example.test/gitlab/",
    );
    expect(identity.providerInstance).toBe(
      "https://trusted.example.test/gitlab",
    );
    expect(identity.primaryEmail).toBeNull();
  });
});
