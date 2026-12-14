import { describe, expect, it } from "vitest";
import {
  deriveGitLabWebhookSecret,
  verifyGitLabWebhookSecret,
} from "./gitlab-webhook-secret";

const env = {
  REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "synthetic-secret-".repeat(3),
};
describe("GitLab project webhook secret", () => {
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
