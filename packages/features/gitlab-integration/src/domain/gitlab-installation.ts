import { gitLabProtectedReviewEnvironment } from "./gitlab-protected-review-config";

export const defaultReviewRouterControlProjectConfigPath =
  ".gitlab/reviewrouter.yml";
export const defaultReviewRouterSetupBranchPrefix = "reviewrouter/setup";
export const defaultReviewRouterSetupFilePath = ".gitlab-ci.yml";
export const defaultGitLabReviewRuntimeImage =
  "ghcr.io/777genius/review-router-gitlab-runtime:v1";
export const defaultReviewRouterRemoteCiConfig =
  "https://raw.githubusercontent.com/777genius/review-router-ai/main/deploy/gitlab/reviewrouter.yml";

export type GitLabProjectInstallationSettings = {
  readonly projectId: string;
  readonly fullName: string;
  readonly defaultBranch: string;
  readonly visibility?: "public" | "internal" | "private" | undefined;
  readonly ciConfigPath: string | null;
  /** The default branch already has a root `.gitlab-ci.yml` the project runs today. */
  readonly hasRootCiConfig: boolean;
  readonly canEditProjectSettings: boolean;
  readonly canCreateMergeRequest: boolean;
};

export type GitLabGroupProject = {
  readonly projectId: string;
  readonly fullName: string;
  readonly name: string;
  readonly defaultBranch: string | null;
  readonly webUrl: string | null;
  readonly visibility?: "public" | "internal" | "private" | undefined;
  readonly archived: boolean;
};

export type GitLabGroupProjectsPage = {
  readonly groupIdOrPath: string;
  readonly page: number;
  readonly perPage: number;
  readonly nextPage: number | null;
  readonly total: number | null;
  readonly totalPages: number | null;
  readonly projects: readonly GitLabGroupProject[];
};

export type GitLabCiLintResult = {
  readonly valid: boolean;
  readonly errors: readonly string[];
};

export type GitLabCiVariableTarget =
  | {
      readonly kind: "group";
      readonly id: string;
    }
  | {
      readonly kind: "project";
      readonly id: string;
    };

export type GitLabCiVariableSpec = {
  readonly target: GitLabCiVariableTarget;
  readonly key: string;
  readonly value: string;
  readonly masked?: boolean | undefined;
  readonly protected?: boolean | undefined;
  readonly raw?: boolean | undefined;
  readonly variableType?: "env_var" | "file" | undefined;
  readonly environmentScope?: string | undefined;
};

export type GitLabSetupMergeRequestFile = {
  readonly path: string;
  readonly content: string;
};

export type GitLabInstallPlan =
  | {
      readonly mode: "ci_config_path";
      readonly reason: "preferred_rollout" | "refresh_reviewrouter_path";
      readonly projectId: string;
      readonly ciConfigPath: string;
      readonly lintContent: string;
      readonly lintRef: string;
      readonly variables: readonly GitLabCiVariableSpec[];
    }
  | {
      readonly mode: "setup_merge_request";
      readonly reason:
        | "project_settings_permission_missing"
        | "project_has_own_ci_config";
      readonly projectId: string;
      readonly targetBranch: string;
      readonly sourceBranch: string;
      readonly title: string;
      readonly description: string;
      readonly files: readonly GitLabSetupMergeRequestFile[];
      readonly variables: readonly GitLabCiVariableSpec[];
      readonly lintErrors: readonly string[];
    }
  | {
      readonly mode: "skipped";
      readonly reason:
        | "project_settings_permission_missing"
        | "setup_merge_request_permission_missing"
        | "existing_ci_config_path_not_owned"
        | "ci_lint_invalid";
      readonly projectId: string;
      readonly lintErrors: readonly string[];
    };

export function buildGitLabCiConfigPath(input: {
  readonly controlProjectPath: string;
  readonly configPath?: string | undefined;
  readonly ref?: string | undefined;
}): string {
  const remote = normalizeReviewRouterRemoteCiConfig(input);
  if (remote) return remote;
  const configPath = normalizeRelativePath(
    input.configPath ?? defaultReviewRouterControlProjectConfigPath,
    "gitlab_control_project_config_path_invalid",
  );
  const controlProjectPath = normalizeProjectPath(input.controlProjectPath);
  const ref = input.ref ? normalizeRef(input.ref) : null;
  return `${configPath}@${controlProjectPath}${ref ? `:${ref}` : ""}`;
}

