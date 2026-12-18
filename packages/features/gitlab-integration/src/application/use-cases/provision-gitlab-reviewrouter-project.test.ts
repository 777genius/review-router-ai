import { describe, expect, it, vi } from "vitest";
import type { Clock } from "@reviewrouter/shared";
import type {
  GitLabInstallationPort,
  GitLabSetupMergeRequestValidation,
} from "../ports/gitlab-installation-port";
import {
  type GitLabCiLintResult,
  type GitLabCiVariableSpec,
  type GitLabGroupProjectsPage,
  type GitLabProjectInstallationSettings,
  type GitLabSetupMergeRequestFile,
} from "../../domain/gitlab-installation";
import { discoverGitLabGroupProjects } from "./discover-gitlab-group-projects";
import { provisionGitLabReviewRouterProject } from "./provision-gitlab-reviewrouter-project";
import { provisionGitLabReviewRouterProjects } from "./provision-gitlab-reviewrouter-projects";

const fixedNow = new Date("2026-05-30T12:00:00.000Z");
const clock: Clock = { now: () => fixedNow };

const project: GitLabProjectInstallationSettings = {
  projectId: "123",
  fullName: "group/project",
  defaultBranch: "main",
  ciConfigPath: null,
  hasRootCiConfig: false,
  canEditProjectSettings: true,
  canCreateMergeRequest: true,
};

class InMemoryInstallation implements GitLabInstallationPort {
  public project: GitLabProjectInstallationSettings = project;
  public failingProjectIds = new Set<string>();
  public lint: GitLabCiLintResult = { valid: true, errors: [] };
  public lintCalls = 0;
  public updatedCiConfigPath: string | null = null;
  public updatedProjectIds: string[] = [];
  public variables: GitLabCiVariableSpec[] = [];
  public groupProjectsCalls: Array<{
    readonly groupIdOrPath: string;
    readonly includeSubgroups: boolean;
    readonly archived: boolean;
    readonly withShared: boolean;
    readonly page: number;
    readonly perPage: number;
    readonly search?: string | undefined;
  }> = [];
  public groupProjectsPage: GitLabGroupProjectsPage = {
    groupIdOrPath: "12",
    page: 1,
    perPage: 100,
    nextPage: null,
    total: 2,
    totalPages: 1,
    projects: [
      {
        projectId: "123",
        fullName: "group/project-a",
        name: "project-a",
        defaultBranch: "main",
        webUrl: "https://gitlab.com/group/project-a",
        archived: false,
      },
      {
        projectId: "456",
        fullName: "group/sub/project-b",
        name: "project-b",
        defaultBranch: "main",
        webUrl: "https://gitlab.com/group/sub/project-b",
        archived: false,
      },
    ],
  };
  public setupMergeRequest: {
    readonly sourceBranch: string;
    readonly files: readonly GitLabSetupMergeRequestFile[];
  } | null = null;

  async listGroupProjects(input: {
    readonly groupIdOrPath: string;
    readonly includeSubgroups: boolean;
    readonly archived: boolean;
    readonly withShared: boolean;
    readonly page: number;
    readonly perPage: number;
    readonly search?: string | undefined;
  }): Promise<GitLabGroupProjectsPage> {
    this.groupProjectsCalls.push(input);
    return {
      ...this.groupProjectsPage,
      groupIdOrPath: input.groupIdOrPath,
      page: input.page,
      perPage: input.perPage,
    };
  }

  async getProjectSettings(input: {
    readonly projectId: string;
  }): Promise<GitLabProjectInstallationSettings> {
    return this.getProjectSettingsByPathOrId({
      projectPathOrId: input.projectId,
    });
  }

  async getProjectSettingsByPathOrId(input: {
    readonly projectPathOrId: string;
  }): Promise<GitLabProjectInstallationSettings> {
    const projectId = input.projectPathOrId;
    if (this.failingProjectIds.has(projectId)) {
      throw new Error("gitlab_api_error_503");
    }
    return {
      ...this.project,
      projectId,
    };
  }

  async lintCiConfig(): Promise<GitLabCiLintResult> {
    this.lintCalls += 1;
    return this.lint;
  }

