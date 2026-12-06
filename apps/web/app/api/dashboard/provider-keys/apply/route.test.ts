import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  assertDashboardWorkspaceAdminMutationAllowed: vi.fn(),
  assertProviderApiKeyWorkspaceGranted: vi.fn(),
  assertWorkspaceFeatureEntitlement: vi.fn(),
  createProviderApiKeyServiceDependencies: vi.fn(),
  audit: vi.fn(),
  githubSecrets: {
    getRepositoryActionsPublicKey: vi.fn(),
    putEncryptedRepositorySecret: vi.fn(),
  },
}));

vi.mock(
  "../../../../../src/features/workspace-access/adapters/server/dashboard-mutations",
  () => ({
    assertDashboardWorkspaceAdminMutationAllowed:
      mocks.assertDashboardWorkspaceAdminMutationAllowed,
  }),
);

vi.mock("@reviewrouter/features-entitlements", async (importOriginal) => ({
  // dashboard-mutations/server.ts loads the rate-limit policy, which reads these at load time.
  freeBetaLimits: (
    await importOriginal<typeof import("@reviewrouter/features-entitlements")>()
  ).freeBetaLimits,
  assertWorkspaceFeatureEntitlement: mocks.assertWorkspaceFeatureEntitlement,
  PrismaEntitlementRepository: class PrismaEntitlementRepository {},
}));

vi.mock("../../../../../src/platform/database/prisma", () => ({
  getPrisma: () => ({}),
}));

vi.mock(
  "../../../../../src/features/provider-setup/adapters/server/provider-api-keys",
  () => ({
    assertProviderApiKeyWorkspaceGranted:
      mocks.assertProviderApiKeyWorkspaceGranted,
    createProviderApiKeyServiceDependencies:
      mocks.createProviderApiKeyServiceDependencies,
  }),
);

vi.mock("@reviewrouter/platform-config", () => ({
  requireGitHubAppPrivateKey: () => "fake-private-key",
}));