export function renderGitLabReviewRouterSetupInclude(input: {
  readonly controlProjectPath: string;
  readonly configPath?: string | undefined;
  readonly ref?: string | undefined;
}): string {
  const remote = normalizeReviewRouterRemoteCiConfig(input);
  if (remote) return `include:\n  - remote: ${yamlString(remote)}\n`;
  const configPath = normalizeRelativePath(
    input.configPath ?? defaultReviewRouterControlProjectConfigPath,
    "gitlab_control_project_config_path_invalid",
  );
  const includeFile = configPath.startsWith("/")
    ? configPath
    : `/${configPath}`;
  const lines = [
    "include:",
    `  - project: ${yamlString(normalizeProjectPath(input.controlProjectPath))}`,
    `    file: ${yamlString(includeFile)}`,
  ];
  if (input.ref) {
    lines.push(`    ref: ${yamlString(normalizeRef(input.ref))}`);
  }
  return `${lines.join("\n")}\n`;
}

/** The installer accepts only the repository-owned public template as a URL. */
function normalizeReviewRouterRemoteCiConfig(input: {
  readonly controlProjectPath: string;
  readonly configPath?: string | undefined;
  readonly ref?: string | undefined;
}): string | null {
  const value = input.controlProjectPath.trim();
  if (!value.includes("://")) return null;
  if (input.configPath || input.ref)
    throw new Error("gitlab_control_project_path_invalid");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("gitlab_control_project_path_invalid");
  }
  if (
    url.protocol !== "https:" ||
    url.hostname !== "raw.githubusercontent.com" ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/777genius\/review-router-ai\/(?:main|[a-f0-9]{40})\/deploy\/gitlab\/reviewrouter\.yml$/u.test(
      url.pathname,
    )
  ) {
    throw new Error("gitlab_control_project_path_invalid");
  }
  return url.href;
}

export function renderGitLabReviewRouterControlCiConfig(
  input: {
    readonly runtimeImage?: string | undefined;
  } = {},
): string {
  const runtimeImage = normalizeSingleLine(
    input.runtimeImage ?? defaultGitLabReviewRuntimeImage,
    "gitlab_runtime_image_invalid",
  );
  return [
    // No `stages:` list and no custom stage: a list here would replace the
    // default stages of any project that includes this file and break its own jobs.
    "reviewrouter:review:",
    `  image: ${yamlString(runtimeImage)}`,
    "  timeout: 30m",
    // Serialize jobs for the same MR so concurrent pipelines cannot both
    // observe a missing note and publish duplicates. Different MRs may run.
    '  resource_group: "reviewrouter-review-$CI_MERGE_REQUEST_IID"',
    "  rules:",
    "    - if: '$CI_PIPELINE_SOURCE == \"merge_request_event\" && $CI_MERGE_REQUEST_SOURCE_PROJECT_ID == $CI_PROJECT_ID && $CI_MERGE_REQUEST_IID'",
    "      when: on_success",
    "    - when: never",
    "  variables:",
    '    GIT_DEPTH: "0"',
    '    REVIEWROUTER_SCM_PROVIDER: "gitlab"',
    '    REVIEWROUTER_FINDINGS_ARTIFACT_PATH: "reviewrouter-findings.json"',
    "  id_tokens:",
    "    REVIEWROUTER_ID_TOKEN:",
    "      aud: $REVIEWROUTER_ID_TOKEN_AUDIENCE",
    "  script:",
    "    - reviewrouter-gitlab-review",
    "  artifacts:",
    "    when: always",
    "    paths:",
    "      - reviewrouter-findings.json",
    "    expire_in: 7 days",
    "",
  ].join("\n");
}