  async updateProjectCiConfigPath(input: {
    readonly projectId: string;
    readonly ciConfigPath: string;
  }): Promise<void> {
    this.updatedProjectIds.push(input.projectId);
    this.updatedCiConfigPath = input.ciConfigPath;
  }

  async upsertCiVariable(input: {
    readonly variable: GitLabCiVariableSpec;
  }): Promise<void> {
    this.variables.push(input.variable);
  }

  public validation: GitLabSetupMergeRequestValidation | undefined;

  async validateSetupMergeRequest(input: {
    readonly files: readonly GitLabSetupMergeRequestFile[];
  }): Promise<GitLabSetupMergeRequestValidation> {
    return (
      this.validation ?? {
        status: "ready",
        prepared: {
          baseSha: "a".repeat(40),
          files: input.files.map((file) => ({ ...file, action: "create" })),
        },
      }
    );
  }

  async createSetupMergeRequest(input: {
    readonly sourceBranch: string;
    readonly prepared: {
      readonly files: readonly GitLabSetupMergeRequestFile[];
    };
  }) {
    this.setupMergeRequest = {
      sourceBranch: input.sourceBranch,
      files: input.prepared.files,
    };
    return {
      iid: "8",
      webUrl: "https://gitlab.com/group/project/-/merge_requests/8",
    };
  }
}

describe("discoverGitLabGroupProjects", () => {
  it("discovers GitLab group projects with safe onboarding defaults", async () => {
    const installation = new InMemoryInstallation();

    await expect(
      discoverGitLabGroupProjects(
        {
          groupIdOrPath: "group/platform",
          search: "project",
          workspaceId: "workspace_gitlab",
        },
        { installation },
      ),
    ).resolves.toEqual({
      protocolVersion: 1,
      groupIdOrPath: "group/platform",
      page: 1,
      perPage: 100,
      nextPage: null,
      total: 2,
      totalPages: 1,
      projectIds: ["123", "456"],
      projects: installation.groupProjectsPage.projects,
      staticRepositoriesEnvKey: "REVIEW_ROUTER_GITLAB_STATIC_REPOSITORIES_JSON",
      staticRepositoriesJson:
        '[{"workspaceId":"workspace_gitlab","repositoryId":"gitlab-project-123","gitlabProjectId":"123","fullName":"group/project-a","owner":"group","selected":true,"installationStatus":"active"},{"workspaceId":"workspace_gitlab","repositoryId":"gitlab-project-456","gitlabProjectId":"456","fullName":"group/sub/project-b","owner":"group/sub","selected":true,"installationStatus":"active"}]',
      staticRepositories: [
        {
          workspaceId: "workspace_gitlab",
          repositoryId: "gitlab-project-123",
          gitlabProjectId: "123",
          fullName: "group/project-a",
          owner: "group",
          selected: true,
          installationStatus: "active",
        },
        {
          workspaceId: "workspace_gitlab",
          repositoryId: "gitlab-project-456",
          gitlabProjectId: "456",
          fullName: "group/sub/project-b",
          owner: "group/sub",
          selected: true,
          installationStatus: "active",
        },
      ],
    });
    expect(installation.groupProjectsCalls).toEqual([
      {
        groupIdOrPath: "group/platform",
        includeSubgroups: true,
        archived: false,
        withShared: false,
        page: 1,
        perPage: 100,
        search: "project",
      },
    ]);
  });

  it("rejects invalid GitLab group discovery input before calling GitLab", async () => {
    const installation = new InMemoryInstallation();

    await expect(
      discoverGitLabGroupProjects(
        {
          groupIdOrPath: "/group",
        },
        { installation },
      ),
    ).rejects.toThrow("gitlab_group_id_or_path_invalid");

    await expect(
      discoverGitLabGroupProjects(
        {
          groupIdOrPath: "group",
          perPage: 101,
        },
        { installation },
      ),
    ).rejects.toThrow("gitlab_group_projects_per_page_invalid");

    expect(installation.groupProjectsCalls).toEqual([]);
  });

  it("uses a deterministic GitLab workspace id when none is provided", async () => {
    const installation = new InMemoryInstallation();

    const result = await discoverGitLabGroupProjects(
      {
        groupIdOrPath: "group/platform",
      },
      { installation },
    );

    expect(result.staticRepositories[0]?.workspaceId).toBe(
      "gitlab-group-platform",
    );
  });
});

