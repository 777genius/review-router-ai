import { describe, expect, it, vi } from "vitest";
import { installProtectedGitLabAccountProject } from "./install-protected-gitlab-account-project";

function fixture() {
  let completed = false;
  const managedName = `reviewrouter/managed-${"a".repeat(32)}`;
  const publisher = {
    attemptId: "147f7ae7-4166-4244-9dcc-3306d1e77f76",
    accountId: "57",
    tokenId: "88",
    installationId: "installation",
    phase: "completed" as const,
  };
  const project = {
    projectId: "42",
    fullName: "team/project",
    name: "project",
    defaultBranch: "main",
    webUrl: "https://gitlab.com/team/project",
    visibility: "private" as const,
    archived: false,
  };
  const candidate = {
    changed: false,
    protectedBranch: managedName,
    configSha: "a".repeat(40),
    configRefUri: "gitlab.com/team/project//.gitlab-ci.yml@refs/heads/main",
    prepared: {
      baseSha: "a".repeat(40),
      files: [
        { path: ".gitlab-ci.yml", action: "update" as const, content: "safe" },
      ],
    },
  };
  const gateway = {
    resolveSelectedAccountProject: vi.fn().mockResolvedValue(project),
    assertNoUnclaimedManagedBranch: vi.fn(),
    inspectManagedReviewBranchBase: vi
      .fn()
      .mockResolvedValue({ baseSha: "b".repeat(40), baseHasRootCi: true }),
    prepareProtectedReviewSetup: vi.fn().mockResolvedValue(candidate),
    createSetupMergeRequest: vi.fn().mockResolvedValue({
      iid: "5",
      webUrl: "https://gitlab.com/team/project/-/merge_requests/5",
    }),
    assertProjectReviewVariablesAbsent: vi.fn(),
    createProjectReviewVariable: vi.fn(),
    assertProtectedProjectPublisher: vi.fn(),
  };
  const accounts = {
    createAccount: vi.fn().mockResolvedValue({ accountId: "57" }),
    addDeveloper: vi.fn(),
    createToken: vi
      .fn()
      .mockResolvedValue({ tokenId: "88", token: "synthetic-bot-token" }),
    revokeToken: vi.fn(),
  };
  const journal = {
    capturePermissionReceipt: vi.fn().mockResolvedValue(null),
    suspendForPermissionLoss: vi.fn(),
    findReusable: vi
      .fn()
      .mockImplementation(async () => (completed ? publisher : null)),
    begin: vi.fn().mockResolvedValue({
      attemptId: "147f7ae7-4166-4244-9dcc-3306d1e77f76",
      username: "reviewrouter_147f7ae7416642449dcc3306d1e77f76",
    }),
    transition: vi.fn(),
    requireRepair: vi.fn(),
    resume: vi.fn(),
    completeInstallation: vi.fn().mockImplementation(async () => {
      completed = true;
    }),
    readManagedBranch: vi.fn().mockResolvedValue({
      name: managedName,
      baseSha: "b".repeat(40),
      commitSha: "a".repeat(40),
      runtimeImage: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}`,
      baseHasRootCi: true,
      state: "ready",
    }),
    claimManagedBranch: vi.fn(),
    advanceManagedBranch: vi.fn(),
    beginRotation: vi
      .fn()
      .mockResolvedValue("147f7ae7-4166-4244-9dcc-3306d1e77f77"),
    recordRotationToken: vi.fn(),
    recordRotationFile: vi.fn(),
    completeRotation: vi.fn(),
  };
  const credentials = {
    assertConfigured: vi.fn(),
    save: vi.fn(),
    readForSetup: vi.fn(),
    replace: vi.fn(),
  };
  const inventory = {
    requestStartedAt: vi
      .fn()
      .mockResolvedValue(new Date("2026-12-14T12:00:00Z")),
    assertProjectsNotOwned: vi.fn(),
    recordProtected: vi.fn(async (value) => {
      if (value.completion.kind === "new") await journal.completeInstallation();
      else await journal.resume();
      return { installationId: "installation" };
    }),
  };
  const input = {
    projectId: "42",
    workspaceId: "workspace",
    sourceBaseUrl: "https://gitlab.com",
    runtimeImage: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}`,
    apiBaseUrl: "https://api.example",
    audience: "reviewrouter",
    lease: {
      kind: "ready" as const,
      userId: "user",
      authorizationId: "auth",
      revision: 3,
      externalUserId: "7",
      scope: "api" as const,
      accessToken: "user-oauth",
      accessTokenExpiresAt: new Date("2026-12-14T13:00:00Z"),
    },
  };
  const dependencies = {
    gateway,
    accounts,
    branch: { create: vi.fn(), reconcileCreate: vi.fn(), protect: vi.fn() },
    journal,
    credentials,
    inventory,
    webhook: { ensure: vi.fn() },
    assertCurrent: vi.fn(),
    now: () => new Date("2026-12-14T12:00:00Z"),
  };
  const run = () =>
    installProtectedGitLabAccountProject(
      input as Parameters<typeof installProtectedGitLabAccountProject>[0],
      dependencies as unknown as Parameters<
        typeof installProtectedGitLabAccountProject
      >[1],
    );
  return {
    run,
    gateway,
    accounts,
    branch: dependencies.branch,
    journal,
    credentials,
    inventory,
    webhook: dependencies.webhook,
    candidate,
    input,
    assertCurrent: dependencies.assertCurrent,
  };
}
describe("protected GitLab account installation", () => {
  it("stops before setup mutations when an unclaimed managed-name branch exists", async () => {
    const f = fixture();
    f.gateway.assertNoUnclaimedManagedBranch.mockRejectedValueOnce(
      new Error("gitlab_branch_conflict"),
    );
    await expect(f.run()).rejects.toThrow("gitlab_branch_conflict");
    expect(f.gateway.inspectManagedReviewBranchBase).not.toHaveBeenCalled();
    expect(f.journal.begin).not.toHaveBeenCalled();
    expect(f.accounts.createAccount).not.toHaveBeenCalled();
    expect(f.gateway.createProjectReviewVariable).not.toHaveBeenCalled();
    expect(f.branch.create).not.toHaveBeenCalled();
    expect(f.webhook.ensure).not.toHaveBeenCalled();
  });
  it("repairs a failed webhook after installation without creating another bot", async () => {
    const f = fixture();
    f.webhook.ensure.mockRejectedValueOnce(
      new Error("gitlab_webhook_setup_unavailable"),
    );
    await expect(f.run()).rejects.toThrow("gitlab_webhook_setup_unavailable");
    expect(f.journal.completeInstallation).toHaveBeenCalledOnce();
    expect(f.journal.requireRepair).not.toHaveBeenCalled();
    f.journal.findReusable.mockResolvedValue({
      attemptId: "147f7ae7-4166-4244-9dcc-3306d1e77f76",
      accountId: "57",
      tokenId: "88",
      installationId: "installation",
      phase: "completed",
    });
    f.credentials.readForSetup.mockResolvedValue({
      token: "synthetic-bot-token",
      expiresAt: new Date("2027-01-01T00:00:00Z"),
    });
    await expect(f.run()).resolves.toMatchObject({
      result: { mode: "protected_setup_ready" },
    });
    expect(f.gateway.assertNoUnclaimedManagedBranch).toHaveBeenCalledTimes(1);
    expect(f.accounts.createAccount).toHaveBeenCalledOnce();
    expect(f.accounts.createToken).toHaveBeenCalledOnce();
    expect(f.webhook.ensure).toHaveBeenCalledTimes(2);
  });
  it("does not provision a bot when managed branch preflight fails", async () => {
    const f = fixture();
    f.gateway.inspectManagedReviewBranchBase.mockRejectedValueOnce(
      new Error("gitlab_protected_ci_lint_invalid"),
    );
    await expect(f.run()).rejects.toThrow("gitlab_protected_ci_lint_invalid");
    expect(f.accounts.createAccount).not.toHaveBeenCalled();
    expect(f.credentials.save).not.toHaveBeenCalled();
    expect(f.inventory.recordProtected).not.toHaveBeenCalled();
    expect(f.webhook.ensure).not.toHaveBeenCalled();
  });
  it("creates and attests the managed branch before enabling its webhook", async () => {
    const f = fixture();
    const name = `reviewrouter/managed-${"a".repeat(32)}`;
    f.journal.readManagedBranch.mockResolvedValue(null);
    f.journal.claimManagedBranch.mockResolvedValue({
      name,
      baseSha: "b".repeat(40),
      commitSha: null,
      runtimeImage: f.input.runtimeImage,
      baseHasRootCi: true,
      state: "create_pending",
    });
    f.branch.create.mockResolvedValue({ commitSha: "a".repeat(40) });
    await expect(f.run()).resolves.toMatchObject({
      result: { mode: "protected_setup_ready" },
    });
    expect(f.branch.create).toHaveBeenCalledOnce();
    expect(f.branch.protect).toHaveBeenCalledOnce();
    expect(f.journal.advanceManagedBranch).toHaveBeenCalledTimes(2);
    expect(
      f.journal.advanceManagedBranch.mock.invocationCallOrder[1],
    ).toBeLessThan(f.webhook.ensure.mock.invocationCallOrder[0]!);
  });
  it("creates one project bot, stores its token server-side, and writes only nonsecret variables", async () => {
    const f = fixture();
    const result = await f.run();
    expect(result).toEqual({
      installationId: "installation",
      result: { mode: "protected_setup_ready" },
    });
    expect(f.credentials.save).toHaveBeenCalledWith(
      expect.objectContaining({
        token: "synthetic-bot-token",
        projectId: "42",
        accountId: "57",
      }),
    );
    expect(
      f.gateway.createProjectReviewVariable.mock.calls.map(
        ([value]) => value.key,
      ),
    ).toEqual(["REVIEWROUTER_API_URL", "REVIEWROUTER_ID_TOKEN_AUDIENCE"]);
    expect(
      JSON.stringify(f.gateway.createProjectReviewVariable.mock.calls),
    ).not.toContain("synthetic-bot-token");
    expect(JSON.stringify(result)).not.toContain("synthetic-bot-token");
    expect(f.journal.completeInstallation).toHaveBeenCalledOnce();
    expect(f.webhook.ensure).toHaveBeenCalledWith({
      projectId: "42",
      sourceBaseUrl: "https://gitlab.com",
      apiBaseUrl: "https://api.example",
      workspaceId: "workspace",
      userId: "user",
      authorizationId: "auth",
    });
  });
  it("revalidates and reuses a previously completed publisher", async () => {
    const f = fixture();
    f.journal.findReusable.mockResolvedValue({
      attemptId: "147f7ae7-4166-4244-9dcc-3306d1e77f76",
      accountId: "57",
      tokenId: "88",
      installationId: "installation",
      phase: "completed",
    });
    f.credentials.readForSetup.mockResolvedValue({
      token: "synthetic-bot-token",
      expiresAt: new Date("2027-01-01T00:00:00Z"),
    });
    expect(await f.run()).toMatchObject({
      installationId: "installation",
      result: { mode: "protected_setup_ready" },
    });
    expect(f.accounts.createAccount).not.toHaveBeenCalled();
    expect(f.gateway.createProjectReviewVariable).not.toHaveBeenCalled();
    expect(f.gateway.assertProtectedProjectPublisher).toHaveBeenCalledOnce();
    expect(f.journal.resume).toHaveBeenCalledOnce();
    expect(f.webhook.ensure).toHaveBeenCalledOnce();
  });
  it("marks the attempt for repair and does not expose the token when custody fails", async () => {
    const f = fixture();
    f.credentials.save.mockRejectedValueOnce(
      new Error("sensitive-provider-detail"),
    );
    await expect(f.run()).rejects.toThrow(
      "gitlab_project_setup_repair_required",
    );
    expect(f.journal.requireRepair).toHaveBeenCalledOnce();
    expect(f.gateway.createProjectReviewVariable).not.toHaveBeenCalled();
    expect(f.inventory.recordProtected).not.toHaveBeenCalled();
  });
  it("renews a near-expiry protected publisher during a verified reconnect", async () => {
    const f = fixture();
    f.journal.findReusable.mockResolvedValue({
      attemptId: "147f7ae7-4166-4244-9dcc-3306d1e77f76",
      accountId: "57",
      tokenId: "88",
      installationId: "installation",
      phase: "completed",
    });
    f.credentials.readForSetup.mockResolvedValue({
      token: "old-bot-token",
      expiresAt: new Date("2026-12-20T00:00:00Z"),
    });
    f.accounts.createToken.mockResolvedValue({
      tokenId: "89",
      token: "new-bot-token",
    });
    await expect(f.run()).resolves.toMatchObject({
      result: { mode: "protected_setup_ready" },
    });
    expect(f.credentials.replace).toHaveBeenCalledWith(
      expect.objectContaining({
        oldTokenId: "88",
        tokenId: "89",
        token: "new-bot-token",
      }),
    );
    expect(f.accounts.revokeToken).toHaveBeenCalledWith({
      projectId: "42",
      accountId: "57",
      tokenId: "88",
    });
    expect(f.journal.completeRotation).toHaveBeenCalledOnce();
    expect(f.credentials.replace.mock.invocationCallOrder[0]).toBeLessThan(
      f.accounts.revokeToken.mock.invocationCallOrder[0]!,
    );
  });
  it("replaces an expired publisher only after verifying its identity", async () => {
    const f = fixture();
    f.journal.findReusable.mockResolvedValue({
      attemptId: "147f7ae7-4166-4244-9dcc-3306d1e77f76",
      accountId: "57",
      tokenId: "88",
      installationId: "installation",
      phase: "completed",
    });
    f.credentials.readForSetup.mockResolvedValue({
      token: "expired-bot-token",
      expiresAt: new Date("2026-12-10T00:00:00Z"),
    });
    f.accounts.createToken.mockResolvedValue({
      tokenId: "89",
      token: "new-bot-token",
    });
    f.gateway.assertProtectedProjectPublisher.mockRejectedValueOnce(
      new Error("identity mismatch"),
    );
    await expect(f.run()).rejects.toThrow("identity mismatch");
    expect(f.accounts.createToken).not.toHaveBeenCalled();
    await expect(f.run()).resolves.toMatchObject({
      result: { mode: "protected_setup_ready" },
    });
    expect(f.credentials.replace).toHaveBeenCalledWith(
      expect.objectContaining({ oldTokenId: "88", tokenId: "89" }),
    );
    expect(f.accounts.revokeToken).toHaveBeenCalledWith({
      projectId: "42",
      accountId: "57",
      tokenId: "88",
    });
  });
  it("keeps publication paused when replacement custody fails", async () => {
    const f = fixture();
    f.journal.findReusable.mockResolvedValue({
      attemptId: "147f7ae7-4166-4244-9dcc-3306d1e77f76",
      accountId: "57",
      tokenId: "88",
      installationId: "installation",
      phase: "completed",
    });
    f.credentials.readForSetup.mockResolvedValue({
      token: "old-bot-token",
      expiresAt: new Date("2026-12-20T00:00:00Z"),
    });
    f.accounts.createToken.mockResolvedValue({
      tokenId: "89",
      token: "new-bot-token",
    });
    f.credentials.replace.mockRejectedValue(new Error("secret failure"));
    await expect(f.run()).rejects.toThrow(
      "gitlab_project_setup_repair_required",
    );
    expect(f.journal.requireRepair).toHaveBeenCalledOnce();
    expect(f.accounts.revokeToken).not.toHaveBeenCalled();
    expect(f.journal.completeRotation).not.toHaveBeenCalled();
  });
  it("checks ownership before branch preflight and creation", async () => {
    const f = fixture();
    f.inventory.assertProjectsNotOwned.mockRejectedValue(
      new Error("already_owned"),
    );
    await expect(f.run()).rejects.toThrow("already_owned");
    expect(f.gateway.inspectManagedReviewBranchBase).not.toHaveBeenCalled();
    expect(f.accounts.createAccount).not.toHaveBeenCalled();
  });
  it("stops concurrent installation when the existing journal claim refuses", async () => {
    const f = fixture();
    f.journal.begin.mockRejectedValue(
      new Error("gitlab_project_setup_existing_or_repair_required"),
    );
    await expect(f.run()).rejects.toThrow(
      "gitlab_project_setup_existing_or_repair_required",
    );
    expect(f.accounts.createAccount).not.toHaveBeenCalled();
    expect(f.gateway.createProjectReviewVariable).not.toHaveBeenCalled();
  });
  it("suspends only the captured permission receipt on definitive access loss", async () => {
    const f = fixture();
    f.gateway.resolveSelectedAccountProject.mockRejectedValue(
      new Error("gitlab_api_error_403"),
    );
    await expect(f.run()).rejects.toThrow("gitlab_project_permission_required");
    expect(f.journal.suspendForPermissionLoss).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "42",
        workspaceId: "workspace",
        receipt: null,
      }),
    );
    expect(f.accounts.createAccount).not.toHaveBeenCalled();
    expect(f.inventory.recordProtected).not.toHaveBeenCalled();
  });
  it("passes rename and publisher resume together to atomic inventory completion", async () => {
    const f = fixture();
    const receipt = {
      attemptId: "147f7ae7-4166-4244-9dcc-3306d1e77f76",
      accountId: "57",
      tokenId: "88",
      installationId: "installation",
      phase: "completed",
      recordedFullName: "old/project",
    };
    f.journal.findReusable.mockResolvedValue(receipt);
    f.credentials.readForSetup.mockResolvedValue({
      token: "synthetic",
      expiresAt: new Date("2027-01-01T00:00:00Z"),
    });
    await f.run();
    expect(f.inventory.recordProtected).toHaveBeenCalledWith(
      expect.objectContaining({
        renameInstallation: {
          id: "installation",
          oldNamespacePath: "old/project",
        },
        completion: {
          kind: "resume",
          identity: expect.objectContaining({ fullName: "team/project" }),
          receipt,
        },
      }),
    );
    expect(f.accounts.createAccount).not.toHaveBeenCalled();
  });
  it("keeps a failed atomic inventory completion repairable without enabling webhook", async () => {
    const f = fixture();
    f.inventory.recordProtected.mockRejectedValue(
      new Error("workspace_deleting"),
    );
    await expect(f.run()).rejects.toThrow("workspace_deleting");
    expect(f.journal.requireRepair).toHaveBeenCalledOnce();
    expect(f.branch.create).not.toHaveBeenCalled();
    expect(f.webhook.ensure).not.toHaveBeenCalled();
  });
  it("stops before project reads when the connection grant has changed", async () => {
    const f = fixture();
    f.assertCurrent.mockRejectedValue(new Error("gitlab_connection_changed"));
    await expect(f.run()).rejects.toThrow("gitlab_connection_changed");
    expect(f.gateway.resolveSelectedAccountProject).not.toHaveBeenCalled();
    expect(f.accounts.createAccount).not.toHaveBeenCalled();
  });
});