describe("POST /api/dashboard/provider-keys/apply", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GITHUB_APP_ID = "123";
    process.env.REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY =
      "fake-encryption-key-that-is-at-least-32-chars";
    mocks.assertDashboardWorkspaceAdminMutationAllowed.mockResolvedValue({
      actor: "user:admin",
    });
    mocks.assertProviderApiKeyWorkspaceGranted.mockResolvedValue(undefined);
    mocks.assertWorkspaceFeatureEntitlement.mockResolvedValue(undefined);
    mocks.githubSecrets.getRepositoryActionsPublicKey.mockResolvedValue({
      keyId: "github-key-id",
      key: Buffer.from("0123456789abcdef0123456789abcdef").toString("base64"),
    });
    mocks.githubSecrets.putEncryptedRepositorySecret.mockResolvedValue({
      status: "accepted",
    });
    mocks.createProviderApiKeyServiceDependencies.mockReturnValue({
      audit: { record: mocks.audit },
      providerApiKeys: {
        findEncryptedApiKey: vi.fn(),
        findConnectedRepositoryIds: vi.fn().mockResolvedValue([]),
        prepareApply: vi.fn().mockResolvedValue({
          operationId: "operation_1",
          keyVersion: 1,
          repositoryIds: ["repo_1"],
        }),
        markRepositoryApplying: vi.fn().mockResolvedValue(true),
        recordRepositoryResult: vi.fn().mockResolvedValue("recorded"),
        markRepositoryReconciliationNeeded: vi.fn(),
        findState: vi.fn(),
      },
      providerApiKeyRepositories: {
        findRepositoryTargets: vi.fn().mockResolvedValue([
          {
            repositoryId: "repo_1",
            repositoryFullName: "acme/one",
            githubInstallationId: "101",
            githubRepositoryId: "201",
            owner: "acme",
            repo: "one",
          },
        ]),
      },
      storageCipher: {
        encrypt: (value: string) => `encrypted:${value}`,
        decrypt: (value: string) => value,
      },
      githubSecrets: mocks.githubSecrets,
      classifyError: () => "github_request_failed",
      lock: {
        withLock: (
          _key: string,
          _ttlMs: number,
          run: (lease: { isOwned(): Promise<boolean> }) => Promise<unknown>,
        ) => run({ isOwned: async () => true }),
      },
    });
  });

  it("applies a customer's MiMo key without an operator workspace grant", async () => {
    mocks.assertProviderApiKeyWorkspaceGranted.mockRejectedValue(
      new Error("provider_key_workspace_grant_required"),
    );

    const response = await POST(request());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      providerType: "mimo",
      results: [{ repositoryId: "repo_1", status: "applied" }],
    });
    expect(mocks.assertProviderApiKeyWorkspaceGranted).not.toHaveBeenCalled();
    expect(
      mocks.githubSecrets.putEncryptedRepositorySecret,
    ).toHaveBeenCalledWith(
      expect.objectContaining({ secretName: "MIMO_TOKEN_PLAN_API_KEY" }),
    );
  });

  it("rejects an oversized chunked key body before authorization and stops reading", async () => {
    let pulled = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled++;
          controller.enqueue(new Uint8Array(128 * 1024).fill(32));
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const response = await POST(
      new Request("http://localhost/api/dashboard/provider-keys/apply", {
        method: "POST",
        body,
        ...{ duplex: "half" },
      }),
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "json_invalid" });
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThanOrEqual(3);
    expect(
      mocks.assertDashboardWorkspaceAdminMutationAllowed,
    ).not.toHaveBeenCalled();
    expect(
      mocks.createProviderApiKeyServiceDependencies,
    ).not.toHaveBeenCalled();
  });

  it("rejects an oversized declared body without pulling it", async () => {
    const pull = vi.fn();
    const cancel = vi.fn();
    const response = await POST(
      new Request("http://localhost/api/dashboard/provider-keys/apply", {
        method: "POST",
        headers: { "content-length": String(256 * 1024 + 1) },
        body: new ReadableStream({ pull, cancel }, { highWaterMark: 0 }),
        ...{ duplex: "half" },
      }),
    );
    expect(response.status).toBe(400);
    expect(pull).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    expect(
      mocks.assertDashboardWorkspaceAdminMutationAllowed,
    ).not.toHaveBeenCalled();
  });

  it("accepts a fully escaped maximum-length key and 100 real-sized IDs before the unchanged authorization gate", async () => {
    mocks.assertDashboardWorkspaceAdminMutationAllowed.mockRejectedValue(
      new Error("workspace_admin_forbidden"),
    );
    const key = "\\u0001".repeat(16 * 1024);
    const repositoryIds = Array.from(
      { length: 100 },
      (_, index) => `repository_${String(index).padStart(4, "0")}`,
    );
    const body = `{"workspaceId":"workspace_1","providerType":"mimo","apiKey":"${key}","repositoryIds":${JSON.stringify(repositoryIds)}}`;
    expect(Buffer.byteLength(body)).toBeGreaterThan(96 * 1024);
    const response = await POST(
      new Request("http://localhost/api/dashboard/provider-keys/apply", {
        method: "POST",
        body,
      }),
    );
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: "workspace_admin_forbidden",
    });
    expect(
      mocks.assertDashboardWorkspaceAdminMutationAllowed,
    ).toHaveBeenCalledWith("workspace_1");
    expect(
      mocks.createProviderApiKeyServiceDependencies,
    ).not.toHaveBeenCalled();
  });

  it("keeps OpenRouter batch apply independent of an operator grant", async () => {
    mocks.assertProviderApiKeyWorkspaceGranted.mockRejectedValue(
      new Error("provider_key_workspace_grant_required"),
    );

    const response = await POST(request("openrouter"));

    expect(response.status).toBe(200);
    expect(mocks.assertProviderApiKeyWorkspaceGranted).not.toHaveBeenCalled();
    expect(
      mocks.githubSecrets.putEncryptedRepositorySecret,
    ).toHaveBeenCalledWith(
      expect.objectContaining({ secretName: "OPENROUTER_API_KEY" }),
    );
  });

  it.each([
    ["dashboard_admin_requires_sign_in", 401],
    ["workspace_admin_forbidden", 403],
  ] as const)("rejects %s before storing a key", async (error, status) => {
    mocks.assertDashboardWorkspaceAdminMutationAllowed.mockRejectedValue(
      new Error(error),
    );

    const response = await POST(request());

    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toEqual({ error });
    expect(
      mocks.createProviderApiKeyServiceDependencies,
    ).not.toHaveBeenCalled();
    expect(
      mocks.githubSecrets.putEncryptedRepositorySecret,
    ).not.toHaveBeenCalled();
  });

  it("audits who replaced the key, never the key", async () => {
    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: expect.any(String),
        actor: "user:admin",
        action: expect.stringMatching(/^provider_api_key\./),
        appliedRepositoryCount: 1,
      }),
    );
  });

  it("refuses a key upload while dashboard changes are off", async () => {
    mocks.assertDashboardWorkspaceAdminMutationAllowed.mockRejectedValue(
      new Error("dashboard_mutations_disabled"),
    );

    const response = await POST(request());

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: "dashboard_mutations_disabled",
    });
    expect(
      mocks.createProviderApiKeyServiceDependencies,
    ).not.toHaveBeenCalled();
  });

  it("rejects the batch before GitHub work when entitlement is denied", async () => {
    mocks.assertWorkspaceFeatureEntitlement.mockRejectedValue(
      new Error(
        "entitlement_denied:provider_key_management:feature_not_enabled_for_plan",
      ),
    );

    const response = await POST(request());

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error:
        "entitlement_denied:provider_key_management:feature_not_enabled_for_plan",
    });
    expect(
      mocks.createProviderApiKeyServiceDependencies,
    ).not.toHaveBeenCalled();
    expect(
      mocks.githubSecrets.putEncryptedRepositorySecret,
    ).not.toHaveBeenCalled();
  });

  it("rejects an inactive workspace entitlement before storing a key", async () => {
    mocks.assertWorkspaceFeatureEntitlement.mockRejectedValue(
      new Error(
        "entitlement_denied:provider_key_management:workspace_entitlement_not_active",
      ),
    );

    const response = await POST(request());

    expect(response.status).toBe(403);
    expect(
      mocks.createProviderApiKeyServiceDependencies,
    ).not.toHaveBeenCalled();
    expect(
      mocks.githubSecrets.putEncryptedRepositorySecret,
    ).not.toHaveBeenCalled();
  });

  it("reuses a saved MiMo key without an operator grant", async () => {
    mocks.assertProviderApiKeyWorkspaceGranted.mockRejectedValue(
      new Error("provider_key_workspace_grant_required"),
    );
    const dependencies = mocks.createProviderApiKeyServiceDependencies();
    dependencies.providerApiKeys.findEncryptedApiKey.mockResolvedValue(
      "encrypted:saved-key",
    );
    mocks.createProviderApiKeyServiceDependencies.mockClear();

    const response = await POST(
      new Request("http://localhost/api/dashboard/provider-keys/apply", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId: "workspace_1",
          providerType: "mimo",
          repositoryIds: ["repo_1"],
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(mocks.assertProviderApiKeyWorkspaceGranted).not.toHaveBeenCalled();
    expect(
      dependencies.providerApiKeys.findEncryptedApiKey,
    ).toHaveBeenCalledWith({
      workspaceId: "workspace_1",
      providerType: "mimo",
    });
    expect(dependencies.providerApiKeys.prepareApply).toHaveBeenCalledWith({
      workspaceId: "workspace_1",
      providerType: "mimo",
      repositoryIds: ["repo_1"],
    });
    expect(
      mocks.githubSecrets.putEncryptedRepositorySecret,
    ).toHaveBeenCalledOnce();
  });

  it("does not write a key for a repository outside the workspace", async () => {
    const dependencies = mocks.createProviderApiKeyServiceDependencies();
    dependencies.providerApiKeyRepositories.findRepositoryTargets.mockResolvedValue(
      [],
    );
    mocks.createProviderApiKeyServiceDependencies.mockClear();

    const response = await POST(request());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      results: [
        {
          repositoryId: "repo_1",
          status: "denied",
          errorReason: "repository_not_allowed",
        },
      ],
    });
    expect(dependencies.providerApiKeys.prepareApply).not.toHaveBeenCalled();
    expect(
      mocks.githubSecrets.putEncryptedRepositorySecret,
    ).not.toHaveBeenCalled();
  });

  it("reports missing provider-key storage configuration as unavailable", async () => {
    mocks.createProviderApiKeyServiceDependencies.mockImplementationOnce(() => {
      throw new Error("missing_env:REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY");
    });

    const response = await POST(request());

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: "provider_key_storage_not_configured",
    });
  });

  it("returns the per-repository success status for a full batch", async () => {
    const response = await POST(request());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      providerType: "mimo",
      results: [
        {
          repositoryId: "repo_1",
          repositoryFullName: "acme/one",
          status: "applied",
          keyVersion: 1,
        },
      ],
    });
    expect(mocks.assertWorkspaceFeatureEntitlement).toHaveBeenCalledWith(
      {
        workspaceId: "workspace_1",
        feature: "provider_key_management",
        actor: "user:admin",
      },
      expect.objectContaining({
        entitlements: expect.anything(),
        auditLog: expect.anything(),
      }),
    );
    expect(
      mocks.githubSecrets.putEncryptedRepositorySecret,
    ).toHaveBeenCalledWith(
      expect.objectContaining({ secretName: "MIMO_TOKEN_PLAN_API_KEY" }),
    );
  });
});

function request(providerType = "mimo"): Request {
  return new Request("http://localhost/api/dashboard/provider-keys/apply", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      workspaceId: "workspace_1",
      providerType,
      apiKey: "fake-mimo-token-plan-key",
      repositoryIds: ["repo_1"],
    }),
  });
}
