import type {
  GitLabCiLintResult,
  GitLabGroupProjectsPage,
  GitLabCiVariableSpec,
  GitLabProjectInstallationSettings,
  GitLabSetupMergeRequestFile,
} from "../../domain/gitlab-installation";

export type GitLabSetupMergeRequestResult = {
  readonly iid: string;
  readonly webUrl: string;
};

export type GitLabPreparedSetup = {
  readonly baseSha: string;
  readonly files: readonly (GitLabSetupMergeRequestFile & {
    readonly action: "create" | "update";
  })[];
};

export type GitLabSetupMergeRequestValidation =
  | { readonly status: "ready"; readonly prepared: GitLabPreparedSetup }
  /** The default branch already contains the include: there is nothing to merge. */
  | { readonly status: "unchanged" }
  | {
      readonly status: "invalid";
      readonly reason: "ci_lint_invalid";
      readonly lintErrors: readonly string[];
    };

export interface GitLabInstallationPort {
  listGroupProjects(input: {
    readonly groupIdOrPath: string;
    readonly includeSubgroups: boolean;
    readonly archived: boolean;
    readonly withShared: boolean;
    readonly page: number;
    readonly perPage: number;
    readonly search?: string | undefined;
  }): Promise<GitLabGroupProjectsPage>;

  getProjectSettings(input: {
    readonly projectId: string;
  }): Promise<GitLabProjectInstallationSettings>;

  getProjectSettingsByPathOrId(input: {
    readonly projectPathOrId: string;
  }): Promise<GitLabProjectInstallationSettings>;

  lintCiConfig(input: {
    readonly projectId: string;
    readonly content: string;
    readonly ref: string;
  }): Promise<GitLabCiLintResult>;

  updateProjectCiConfigPath(input: {
    readonly projectId: string;
    readonly ciConfigPath: string;
  }): Promise<void>;

  upsertCiVariable(input: {
    readonly variable: GitLabCiVariableSpec;
  }): Promise<void>;

  /** Builds the merged files and lints them; creates nothing in the project. */
  validateSetupMergeRequest(input: {
    readonly projectId: string;
    readonly targetBranch: string;
    readonly files: readonly GitLabSetupMergeRequestFile[];
  }): Promise<GitLabSetupMergeRequestValidation>;

  createSetupMergeRequest(input: {
    readonly projectId: string;
    readonly sourceBranch: string;
    readonly targetBranch: string;
    readonly title: string;
    readonly description: string;
    readonly prepared: GitLabPreparedSetup;
  }): Promise<GitLabSetupMergeRequestResult>;
}