describe("provisionGitLabReviewRouterProject", () => {
  it("creates a project publisher only after CI validation and never returns its token", async () => {
    const installation = new InMemoryInstallation();
    const prepareReviewToken = vi.fn(async () => {
      expect(installation.lintCalls).toBe(1);
      expect(installation.variables).toHaveLength(0);
      return "test-project-publisher-secret";
    });
    const result = await provisionGitLabReviewRouterProject(
      {
        projectId: "123",
        controlProjectPath: "reviewrouter/control",
        reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
        idTokenAudience: "reviewrouter",
        variableTarget: { kind: "project", id: "123" },
        prepareReviewToken,
      },
      { installation, clock },
    );
    expect(prepareReviewToken).toHaveBeenCalledOnce();
    expect(
      installation.variables.find(
        (value) => value.key === "REVIEWROUTER_GITLAB_TOKEN",
      ),
    ).toMatchObject({
      value: "test-project-publisher-secret",
      masked: true,
      target: { kind: "project", id: "123" },
    });
    expect(JSON.stringify(result)).not.toContain(
      "test-project-publisher-secret",
    );
  });

  it("never creates a publisher for a refused pipeline or a different project", async () => {
    const installation = new InMemoryInstallation();
    const prepareReviewToken = vi.fn(async () => "unused-secret");
    const request = {
      projectId: "123",
      controlProjectPath: "reviewrouter/control",
      reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
      idTokenAudience: "reviewrouter",
      variableTarget: { kind: "project" as const, id: "123" },
      prepareReviewToken,
    };
    installation.lint = { valid: false, errors: ["invalid"] };
    await expect(
      provisionGitLabReviewRouterProject(request, { installation, clock }),
    ).resolves.toMatchObject({ mode: "skipped" });
    expect(prepareReviewToken).not.toHaveBeenCalled();
    installation.lint = { valid: true, errors: [] };
    await expect(
      provisionGitLabReviewRouterProject(
        { ...request, variableTarget: { kind: "project", id: "456" } },
        { installation, clock },
      ),
    ).rejects.toThrow("gitlab_project_publisher_precondition_failed");
    expect(prepareReviewToken).not.toHaveBeenCalled();
  });
  it("uses ci_config_path after CI lint dry-run succeeds", async () => {
    const installation = new InMemoryInstallation();

    await expect(
      provisionGitLabReviewRouterProject(
        {
          projectId: "123",
          controlProjectPath: "reviewrouter/control",
          controlProjectRef: "main",
          reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
          idTokenAudience: "reviewrouter",
          variableTarget: { kind: "group", id: "12" },
          reviewToken: "glpat-review-token",
        },
        { installation, clock },
      ),
    ).resolves.toEqual({
      mode: "ci_config_path",
      ciConfigPath: ".gitlab/reviewrouter.yml@reviewrouter/control:main",
      variablesConfigured: 3,
    });

    expect(installation.updatedCiConfigPath).toBe(
      ".gitlab/reviewrouter.yml@reviewrouter/control:main",
    );
    expect(installation.setupMergeRequest).toBeNull();
    expect(installation.variables.map((variable) => variable.key)).toEqual([
      "REVIEWROUTER_API_URL",
      "REVIEWROUTER_ID_TOKEN_AUDIENCE",
      "REVIEWROUTER_GITLAB_TOKEN",
    ]);
  });

  it.each([
    "custom/gitlab-ci.yml@platform/pipelines",
    ".gitlab/ReviewRouter.yml@reviewrouter/control:main",
    ".gitlab/reviewrouter.yml@reviewrouter/control:MAIN",
  ])(
    "skips an unmanaged pipeline file %s without writing anything",
    async (ciConfigPath) => {
      const installation = new InMemoryInstallation();
      installation.project = {
        ...project,
        ciConfigPath,
      };

      const result = await provisionGitLabReviewRouterProject(
        {
          projectId: "123",
          controlProjectPath: "reviewrouter/control",
          controlProjectRef: "main",
          reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
          idTokenAudience: "reviewrouter",
          variableTarget: { kind: "project", id: "123" },
          reviewToken: "review-token",
        },
        { installation, clock },
      );

      expect(result).toMatchObject({
        mode: "skipped",
        reason: "existing_ci_config_path_not_owned",
      });
      expect(installation.lintCalls).toBe(0);
      expect(installation.updatedCiConfigPath).toBeNull();
      expect(installation.setupMergeRequest).toBeNull();
      expect(installation.variables).toHaveLength(0);
    },
  );

  it("reports an unresolvable control project instead of installing a broken include", async () => {
    const installation = new InMemoryInstallation();
    installation.lint = {
      valid: false,
      errors: ["Project `reviewrouter/control` not found"],
    };

    await expect(
      provisionGitLabReviewRouterProject(
        {
          projectId: "123",
          controlProjectPath: "reviewrouter/control",
          reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
          idTokenAudience: "reviewrouter",
          variableTarget: { kind: "project", id: "123" },
          reviewToken: "review-token",
        },
        { installation, clock },
      ),
    ).resolves.toMatchObject({
      mode: "skipped",
      reason: "ci_lint_invalid",
      lintErrors: ["Project `reviewrouter/control` not found"],
    });
    expect(installation.updatedCiConfigPath).toBeNull();
    expect(installation.setupMergeRequest).toBeNull();
    expect(installation.variables).toHaveLength(0);
  });

  it("refuses a setup merge request the project cannot build before writing any variable", async () => {
    const installation = new InMemoryInstallation();
    installation.project = { ...project, hasRootCiConfig: true };
    installation.validation = {
      status: "invalid",
      reason: "ci_lint_invalid",
      lintErrors: ["chosen stage test does not exist"],
    };

    await expect(
      provisionGitLabReviewRouterProject(
        {
          projectId: "123",
          controlProjectPath: "reviewrouter/control",
          reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
          idTokenAudience: "reviewrouter",
          variableTarget: { kind: "project", id: "123" },
          reviewToken: "review-token",
        },
        { installation, clock },
      ),
    ).resolves.toMatchObject({
      mode: "skipped",
      reason: "ci_lint_invalid",
      lintErrors: ["chosen stage test does not exist"],
    });
    expect(installation.setupMergeRequest).toBeNull();
    expect(installation.variables).toHaveLength(0);
  });

  it("reports an already merged include as configured without a new merge request", async () => {
    const installation = new InMemoryInstallation();
    installation.project = { ...project, hasRootCiConfig: true };
    installation.validation = { status: "unchanged" };

    await expect(
      provisionGitLabReviewRouterProject(
        {
          projectId: "123",
          controlProjectPath: "reviewrouter/control",
          reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
          idTokenAudience: "reviewrouter",
          variableTarget: { kind: "project", id: "123" },
          reviewToken: "review-token",
        },
        { installation, clock },
      ),
    ).resolves.toMatchObject({ mode: "already_configured" });
    expect(installation.setupMergeRequest).toBeNull();
    expect(installation.variables.length).toBeGreaterThan(0);
  });

  it("treats an explicit root ci_config_path as no custom path", async () => {
    const installation = new InMemoryInstallation();
    installation.project = {
      ...project,
      ciConfigPath: ".gitlab-ci.yml",
      hasRootCiConfig: true,
    };

    await expect(
      provisionGitLabReviewRouterProject(
        {
          projectId: "123",
          controlProjectPath: "reviewrouter/control",
          reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
          idTokenAudience: "reviewrouter",
        },
        { installation, clock },
      ),
    ).resolves.toMatchObject({
      mode: "setup_merge_request",
      reason: "project_has_own_ci_config",
    });
  });

  it("includes ReviewRouter through a merge request when the project already runs its own root pipeline", async () => {
    const installation = new InMemoryInstallation();
    installation.project = { ...project, hasRootCiConfig: true };

    const result = await provisionGitLabReviewRouterProject(
      {
        projectId: "123",
        controlProjectPath: "reviewrouter/control",
        reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
        idTokenAudience: "reviewrouter",
      },
      { installation, clock },
    );

    expect(result).toMatchObject({
      mode: "setup_merge_request",
      reason: "project_has_own_ci_config",
    });
    expect(installation.updatedCiConfigPath).toBeNull();
    expect(installation.setupMergeRequest?.files[0]?.path).toBe(
      ".gitlab-ci.yml",
    );
  });

  it("skips without partial variables when settings and MR permissions are missing", async () => {
    const installation = new InMemoryInstallation();
    installation.project = {
      ...project,
      canEditProjectSettings: false,
      canCreateMergeRequest: false,
    };

    await expect(
      provisionGitLabReviewRouterProject(
        {
          projectId: "123",
          controlProjectPath: "reviewrouter/control",
          reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
          idTokenAudience: "reviewrouter",
          variableTarget: { kind: "group", id: "12" },
          reviewToken: "glpat-review-token",
        },
        { installation, clock },
      ),
    ).resolves.toEqual({
      mode: "skipped",
      reason: "project_settings_permission_missing",
      lintErrors: [],
    });
    expect(installation.variables).toEqual([]);
    expect(installation.updatedCiConfigPath).toBeNull();
  });
});

