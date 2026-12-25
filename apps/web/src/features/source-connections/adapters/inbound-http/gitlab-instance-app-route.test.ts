import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  register: vi.fn(),
}));
vi.mock("../../../workspace-access/server", () => ({
  assertDashboardSignedInMutationActor: mocks.actor,
}));
vi.mock("../../../dashboard-mutations/server", () => ({
  createDashboardRateLimitPolicy: vi.fn(),
}));
vi.mock("../../../../platform/database/prisma", () => ({
  getPrisma: vi.fn(),
}));
vi.mock("@reviewrouter/features-gitlab-integration", async (load) => ({
  ...(await load<object>()),
  registerGitLabInstanceApp: mocks.register,
}));

import { handleGitLabInstanceAppPost } from "./gitlab-instance-app-route";

const origin = "https://reviewrouter.example.test";
const post = (requestOrigin: string) =>
  new Request(`${origin}/api/connections/gitlab/instances`, {
    method: "POST",
    body: "url=https%3A%2F%2Fgitlab.acme.example&clientId=a&clientSecret=b",
    headers: {
      origin: requestOrigin,
      "content-type": "application/x-www-form-urlencoded",
    },
  });

afterEach(() => vi.unstubAllEnvs());

describe("GitLab instance app registration route", () => {
  it("stays off without the flag and the deny list, and refuses other origins", async () => {
    mocks.actor.mockResolvedValue({ userId: "user-1" });
    vi.stubEnv("REVIEW_ROUTER_PUBLIC_WEB_URL", origin);
    vi.stubEnv("REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY", "k".repeat(32));
    expect((await handleGitLabInstanceAppPost(post(origin))).status).toBe(404);
    vi.stubEnv("REVIEW_ROUTER_GITLAB_INSTANCES_ENABLED", "1");
    expect((await handleGitLabInstanceAppPost(post(origin))).status).toBe(404);
    vi.stubEnv("REVIEW_ROUTER_GITLAB_INSTANCES_DENIED_CIDRS", "192.0.2.1/32");
    // Enabled, but not for this user.
    vi.stubEnv("REVIEW_ROUTER_GITLAB_INSTANCES_ALLOWED_USERS", "user-2");
    expect((await handleGitLabInstanceAppPost(post(origin))).status).toBe(404);
    vi.stubEnv("REVIEW_ROUTER_GITLAB_INSTANCES_ALLOWED_USERS", "user-1");
    const refused = await handleGitLabInstanceAppPost(
      post("https://evil.example.test"),
    );
    expect(refused.headers.get("location")).toContain("result=unavailable");
    expect(mocks.register).not.toHaveBeenCalled();
  });
});
