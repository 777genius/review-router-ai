import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../auth/auth-deployment", () => ({ webAuth: {} }));
vi.mock("./dashboard-mutations", () => ({
  assertDashboardSignedInMutationActor: vi.fn(),
  assertDashboardWorkspaceAdminMutationAllowed: vi.fn(),
}));
vi.mock("./dashboard-principal", () => ({
  assertDashboardActorCurrent: vi.fn(),
}));
vi.mock("./prisma", () => ({ getPrisma: vi.fn() }));
import { gitLabProductConfiguration } from "./gitlab-connection";

afterEach(() => vi.unstubAllEnvs());
describe("GitLab product configuration", () => {
  it("does not reuse native sign-in client credentials when product consent is missing or partial", () => {
    vi.stubEnv("GITLAB_OAUTH_BASE_URL", "https://gitlab.example.test");
    vi.stubEnv("GITLAB_CLIENT_ID", "TEST_native_client");
    vi.stubEnv("GITLAB_CLIENT_SECRET", "TEST_native_secret");
    vi.stubEnv("GITLAB_PRODUCT_OAUTH_BASE_URL", "");
    vi.stubEnv("GITLAB_PRODUCT_OAUTH_CLIENT_ID", "");
    vi.stubEnv("GITLAB_PRODUCT_OAUTH_CLIENT_SECRET", "");
    expect(gitLabProductConfiguration()).toBeNull();
    vi.stubEnv("GITLAB_PRODUCT_OAUTH_BASE_URL", "https://gitlab.example.test");
    vi.stubEnv("GITLAB_PRODUCT_OAUTH_CLIENT_ID", "TEST_product_client");
    expect(gitLabProductConfiguration()).toBeNull();
  });

  it("uses one dedicated normalized TEST instance and the fixed product callback", () => {
    vi.stubEnv("NODE_ENV", "production");
    const environment: NodeJS.ProcessEnv = {
      NODE_ENV: "test",
      NEXTAUTH_URL: "http://127.0.0.1:18184",
      GITLAB_PRODUCT_OAUTH_BASE_URL: "http://localhost:18185/",
      GITLAB_PRODUCT_OAUTH_CLIENT_ID: "TEST_product_client",
      GITLAB_PRODUCT_OAUTH_CLIENT_SECRET: "TEST_product_secret",
    };
    expect(gitLabProductConfiguration(environment)).toEqual({
      configuration: {
        providerInstance: "http://localhost:18185",
        clientId: "TEST_product_client",
        callbackUrl: "http://127.0.0.1:18184/api/connections/gitlab/callback",
      },
      clientSecret: "TEST_product_secret",
    });
  });

  it("keeps a plaintext TEST deployment unavailable under the production validator", () => {
    const environment: NodeJS.ProcessEnv = {
      NODE_ENV: "production",
      NEXTAUTH_URL: "https://reviewrouter.example.test",
      GITLAB_PRODUCT_OAUTH_BASE_URL: "http://localhost:18185",
      GITLAB_PRODUCT_OAUTH_CLIENT_ID: "TEST_product_client",
      GITLAB_PRODUCT_OAUTH_CLIENT_SECRET: "TEST_product_secret",
    };
    expect(gitLabProductConfiguration(environment)).toBeNull();
    expect(
      gitLabProductConfiguration({
        ...environment,
        NEXTAUTH_URL: "http://127.0.0.1:18184",
        GITLAB_PRODUCT_OAUTH_BASE_URL: "https://gitlab.example.test",
      }),
    ).toBeNull();
    expect(
      gitLabProductConfiguration({
        ...environment,
        GITLAB_PRODUCT_OAUTH_BASE_URL: "https://gitlab.example.test",
      })?.configuration.callbackUrl,
    ).toBe("https://reviewrouter.example.test/api/connections/gitlab/callback");
  });
});
