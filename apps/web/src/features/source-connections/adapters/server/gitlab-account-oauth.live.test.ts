import { describe, expect, it } from "vitest";
import { OpenIdGitLabConnectionOAuth } from "@reviewrouter/features-auth/gitlab-connection";
import {
  GitLabInstallationGateway,
  discoverGitLabAccountProjects,
} from "@reviewrouter/features-gitlab-integration";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const enabled = process.env.GITLAB_LIVE_OAUTH_TEST === "1";
if (
  enabled &&
  (process.env.CI !== "true" || !process.env.GITLAB_LIVE_OAUTH_BUNDLE)
)
  throw new Error("disposable_gitlab_live_oauth_fixture_required");

describe.skipIf(!enabled)("GitLab.com OAuth account discovery", () => {
  it("exchanges a real one-use consent, discovers the selected project, and refreshes the grant", async () => {
    const bundle = JSON.parse(
      Buffer.from(process.env.GITLAB_LIVE_OAUTH_BUNDLE!, "base64").toString(
        "utf8",
      ),
    ) as {
      clientId: string;
      clientSecret: string;
      callbackUrl: string;
      code: string;
      state: string;
      verifier: string;
    };
    const configuration = {
      sourceBaseUrl: "https://gitlab.com" as const,
      clientId: bundle.clientId,
      callbackUrl: bundle.callbackUrl,
    };
    const oauth = new OpenIdGitLabConnectionOAuth(
      configuration,
      bundle.clientSecret,
    );
    const grant = await oauth.exchange({
      code: bundle.code,
      state: bundle.state,
      claim: {
        scope: "api",
        configuration,
        state: bundle.state,
        verifier: bundle.verifier,
      },
    });
    let token = grant.accessToken;
    try {
      const list = async () =>
        discoverGitLabAccountProjects(
          { page: 1, perPage: 50, search: "rr-custody-ci-1797247056162" },
          {
            accountProjects: new GitLabInstallationGateway({
              token,
              tokenAuthMode: "bearer",
              instance: gitLabDotCom(),
            }),
          },
        );
      const before = await list();
      expect(
        before.repositories.some(
          (repository) =>
            repository.externalRepositoryId === "90292267" &&
            repository.sourceBaseUrl === "https://gitlab.com",
        ),
      ).toBe(true);
      const refreshed = await oauth.refresh({
        scope: "api",
        kind: "refresh",
        authorizationId: "disposable",
        revision: 1,
        attemptId: "disposable",
        externalUserId: grant.externalUserId,
        refreshToken: grant.refreshToken,
      });
      token = refreshed.accessToken;
      expect(refreshed.externalUserId).toBe(grant.externalUserId);
      expect(
        (await list()).repositories.some(
          (repository) => repository.externalRepositoryId === "90292267",
        ),
      ).toBe(true);
    } finally {
      await fetch("https://gitlab.com/oauth/revoke", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: bundle.clientId,
          client_secret: bundle.clientSecret,
          token,
        }),
      }).catch(() => undefined);
    }
  }, 30_000);
});