export function buildGitLabReviewRouterVariables(input: {
  readonly target: GitLabCiVariableTarget;
  readonly apiBaseUrl: string;
  readonly idTokenAudience: string;
  readonly reviewToken?: string | undefined;
  readonly credentialKey?: string | undefined;
}): readonly GitLabCiVariableSpec[] {
  if (input.reviewToken && input.credentialKey)
    throw new Error("gitlab_review_credentials_conflict");
  const variables: GitLabCiVariableSpec[] = [
    {
      target: input.target,
      key: "REVIEWROUTER_API_URL",
      value: normalizeUrl(
        input.apiBaseUrl,
        "gitlab_reviewrouter_api_url_invalid",
      ),
      raw: true,
      variableType: "env_var",
    },
    {
      target: input.target,
      key: "REVIEWROUTER_ID_TOKEN_AUDIENCE",
      value: assertNonEmpty(
        input.idTokenAudience,
        "gitlab_reviewrouter_id_token_audience_invalid",
      ),
      raw: true,
      variableType: "env_var",
    },
  ];
  if (input.reviewToken) {
    variables.push({
      target: input.target,
      key: "REVIEWROUTER_GITLAB_TOKEN",
      value: assertNonEmpty(
        input.reviewToken,
        "gitlab_reviewrouter_review_token_invalid",
      ),
      masked: true,
      protected: false,
      raw: true,
      variableType: "env_var",
    });
  }
  if (input.credentialKey) {
    variables.push({
      target: input.target,
      key: "REVIEWROUTER_GITLAB_CREDENTIAL_KEY",
      value: assertNonEmpty(
        input.credentialKey,
        "gitlab_credential_key_invalid",
      ),
      masked: true,
      protected: false,
      raw: true,
      variableType: "env_var",
    });
  }
  return variables;
}

/** Create-only managed credentials for the qualified protected job. */
export function buildGitLabProtectedReviewRouterVariables(input: {
  readonly target: GitLabCiVariableTarget;
  readonly apiBaseUrl: string;
  readonly idTokenAudience: string;
  readonly credentialKey: string;
}): readonly GitLabCiVariableSpec[] {
  if (input.target.kind !== "project")
    throw new Error("gitlab_protected_variable_target_invalid");
  if (!/^[A-Za-z0-9_-]{43}$/u.test(input.credentialKey))
    throw new Error("gitlab_credential_key_invalid");
  return buildGitLabReviewRouterVariables(input).map((variable) =>
    variable.key === "REVIEWROUTER_GITLAB_CREDENTIAL_KEY"
      ? {
          ...variable,
          protected: true,
          environmentScope: gitLabProtectedReviewEnvironment,
        }
      : variable,
  );
}

export function buildGitLabInstallPlan(input: {
  readonly project: GitLabProjectInstallationSettings;
  readonly desiredCiConfigPath: string;
  readonly setupIncludeContent: string;
  readonly sourceBranch: string;
  readonly variables?: readonly GitLabCiVariableSpec[] | undefined;
  readonly lintResult?: GitLabCiLintResult | undefined;
}): GitLabInstallPlan {
  const existingCiConfigPath = normalizeOptionalCiConfigPath(
    input.project.ciConfigPath,
  );
  const variables = input.variables ?? [];

  if (
    existingCiConfigPath &&
    !isReviewRouterManagedCiConfigPath({
      existingCiConfigPath,
      desiredCiConfigPath: input.desiredCiConfigPath,
    })
  ) {
    // The project runs another pipeline file; an include added to the root
    // `.gitlab-ci.yml` would never be used, so changing nothing is the honest result.
    return {
      mode: "skipped",
      reason: "existing_ci_config_path_not_owned",
      projectId: input.project.projectId,
      lintErrors: [],
    };
  }

  if (!input.project.canEditProjectSettings) {
    return setupMergeRequestPlan({
      project: input.project,
      reason: "project_settings_permission_missing",
      sourceBranch: input.sourceBranch,
      setupIncludeContent: input.setupIncludeContent,
      variables,
      lintErrors: [],
    });
  }

  // An include GitLab cannot resolve (for example a control project that is
  // missing or unreadable) would break every pipeline of the project, in a merge
  // request as much as in the settings: report it instead of installing it.
  if (!input.lintResult?.valid) {
    return {
      mode: "skipped",
      reason: "ci_lint_invalid",
      projectId: input.project.projectId,
      lintErrors: input.lintResult?.errors ?? [],
    };
  }

  // Pointing `ci_config_path` at the control file replaces the pipeline the
  // project runs today, so a project with its own root file gets a merge
  // request that includes ReviewRouter next to it.
  if (!existingCiConfigPath && input.project.hasRootCiConfig) {
    return setupMergeRequestPlan({
      project: input.project,
      reason: "project_has_own_ci_config",
      sourceBranch: input.sourceBranch,
      setupIncludeContent: input.setupIncludeContent,
      variables,
      lintErrors: [],
    });
  }

  return {
    mode: "ci_config_path",
    reason: existingCiConfigPath
      ? "refresh_reviewrouter_path"
      : "preferred_rollout",
    projectId: input.project.projectId,
    ciConfigPath: input.desiredCiConfigPath,
    lintContent: input.setupIncludeContent,
    lintRef: input.project.defaultBranch,
    variables,
  };
}

