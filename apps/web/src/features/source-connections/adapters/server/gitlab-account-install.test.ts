import { describe, expect, it, vi } from "vitest";
import type {
  GitLabInstallationGateway,
  GitLabProjectServiceAccounts,
  GitLabPublisherJournal,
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
    createProjectReviewVariable: vi.fn(
      async (_variable: { target: { kind: string; id: string } }) => {},
    ),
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
  };
  const journal = {
    begin: vi.fn(async () => ({
      attemptId,
      username: `reviewrouter_${attemptId.replaceAll("-", "")}`,
    })),
    transition: vi.fn(async () => {}),
    requireRepair: vi.fn(async () => {}),
  };
  const inventory = {
    requestStartedAt: vi.fn(async () => new Date("2026-12-13T00:00:00Z")),
    assertProjectsNotOwned: vi.fn(async () => {}),
    record: vi.fn(async () => ({ installationId: "install_1" })),
  };
  const assertCurrent = vi.fn(async () => {});
  const dependencies = {
    gateway: gateway as unknown as GitLabInstallationGateway,
    accounts: accounts as unknown as GitLabProjectServiceAccounts,
    journal: journal as GitLabPublisherJournal,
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
      from: "installing",
      to: "completed",
    });
    expect(JSON.stringify([result, f.inventory.record.mock.calls])).not.toMatch(
      /publisher_secret|human_oauth_secret/,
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
