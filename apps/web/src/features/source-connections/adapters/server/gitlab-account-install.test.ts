import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import type { PrismaGitLabInstallationInventory } from "./gitlab-installation-inventory";
import type {
  GitLabInstallationGateway,
  GitLabProjectServiceAccounts,
} from "@reviewrouter/features-gitlab-integration";
import type { GitLabConnectionLease } from "@reviewrouter/features-auth/gitlab-connection";
import { installGitLabAccountProject } from "./gitlab-account-install";

const attemptId = "01234567-89ab-4cde-8fab-0123456789ab";
const lease: GitLabConnectionLease = {
  kind: "ready",
  scope: "api",
  userId: "user",
  authorizationId: "auth",
  revision: 3,
  externalUserId: "7",
  accessToken: "human_oauth_secret",
  accessTokenExpiresAt: new Date("2030-01-01T00:00:00Z"),
};
const project = {
  projectId: "42",
  fullName: "group/project",
  name: "project",
  defaultBranch: "main",
  webUrl: "https://gitlab.com/group/project",
  visibility: "private" as const,
  archived: false,
};
function fixture() {
  const gateway = {
    resolveSelectedAccountProject: vi.fn(async () => project),
    getProjectSettings: vi.fn(async () => ({
      ...project,
      ciConfigPath: null,
      hasRootCiConfig: false,
      canEditProjectSettings: true,
      canCreateMergeRequest: true,
    })),
    lintCiConfig: vi.fn(
      async (): Promise<{ valid: boolean; errors: string[] }> => ({
        valid: true,
        errors: [],
      }),
    ),
    assertProjectReviewVariablesAbsent: vi.fn(async () => {}),
    createEncryptedProjectPublisher: vi.fn(async () => "encrypted-key-secret"),
    replaceEncryptedProjectPublisher: vi.fn(async () => {}),
    assertExistingProjectPublisher: vi.fn<
      GitLabInstallationGateway["assertExistingProjectPublisher"]
    >(async () => undefined),
    createProjectReviewVariable: vi.fn<
      GitLabInstallationGateway["createProjectReviewVariable"]
    >(async () => {}),
    updateProjectCiConfigPath: vi.fn(async () => {}),
    listGroupProjects: vi.fn(),
    getProjectSettingsByPathOrId: vi.fn(),
    validateSetupMergeRequest: vi.fn(),
    createSetupMergeRequest: vi.fn(),
  };
  const accounts = {
    createAccount: vi.fn(async () => ({ accountId: "57" })),
    addDeveloper: vi.fn(async () => {}),
    createToken: vi.fn(async () => ({
      tokenId: "81",
      token: "publisher_secret",
    })),
    revokeToken: vi.fn(async () => {}),
  };
  const journal = {
    capturePermissionReceipt: vi.fn(async () => ({
      id: "receipt",
      version: "123",
    })),
    suspendForPermissionLoss: vi.fn(async () => {}),
    findReusable: vi.fn(
      async (): Promise<{
        attemptId: string;
        accountId: string;
        tokenId: string;
        installationId: string;
        phase: "completed" | "suspended";
        recordedFullName?: string | undefined;
      } | null> => null,
    ),
    resume: vi.fn(async () => {}),
    completeInstallation: vi.fn(async () => {}),
    begin: vi.fn(async () => ({
      attemptId,
      username: `reviewrouter_${attemptId.replaceAll("-", "")}`,
    })),
    transition: vi.fn(async () => {}),
    requireRepair: vi.fn(async () => {}),
    beginRotation: vi.fn(async () => "147f7ae7-4166-4244-9dcc-3306d1e77f76"),
    recordRotationToken: vi.fn(async () => {}),
    recordRotationFile: vi.fn(async () => {}),
    completeRotation: vi.fn(async () => {}),
  };
  const transaction = {} as Prisma.TransactionClient;
  const inventory = {
    requestStartedAt: vi.fn(async () => new Date("2026-12-13T00:00:00Z")),
    assertProjectsNotOwned: vi.fn(async () => {}),
    record: vi.fn(
      async (
        input: Parameters<PrismaGitLabInstallationInventory["record"]>[0],
      ) => {
        await input.finalize?.(transaction, "install_1");
        return { installationId: "install_1" };
      },
    ),
  };
  const assertCurrent = vi.fn(async () => {});
  const dependencies = {
    gateway: gateway as unknown as GitLabInstallationGateway,
    accounts: accounts as unknown as GitLabProjectServiceAccounts,
    journal,
    inventory,
    assertCurrent,
    now: () => new Date("2026-12-13T12:00:00Z"),
  };
  const input = {
    workspaceId: "workspace",
    projectId: "42",
    lease,
    controlProjectPath: "reviewrouter/control",
    apiBaseUrl: "https://api.example.test",
    audience: "reviewrouter",
  };
  return {
    gateway,
    accounts,
    journal,
    inventory,
    assertCurrent,
    dependencies,
    input,
  };
}

