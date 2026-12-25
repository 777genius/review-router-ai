import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@reviewrouter/platform-db";
import { createGitLabProtectedReviewStores } from "./protected-review-composition";
import { PrismaGitLabProtectedReviewDispatch } from "./prisma-gitlab-protected-review-dispatch";
import { PrismaGitLabProtectedPublisherCredentialReader } from "./prisma-gitlab-protected-publisher-credential";

const prisma = {} as PrismaClient;
const env = {
  REVIEW_ROUTER_GITLAB_PROTECTED_REVIEW_ENABLED: "true",
  REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "x".repeat(32),
};
describe("protected GitLab API composition", () => {
  it("stays disabled by default", () => {
    expect(
      createGitLabProtectedReviewStores({
        env: {},
        prisma,
        exchangeConfigured: true,
      }),
    ).toBeUndefined();
    expect(
      createGitLabProtectedReviewStores({
        env: { ...env, REVIEW_ROUTER_GITLAB_PROTECTED_REVIEW_ENABLED: "false" },
        prisma,
        exchangeConfigured: true,
      }),
    ).toBeUndefined();
  });
  it("composes the durable admission and credential readers together", () => {
    const result = createGitLabProtectedReviewStores({
      env,
      prisma,
      exchangeConfigured: true,
    });
    expect(result?.protectedDispatches).toBeInstanceOf(
      PrismaGitLabProtectedReviewDispatch,
    );
    expect(result?.protectedPublisherCredentials).toBeInstanceOf(
      PrismaGitLabProtectedPublisherCredentialReader,
    );
  });
  it.each([
    { REVIEW_ROUTER_GITLAB_OIDC_ISSUER: "https://attacker.test" },
    { REVIEW_ROUTER_GITLAB_OIDC_JWKS_URL: "https://attacker.test/keys" },
    { REVIEW_ROUTER_GITLAB_API_BASE_URL: "https://attacker.test/api/v4" },
    { REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "short" },
    { REVIEW_ROUTER_GITLAB_PROTECTED_REVIEW_ENABLED: "yes" },
  ])("fails closed for unsafe protected configuration", (override) => {
    expect(() =>
      createGitLabProtectedReviewStores({
        env: { ...env, ...override },
        prisma,
        exchangeConfigured: true,
      }),
    ).toThrow("gitlab_protected_review_config_invalid");
  });
  it("requires the database and session verifier", () => {
    expect(() =>
      createGitLabProtectedReviewStores({ env, exchangeConfigured: true }),
    ).toThrow("gitlab_protected_review_config_invalid");
    expect(() =>
      createGitLabProtectedReviewStores({
        env,
        prisma,
        exchangeConfigured: false,
      }),
    ).toThrow("gitlab_protected_review_config_invalid");
  });
});