export function buildGitLabSetupBranchName(input: {
  readonly projectId: string;
  readonly now: Date;
  readonly prefix?: string | undefined;
}): string {
  const timestamp = input.now
    .toISOString()
    .replace(/[^0-9]/g, "")
    .slice(0, 14);
  return `${input.prefix ?? defaultReviewRouterSetupBranchPrefix}-${input.projectId}-${timestamp}`;
}

export function isReviewRouterManagedCiConfigPath(input: {
  readonly existingCiConfigPath: string;
  readonly desiredCiConfigPath: string;
}): boolean {
  // File paths and Git refs are case-sensitive. Refuse a near match rather
  // than replacing a pipeline configuration that we do not own.
  return input.existingCiConfigPath.trim() === input.desiredCiConfigPath.trim();
}

function setupMergeRequestPlan(input: {
  readonly project: GitLabProjectInstallationSettings;
  readonly reason: Extract<
    GitLabInstallPlan,
    { mode: "setup_merge_request" }
  >["reason"];
  readonly sourceBranch: string;
  readonly setupIncludeContent: string;
  readonly variables: readonly GitLabCiVariableSpec[];
  readonly lintErrors: readonly string[];
}): GitLabInstallPlan {
  if (!input.project.canCreateMergeRequest) {
    return {
      mode: "skipped",
      reason:
        input.reason === "project_settings_permission_missing"
          ? "project_settings_permission_missing"
          : "setup_merge_request_permission_missing",
      projectId: input.project.projectId,
      lintErrors: input.lintErrors,
    };
  }

  return {
    mode: "setup_merge_request",
    reason: input.reason,
    projectId: input.project.projectId,
    targetBranch: input.project.defaultBranch,
    sourceBranch: input.sourceBranch,
    title: "Install ReviewRouter",
    description:
      "Adds the ReviewRouter GitLab CI include. Review posting tokens stay in GitLab CI/CD variables.",
    files: [
      {
        path: defaultReviewRouterSetupFilePath,
        content: input.setupIncludeContent,
      },
    ],
    variables: input.variables,
    lintErrors: input.lintErrors,
  };
}

/** The default root file is "no custom path": the project still runs `.gitlab-ci.yml`. */
export function normalizeOptionalCiConfigPath(
  value: string | null,
): string | null {
  const normalized = value?.trim();
  return normalized && normalized !== defaultReviewRouterSetupFilePath
    ? normalized
    : null;
}

function normalizeRelativePath(value: string, errorCode: string): string {
  const trimmed = assertNonEmpty(value, errorCode).replace(/^\/+/, "");
  if (
    trimmed.includes("\n") ||
    trimmed.includes("\r") ||
    trimmed.includes("..") ||
    trimmed.endsWith("/")
  ) {
    throw new Error(errorCode);
  }
  return trimmed;
}

function normalizeProjectPath(value: string): string {
  const trimmed = assertNonEmpty(value, "gitlab_control_project_path_invalid");
  if (
    trimmed.includes("\n") ||
    trimmed.includes("\r") ||
    trimmed.startsWith("/") ||
    trimmed.endsWith("/") ||
    !trimmed.includes("/")
  ) {
    throw new Error("gitlab_control_project_path_invalid");
  }
  return trimmed;
}

function normalizeRef(value: string): string {
  const trimmed = assertNonEmpty(value, "gitlab_control_project_ref_invalid");
  if (
    trimmed.includes("\n") ||
    trimmed.includes("\r") ||
    trimmed.includes("..")
  ) {
    throw new Error("gitlab_control_project_ref_invalid");
  }
  return trimmed;
}

function normalizeSingleLine(value: string, errorCode: string): string {
  const trimmed = assertNonEmpty(value, errorCode);
  if (trimmed.includes("\n") || trimmed.includes("\r")) {
    throw new Error(errorCode);
  }
  return trimmed;
}

function normalizeUrl(value: string, errorCode: string): string {
  const trimmed = assertNonEmpty(value, errorCode);
  try {
    return new URL(trimmed).toString().replace(/\/+$/, "");
  } catch {
    throw new Error(errorCode);
  }
}

function assertNonEmpty(value: string, errorCode: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(errorCode);
  }
  return trimmed;
}

function yamlString(value: string): string {
  return JSON.stringify(value);
}
