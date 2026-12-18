import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@reviewrouter/platform-db";
import { GitLabReviewRequestedDispatchGateway } from "./gitlab-review-requested-dispatch-gateway";
import { createGitLabReviewDispatch } from "./gitlab-review-dispatch-composition";

const prisma = {} as PrismaClient;
const env = {
  GITLAB_CONNECTION_CLIENT_ID: "client",
  GITLAB_CONNECTION_CLIENT_SECRET: "synthetic-secret",
  REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "x".repeat(32),
  REVIEW_ROUTER_WEB_URL: "https://reviewrouter.example",
  REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}`,
};
describe("GitLab worker dispatch composition", () => {
  it("constructs the existing fenced dispatcher with server-only OAuth", () => {
    expect(createGitLabReviewDispatch({ prisma, env })).toBeInstanceOf(
      GitLabReviewRequestedDispatchGateway,
    );
  });
  it.each([
    { GITLAB_CONNECTION_CLIENT_ID: "" },
    { GITLAB_CONNECTION_CLIENT_SECRET: "" },
    { REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "short" },
    { REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE: "latest" },
    { REVIEW_ROUTER_WEB_URL: "https://user:pass@example.test" },
    { REVIEW_ROUTER_WEB_URL: "https://example.test/prefix" },
    { GITLAB_OAUTH_BASE_URL: "https://attacker.test" },
  ])("rejects missing or unsafe worker configuration", (override) => {
    expect(() =>
      createGitLabReviewDispatch({ prisma, env: { ...env, ...override } }),
    ).toThrow();
  });
});
