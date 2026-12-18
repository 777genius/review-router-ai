import { describe, expect, it } from "vitest";
import {
  deriveGitLabWebhookSecret,
  gitLabWebhookConfigurationDigest,
  verifyGitLabWebhookSecret,
} from "./gitlab-webhook-secret";

const env = {
  REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "synthetic-secret-".repeat(3),
};
describe("GitLab project webhook secret", () => {
  it("binds a readiness receipt to the endpoint, owner and current secret", () => {
    const input = {
      projectId: "42",
      apiBaseUrl: "https://api.example.test",
      workspaceId: "workspace",
      userId: "user",
      authorizationId: "grant",
    };
    const digest = gitLabWebhookConfigurationDigest(input, env);
    expect(digest).toMatch(/^[a-f0-9]{64}$/u);
    for (const changed of [
      { ...input, projectId: "43" },
      { ...input, apiBaseUrl: "https://other.example.test" },
      { ...input, workspaceId: "other" },
      { ...input, userId: "other" },
      { ...input, authorizationId: "other" },
    ])
      expect(gitLabWebhookConfigurationDigest(changed, env)).not.toBe(digest);
    expect(
      gitLabWebhookConfigurationDigest(input, {
        REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "another-secret-".repeat(3),
      }),
    ).not.toBe(digest);
  });
  it("derives stable, independent project credentials", () => {
    const secret = deriveGitLabWebhookSecret("42", env);
    expect(secret).toMatch(/^[a-f0-9]{64}$/u);
    expect(deriveGitLabWebhookSecret("42", env)).toBe(secret);
    expect(deriveGitLabWebhookSecret("43", env)).not.toBe(secret);
    expect(
      verifyGitLabWebhookSecret({ projectId: "42", provided: secret, env }),
    ).toBe(true);
    expect(
      verifyGitLabWebhookSecret({ projectId: "43", provided: secret, env }),
    ).toBe(false);
    expect(
      verifyGitLabWebhookSecret({ projectId: "42", provided: "bad", env }),
    ).toBe(false);
  });
  it("rejects unconfigured custody and malformed project identities", () => {
    expect(() => deriveGitLabWebhookSecret("42", {})).toThrow(
      "gitlab_webhook_secret_unavailable",
    );
    expect(() => deriveGitLabWebhookSecret("../42", env)).toThrow(
      "gitlab_webhook_project_invalid",
    );
  });
});