describe("automatic GitLab account project install", () => {
  it.each([
    "gitlab_project_permission_required",
    "gitlab_api_error_403",
    "gitlab_api_error_404",
  ])(
    "suspends only the grant owner's managed project after %s",
    async (code) => {
      const f = fixture();
      f.gateway.resolveSelectedAccountProject.mockRejectedValueOnce(
        new Error(code),
      );
      await expect(
        installGitLabAccountProject(f.input, f.dependencies),
      ).rejects.toThrow("gitlab_project_permission_required");
      expect(f.journal.suspendForPermissionLoss).toHaveBeenCalledWith({
        projectId: "42",
        workspaceId: "workspace",
        userId: "user",
        authorizationId: "auth",
        authorizationRevision: 3,
        receipt: { id: "receipt", version: "123" },
      });
      expect(f.inventory.record).not.toHaveBeenCalled();
      expect(f.accounts.createAccount).not.toHaveBeenCalled();
    },
  );
  it("suspends a managed project after GitLab confirms it is archived", async () => {
    const f = fixture();
    f.gateway.resolveSelectedAccountProject.mockRejectedValueOnce(
      new Error("gitlab_project_archived"),
    );
    await expect(
      installGitLabAccountProject(f.input, f.dependencies),
    ).rejects.toThrow("gitlab_project_archived");
    expect(f.journal.suspendForPermissionLoss).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "42",
        receipt: { id: "receipt", version: "123" },
      }),
    );
    expect(f.inventory.record).not.toHaveBeenCalled();
    expect(f.accounts.createAccount).not.toHaveBeenCalled();
  });
  it.each(["gitlab_api_error_401", "gitlab_api_error_500", "network_timeout"])(
    "does not infer a permission loss from %s",
    async (code) => {
      const f = fixture();
      f.gateway.resolveSelectedAccountProject.mockRejectedValueOnce(
        new Error(code),
      );
      await expect(
        installGitLabAccountProject(f.input, f.dependencies),
      ).rejects.toThrow(code);
      expect(f.journal.suspendForPermissionLoss).not.toHaveBeenCalled();
    },
  );
  it("revalidates a renamed project and atomically requests inventory reconciliation", async () => {
    const f = fixture();
    f.journal.findReusable.mockResolvedValueOnce({
      attemptId,
      accountId: "57",
      tokenId: "81",
      installationId: "install_1",
      phase: "completed",
      recordedFullName: "old/project",
    });
    await installGitLabAccountProject(f.input, f.dependencies);
    expect(f.inventory.assertProjectsNotOwned).toHaveBeenCalledWith(
      expect.objectContaining({ expectedInstallationId: "install_1" }),
    );
    expect(f.inventory.record).toHaveBeenCalledWith(
      expect.objectContaining({
        renameInstallation: {
          id: "install_1",
          oldNamespacePath: "old/project",
        },
      }),
    );
    expect(f.journal.resume).toHaveBeenCalledOnce();
    expect(f.accounts.createAccount).not.toHaveBeenCalled();
  });
  it("revalidates an existing legacy control source without creating another bot", async () => {
    const f = fixture();
    f.journal.findReusable.mockResolvedValueOnce({
      attemptId,
      accountId: "57",
      tokenId: "81",
      installationId: "install_1",
      phase: "completed",
    });
    f.gateway.assertExistingProjectPublisher
      .mockRejectedValueOnce(new Error("gitlab_project_setup_repair_required"))
      .mockResolvedValueOnce(undefined);
    await installGitLabAccountProject(
      {
        ...f.input,
        controlProjectPath:
          "https://raw.githubusercontent.com/777genius/review-router-ai/main/deploy/gitlab/reviewrouter.yml",
        legacyControlProjectPath: "777genius/review-router",
      },
      f.dependencies,
    );
    expect(f.gateway.assertExistingProjectPublisher).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        controlProjectPath: "777genius/review-router",
      }),
    );
    expect(f.accounts.createAccount).not.toHaveBeenCalled();
    expect(f.journal.resume).toHaveBeenCalledOnce();
  });
  it.each(["2026-12-17T00:00:00Z", "2026-12-12T00:00:00Z"])(
    "renews an encrypted publisher expiring %s when a verified project is reconnected",
    async (expiresAt) => {
      const f = fixture();
      const receipt = {
        attemptId,
        accountId: "57",
        tokenId: "81",
        installationId: "install_1",
        phase: "suspended" as const,
      };
      f.journal.findReusable.mockResolvedValueOnce(receipt);
      f.gateway.assertExistingProjectPublisher.mockImplementationOnce(
        async (value) => {
          value.onPublisherValidated?.({
            encrypted: true,
            expiresAt: new Date(expiresAt),
          });
          return undefined;
        },
      );
      f.accounts.createToken.mockResolvedValueOnce({
        tokenId: "82",
        token: "replacement_secret",
      });
      await installGitLabAccountProject(f.input, f.dependencies);
      expect(f.journal.resume).toHaveBeenCalledOnce();
      expect(f.journal.beginRotation).toHaveBeenCalledWith(
        expect.objectContaining({ attemptId, tokenId: "81" }),
      );
      expect(f.gateway.replaceEncryptedProjectPublisher).toHaveBeenCalledWith(
        expect.objectContaining({ oldTokenId: "81", newTokenId: "82" }),
      );
      expect(f.accounts.revokeToken).toHaveBeenCalledWith({
        projectId: "42",
        accountId: "57",
        tokenId: "81",
      });
      expect(f.journal.completeRotation).toHaveBeenCalledOnce();
    },
  );
  it("does not rotate a legacy manual-token installation", async () => {
    const f = fixture();
    f.journal.findReusable.mockResolvedValueOnce({
      attemptId,
      accountId: "57",
      tokenId: "81",
      installationId: "install_1",
      phase: "completed",
    });
    f.gateway.assertExistingProjectPublisher.mockImplementationOnce(
      async (value) => {
        value.onPublisherValidated?.({
          encrypted: false,
          expiresAt: new Date("2026-12-17T00:00:00Z"),
        });
      },
    );
    await installGitLabAccountProject(f.input, f.dependencies);
    expect(f.journal.beginRotation).not.toHaveBeenCalled();
  });
  it("uses one selected project, only project variables and stores no credentials in its result or inventory", async () => {
    const f = fixture();
    const result = await installGitLabAccountProject(f.input, f.dependencies);
    expect(result).toMatchObject({
      installationId: "install_1",
      result: { mode: "ci_config_path" },
    });
    expect(f.gateway.resolveSelectedAccountProject).toHaveBeenCalledWith({
      projectId: "42",
      externalUserId: "7",
    });
    expect(f.gateway.assertProjectReviewVariablesAbsent).toHaveBeenCalledWith(
      "42",
    );
    expect(f.accounts.createAccount).toHaveBeenCalledOnce();
    expect(f.gateway.createEncryptedProjectPublisher).toHaveBeenCalledWith({
      projectId: "42",
      accountId: "57",
      tokenId: "81",
      token: "publisher_secret",
    });
    expect(f.gateway.createProjectReviewVariable).toHaveBeenCalledTimes(3);
    expect(
      f.gateway.createProjectReviewVariable.mock.calls.map(([v]) => v.target),
    ).toEqual([
      { kind: "project", id: "42" },
      { kind: "project", id: "42" },
      { kind: "project", id: "42" },
    ]);
    expect(f.inventory.record).toHaveBeenCalledWith(
      expect.objectContaining({
        namespacePath: "group/project",
        sourceKind: "project",
        selectedProjects: [project],
      }),
    );
    expect(f.journal.transition).toHaveBeenLastCalledWith({
      attemptId,
      from: "token_created",
      to: "installing",
    });
    expect(f.journal.completeInstallation).toHaveBeenCalledWith(
      expect.objectContaining({ attemptId, authorizationRevision: 3 }),
      expect.anything(),
    );
    expect(JSON.stringify([result, f.inventory.record.mock.calls])).not.toMatch(
      /publisher_secret|human_oauth_secret|encrypted-key-secret/,
    );
  });
  it("does not create accounts or inventory for discovery-only consent or invalid CI", async () => {
    const f = fixture();
    await expect(
      installGitLabAccountProject(
        { ...f.input, lease: { ...lease, scope: "read_api" } },
        f.dependencies,
      ),
    ).rejects.toThrow("gitlab_setup_consent_required");
    expect(f.gateway.resolveSelectedAccountProject).not.toHaveBeenCalled();
    f.gateway.lintCiConfig.mockResolvedValueOnce({
      valid: false,
      errors: ["bad CI"],
    });
    await expect(
      installGitLabAccountProject(f.input, f.dependencies),
    ).resolves.toMatchObject({
      installationId: null,
      result: { mode: "skipped" },
    });
    expect(f.accounts.createAccount).not.toHaveBeenCalled();
    expect(f.inventory.record).not.toHaveBeenCalled();
  });
  it("revalidates a suspended project and resumes it without creating a second bot or writing variables", async () => {
    const f = fixture();
    const receipt = {
      attemptId,
      accountId: "57",
      tokenId: "81",
      installationId: "install_1",
      phase: "suspended" as const,
    };
    f.journal.findReusable.mockResolvedValueOnce(receipt);
    const result = await installGitLabAccountProject(f.input, f.dependencies);
    expect(result).toEqual({
      installationId: "install_1",
      result: { mode: "already_configured", variablesConfigured: 3 },
    });
    expect(f.gateway.assertExistingProjectPublisher).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "42",
        accountId: "57",
        tokenId: "81",
      }),
    );
    expect(f.journal.resume).toHaveBeenCalledWith(
      expect.objectContaining({ receipt, authorizationRevision: 3 }),
      expect.anything(),
    );
    expect(f.accounts.createAccount).not.toHaveBeenCalled();
    expect(f.gateway.createProjectReviewVariable).not.toHaveBeenCalled();
    expect(f.inventory.record).toHaveBeenCalledWith(
      expect.objectContaining({
        provision: expect.objectContaining({
          results: [
            {
              projectId: "42",
              status: "fulfilled",
              result: {
                mode: "already_configured",
                variablesConfigured: 3,
              },
            },
          ],
        }),
      }),
    );
  });
  it("reuses a previously completed setup when the user repeats the action", async () => {
    const f = fixture();
    f.journal.findReusable.mockResolvedValueOnce({
      attemptId,
      accountId: "57",
      tokenId: "81",
      installationId: "install_1",
      phase: "completed",
    });
    await expect(
      installGitLabAccountProject(f.input, f.dependencies),
    ).resolves.toMatchObject({ result: { mode: "already_configured" } });
    expect(f.journal.resume).toHaveBeenCalledOnce();
    expect(f.accounts.createAccount).not.toHaveBeenCalled();
    expect(f.gateway.createProjectReviewVariable).not.toHaveBeenCalled();
  });
  it("returns an existing setup MR without restoring a suspended receipt", async () => {
    const f = fixture();
    f.journal.findReusable.mockResolvedValueOnce({
      attemptId,
      accountId: "57",
      tokenId: "81",
      installationId: "install_1",
      phase: "suspended",
    });
    const webUrl = "https://gitlab.com/group/project/-/merge_requests/9";
    f.gateway.assertExistingProjectPublisher.mockResolvedValueOnce({
      iid: "9",
      webUrl,
    });
    await expect(
      installGitLabAccountProject(f.input, f.dependencies),
    ).resolves.toMatchObject({
      installationId: "install_1",
      result: { mode: "setup_merge_request", mergeRequestUrl: webUrl },
    });
    expect(f.journal.resume).not.toHaveBeenCalled();
    expect(f.inventory.record).not.toHaveBeenCalled();
    expect(f.accounts.createAccount).not.toHaveBeenCalled();
    expect(f.gateway.createSetupMergeRequest).not.toHaveBeenCalled();
  });

  it("keeps a suspended project denied when provider reconciliation fails", async () => {
    const f = fixture();
    f.journal.findReusable.mockResolvedValueOnce({
      attemptId,
      accountId: "57",
      tokenId: "81",
      installationId: "install_1",
      phase: "suspended",
    });
    f.gateway.assertExistingProjectPublisher.mockRejectedValueOnce(
      new Error("gitlab_project_setup_repair_required"),
    );
    await expect(
      installGitLabAccountProject(f.input, f.dependencies),
    ).rejects.toThrow("gitlab_project_setup_repair_required");
    expect(f.journal.resume).not.toHaveBeenCalled();
    expect(f.accounts.createAccount).not.toHaveBeenCalled();
  });
  it("marks the durable attempt for repair if a project variable write fails", async () => {
    const f = fixture();
    f.gateway.createProjectReviewVariable.mockRejectedValueOnce(
      new Error("write_failed"),
    );
    await expect(
      installGitLabAccountProject(f.input, f.dependencies),
    ).rejects.toThrow("write_failed");
    expect(f.journal.requireRepair).toHaveBeenCalledWith(attemptId);
    expect(f.inventory.record).not.toHaveBeenCalled();
  });
});