describe("provisionGitLabReviewRouterProjects", () => {
  it("provisions unique project ids and returns per-project failures", async () => {
    const installation = new InMemoryInstallation();
    installation.failingProjectIds.add("456");

    const result = await provisionGitLabReviewRouterProjects(
      {
        projectIds: ["123", "456", "123"],
        controlProjectPath: "reviewrouter/control",
        controlProjectRef: "main",
        reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
        idTokenAudience: "reviewrouter",
        variableTarget: { kind: "group", id: "12" },
      },
      { installation, clock },
    );

    expect(result).toEqual({
      protocolVersion: 1,
      requested: 2,
      succeeded: 1,
      failed: 1,
      sharedVariablesConfigured: 2,
      results: [
        {
          projectId: "123",
          status: "fulfilled",
          result: {
            mode: "ci_config_path",
            ciConfigPath: ".gitlab/reviewrouter.yml@reviewrouter/control:main",
            variablesConfigured: 0,
          },
        },
        {
          projectId: "456",
          status: "rejected",
          error: {
            code: "gitlab_api_error_503",
            retryable: true,
          },
        },
      ],
    });
    expect(installation.updatedProjectIds).toEqual(["123"]);
    expect(installation.variables.map((variable) => variable.key)).toEqual([
      "REVIEWROUTER_API_URL",
      "REVIEWROUTER_ID_TOKEN_AUDIENCE",
    ]);
  });

  it("does not count a skipped project as installed", async () => {
    const installation = new InMemoryInstallation();
    installation.lint = { valid: false, errors: ["control project not found"] };

    const result = await provisionGitLabReviewRouterProjects(
      {
        projectIds: ["123"],
        controlProjectPath: "reviewrouter/control",
        reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
        idTokenAudience: "reviewrouter",
      },
      { installation, clock },
    );

    expect(result).toMatchObject({ requested: 1, succeeded: 0, failed: 1 });
    expect(result.results[0]).toMatchObject({
      status: "fulfilled",
      result: { mode: "skipped", reason: "ci_lint_invalid" },
    });
  });

  it("writes the shared group token only after a project is proven installable", async () => {
    const run = async (lint: GitLabCiLintResult) => {
      const installation = new InMemoryInstallation();
      installation.lint = lint;
      const result = await provisionGitLabReviewRouterProjects(
        {
          projectIds: ["123"],
          controlProjectPath: "reviewrouter/control",
          reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
          idTokenAudience: "reviewrouter",
          variableTarget: { kind: "group", id: "12" },
          reviewToken: "review-token",
        },
        { installation, clock },
      );
      return { installation, result };
    };

    const refused = await run({ valid: false, errors: ["no control"] });
    expect(refused.installation.variables).toHaveLength(0);
    expect(refused.result.sharedVariablesConfigured).toBe(0);

    const installed = await run({ valid: true, errors: [] });
    expect(installed.installation.variables.length).toBeGreaterThan(0);
    expect(installed.result.sharedVariablesConfigured).toBeGreaterThan(0);
  });

  it("lets a failed group-variable write surface so the caller can fall back to project variables", async () => {
    const installation = new InMemoryInstallation();
    installation.upsertCiVariable = async () => {
      throw new Error("gitlab_api_error_403");
    };

    await expect(
      provisionGitLabReviewRouterProjects(
        {
          projectIds: ["123", "124"],
          controlProjectPath: "reviewrouter/control",
          reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
          idTokenAudience: "reviewrouter",
          variableTarget: { kind: "group", id: "12" },
          reviewToken: "review-token",
        },
        { installation, clock },
      ),
    ).rejects.toThrow("gitlab_api_error_403");
  });

  it("only refreshes variables for a project that already runs the control file and cannot be edited", async () => {
    const installation = new InMemoryInstallation();
    installation.project = {
      ...project,
      ciConfigPath: ".gitlab/reviewrouter.yml@reviewrouter/control",
      hasRootCiConfig: true,
      canEditProjectSettings: false,
    };

    await expect(
      provisionGitLabReviewRouterProject(
        {
          projectId: "123",
          controlProjectPath: "reviewrouter/control",
          reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
          idTokenAudience: "reviewrouter",
        },
        { installation, clock },
      ),
    ).resolves.toMatchObject({ mode: "already_configured" });
    expect(installation.setupMergeRequest).toBeNull();
    expect(installation.lintCalls).toBe(1);
  });

  it("does not refresh variables when an already managed control file fails lint", async () => {
    const installation = new InMemoryInstallation();
    installation.project = {
      ...project,
      ciConfigPath: ".gitlab/reviewrouter.yml@reviewrouter/control",
      hasRootCiConfig: true,
      canEditProjectSettings: false,
    };
    installation.lint = { valid: false, errors: ["missing control file"] };
    await expect(
      provisionGitLabReviewRouterProject(
        {
          projectId: "123",
          controlProjectPath: "reviewrouter/control",
          reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
          idTokenAudience: "reviewrouter",
          variableTarget: { kind: "project", id: "123" },
        },
        { installation, clock },
      ),
    ).resolves.toMatchObject({ mode: "skipped", reason: "ci_lint_invalid" });
    expect(installation.variables).toEqual([]);
    expect(installation.setupMergeRequest).toBeNull();
  });

  it("writes variables per project when group variables are not available", async () => {
    const installation = new InMemoryInstallation();

    const result = await provisionGitLabReviewRouterProjects(
      {
        projectIds: ["123", "456"],
        controlProjectPath: "reviewrouter/control",
        controlProjectRef: "main",
        reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
        idTokenAudience: "reviewrouter",
        variableTarget: { kind: "project", id: "unused" },
        reviewToken: "glpat-review-token",
      },
      { installation, clock },
    );

    expect(result.sharedVariablesConfigured).toBe(0);
    expect(installation.variables.map((variable) => variable.target)).toEqual([
      { kind: "project", id: "123" },
      { kind: "project", id: "123" },
      { kind: "project", id: "123" },
      { kind: "project", id: "456" },
      { kind: "project", id: "456" },
      { kind: "project", id: "456" },
    ]);
    expect(installation.variables.map((variable) => variable.key)).toEqual([
      "REVIEWROUTER_API_URL",
      "REVIEWROUTER_ID_TOKEN_AUDIENCE",
      "REVIEWROUTER_GITLAB_TOKEN",
      "REVIEWROUTER_API_URL",
      "REVIEWROUTER_ID_TOKEN_AUDIENCE",
      "REVIEWROUTER_GITLAB_TOKEN",
    ]);
  });

  it("rejects invalid or excessive project id lists before provisioning", async () => {
    const installation = new InMemoryInstallation();

    await expect(
      provisionGitLabReviewRouterProjects(
        {
          projectIds: ["123", "bad"],
          controlProjectPath: "reviewrouter/control",
          reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
          idTokenAudience: "reviewrouter",
        },
        { installation, clock },
      ),
    ).rejects.toThrow("gitlab_bulk_project_id_invalid");

    await expect(
      provisionGitLabReviewRouterProjects(
        {
          projectIds: Array.from({ length: 101 }, (_, index) =>
            String(index + 1),
          ),
          controlProjectPath: "reviewrouter/control",
          reviewRouterApiBaseUrl: "https://reviewrouter.example.com",
          idTokenAudience: "reviewrouter",
        },
        { installation, clock },
      ),
    ).rejects.toThrow("gitlab_bulk_project_limit_exceeded");

    expect(installation.updatedProjectIds).toEqual([]);
  });
});
