import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  register: vi.fn(),
  personal: vi.fn(),
  resolve: vi.fn(),
  findApp: vi.fn(),
  rateLimit: vi.fn(),
}));
vi.mock("../../../workspace-access/server", () => ({
  assertDashboardSignedInMutationActor: mocks.actor,
}));
vi.mock("../../../dashboard-mutations/server", () => ({
  createDashboardRateLimitPolicy: () => ({
    assertGitLabInstanceCheckAllowed: mocks.rateLimit,
  }),
}));
vi.mock("../../../../platform/database/prisma", () => ({
  getPrisma: vi.fn(),
}));
vi.mock("@reviewrouter/features-gitlab-integration", async (load) => ({
  ...(await load<object>()),
  registerGitLabInstanceApp: mocks.register,
  resolveUserGitLabInstance: mocks.resolve,
}));

vi.mock("../../application/register-gitlab-personal-app", () => ({
  registerGitLabPersonalApp: mocks.personal,
}));
vi.mock("../server/gitlab-instance-registry", async (load) => ({
  ...(await load<object>()),
  findGitLabInstanceApp: mocks.findApp,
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
  const enable = () => {
    mocks.actor.mockResolvedValue({ userId: "user-1" });
    vi.stubEnv("REVIEW_ROUTER_PUBLIC_WEB_URL", origin);
    vi.stubEnv("REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY", "k".repeat(32));
    vi.stubEnv("REVIEW_ROUTER_GITLAB_INSTANCES_ENABLED", "1");
    vi.stubEnv("REVIEW_ROUTER_GITLAB_INSTANCES_ALLOWED_USERS", "user-1");
    vi.stubEnv("REVIEW_ROUTER_GITLAB_INSTANCES_DENIED_CIDRS", "192.0.2.1/32");
    mocks.resolve.mockResolvedValue({ baseUrl: "https://gitlab.acme.example" });
    mocks.findApp.mockResolvedValue(null);
    mocks.personal.mockResolvedValue("saved");
  };
  const automatic = (body: string) =>
    new Request(`${origin}/api/connections/gitlab/instances`, {
      method: "POST",
      body,
      headers: { origin, "content-type": "application/x-www-form-urlencoded" },
    });
  it("accepts an explicit temporary-token form and emits only safe result codes", async () => {
    enable();
    const response = await handleGitLabInstanceAppPost(
      automatic(
        "url=https%3A%2F%2Fgitlab.acme.example&registration=create&token=TEST-personal-token",
      ),
    );
    expect(mocks.personal).toHaveBeenCalledWith(
      expect.objectContaining({
        token: "TEST-personal-token",
        action: "create",
        callbackUrl: expect.stringContaining(origin),
      }),
      expect.anything(),
    );
    expect(response.headers.get("location")).toContain("result=saved");
    expect(response.headers.get("location")).not.toContain(
      "TEST-personal-token",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("accepts a selected client ID only during reconciliation", async () => {
    enable();
    await handleGitLabInstanceAppPost(
      automatic(
        "url=https%3A%2F%2Fgitlab.acme.example&registration=reconcile&token=TEST-personal-token&recoveryClientId=TEST-client",
      ),
    );
    expect(mocks.personal).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "reconcile",
        recoveryClientId: "TEST-client",
      }),
      expect.anything(),
    );
  });
  it.each([
    "url=https%3A%2F%2Fgitlab.acme.example&registration=create&token=TEST-personal-token&recoveryClientId=TEST-client",
    "url=https%3A%2F%2Fgitlab.acme.example&registration=create&token=TEST-personal-token&token=TEST-other-token",
    "url=https%3A%2F%2Fgitlab.acme.example&registration=create&token=TEST-personal-token&clientSecret=TEST-secret",
    "url=https%3A%2F%2Fgitlab.acme.example&registration=retry&token=TEST-personal-token",
    "url=https%3A%2F%2Fgitlab.acme.example&registration=create&token=" +
      "x".repeat(4096),
  ])(
    "refuses duplicate, mixed, unknown or oversized form fields",
    async (body) => {
      enable();
      mocks.personal.mockClear();
      mocks.resolve.mockClear();
      const response = await handleGitLabInstanceAppPost(automatic(body));
      expect(response.headers.get("location")).toContain("result=unavailable");
      expect(mocks.personal).not.toHaveBeenCalled();
      expect(mocks.resolve).not.toHaveBeenCalled();
    },
  );
  it("reuses an available approved client before handling the token", async () => {
    enable();
    mocks.personal.mockClear();
    mocks.findApp.mockResolvedValue({ appId: "TEST-approved" });
    const response = await handleGitLabInstanceAppPost(
      automatic(
        "url=https%3A%2F%2Fgitlab.acme.example&registration=create&token=TEST-personal-token",
      ),
    );
    expect(response.headers.get("location")).toContain(
      "result=registration_existing",
    );
    expect(mocks.personal).not.toHaveBeenCalled();
  });
});
