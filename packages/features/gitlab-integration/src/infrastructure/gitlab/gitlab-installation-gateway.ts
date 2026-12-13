import type { ScmRepositoryCatalogPage } from "@reviewrouter/shared";
import type { GitLabAccountProjectsPort } from "../../application/ports/gitlab-account-projects-port";
import { mapGitLabAccountProjects } from "./gitlab-account-projects";
import { mergeReviewRouterInclude } from "./gitlab-ci-include-merge";
import type {
  GitLabInstallationPort,
  GitLabPreparedSetup,
  GitLabSetupMergeRequestValidation,
} from "../../application/ports/gitlab-installation-port";
import type {
  GitLabCiLintResult,
  GitLabGroupProjectsPage,
  GitLabCiVariableSpec,
  GitLabProjectInstallationSettings,
  GitLabSetupMergeRequestFile,
} from "../../domain/gitlab-installation";

const defaultGitLabApiBaseUrl = "https://gitlab.com/api/v4";
const maintainerAccessLevel = 40;
const developerAccessLevel = 30;

type GitLabTokenAuthMode = "private-token" | "bearer";

type GitLabProjectApiResponse = {
  readonly id: number;
  readonly path_with_namespace: string;
  readonly default_branch: string | null;
  readonly visibility?: "public" | "internal" | "private" | undefined;
  readonly ci_config_path?: string | null | undefined;
  readonly permissions?:
    | {
        readonly project_access?:
          | { readonly access_level?: number | null | undefined }
          | null
          | undefined;
        readonly group_access?:
          | { readonly access_level?: number | null | undefined }
          | null
          | undefined;
      }
    | null
    | undefined;
};

type GitLabGroupProjectApiResponse = {
  readonly id: number;
  readonly path_with_namespace: string;
  readonly name: string;
  readonly default_branch?: string | null | undefined;
  readonly web_url?: string | null | undefined;
  readonly visibility?: "public" | "internal" | "private" | undefined;
  readonly archived?: boolean | undefined;
};

type GitLabCiLintApiResponse = {
  readonly status?: string | undefined;
  readonly valid?: boolean | undefined;
  readonly errors?: readonly string[] | undefined;
};

type GitLabRepositoryFileApiResponse = {
  readonly file_path: string;
  readonly content: string;
  readonly encoding: string;
};

type GitLabMergeRequestApiResponse = {
  readonly iid: number;
  readonly web_url: string;
  readonly source_branch?: string | undefined;
  readonly title?: string | undefined;
  readonly source_project_id?: number | undefined;
  readonly target_project_id?: number | undefined;
  readonly author?: { readonly id?: number | undefined } | undefined;
};

type GitLabCommitAction = {
  readonly action: "create" | "update";
  readonly file_path: string;
  readonly content: string;
};

export type GitLabInstallationGatewayOptions = {
  readonly token: string;
  readonly tokenAuthMode?: GitLabTokenAuthMode | undefined;
  readonly apiBaseUrl?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
};

export class GitLabInstallationGateway
  implements GitLabInstallationPort, GitLabAccountProjectsPort
{
  private readonly token: string;
  private readonly tokenAuthMode: GitLabTokenAuthMode;
  private readonly apiBaseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private userId: number | undefined;

  constructor(options: GitLabInstallationGatewayOptions) {
    if (options.token.length === 0) {
      throw new Error("gitlab_token_required");
    }
    this.token = options.token;
    this.tokenAuthMode = options.tokenAuthMode ?? "private-token";
    this.apiBaseUrl = (options.apiBaseUrl ?? defaultGitLabApiBaseUrl).replace(
      /\/+$/,
      "",
    );
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async listAccountProjects(input: {
    readonly page: number;
    readonly perPage: number;
    readonly search?: string | undefined;
  }): Promise<ScmRepositoryCatalogPage> {
    if (this.tokenAuthMode !== "bearer") {
      throw new Error("gitlab_account_oauth_required");
    }
    // The initial product consent is registered with GitLab.com only.
    // Never route that account credential to a caller-configured instance.
    if (this.apiBaseUrl !== defaultGitLabApiBaseUrl) {
      throw new Error("gitlab_account_oauth_origin_unsupported");
    }
    // GitLab's simple project representation omits fields required by the
    // catalogue (notably archived); request the full project representation.
    const params = new URLSearchParams({
      membership: "true",
      archived: "false",
      order_by: "id",
      sort: "asc",
      page: String(input.page),
      per_page: String(input.perPage),
    });
    if (input.search) params.set("search", input.search);
    const response = await this.request({
      method: "GET",
      path: `/projects?${params.toString()}`,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    await ensureOk(response);
    return mapGitLabAccountProjects({
      payload: await response.json(),
      headers: response.headers,
      sourceBaseUrl: "https://gitlab.com",
      page: input.page,
      perPage: input.perPage,
    });
  }

  async listGroupProjects(input: {
    readonly groupIdOrPath: string;
    readonly includeSubgroups: boolean;
    readonly archived: boolean;
    readonly withShared: boolean;
    readonly page: number;
    readonly perPage: number;
    readonly search?: string | undefined;
  }): Promise<GitLabGroupProjectsPage> {
    const params = new URLSearchParams({
      simple: "true",
      include_subgroups: String(input.includeSubgroups),
      archived: String(input.archived),
      with_shared: String(input.withShared),
      page: String(input.page),
      per_page: String(input.perPage),
    });
    if (input.search) {
      params.set("search", input.search);
    }
    const response = await this.request({
      method: "GET",
      path: `/groups/${encodeURIComponent(input.groupIdOrPath)}/projects?${params.toString()}`,
    });
    await ensureOk(response);
    const projects =
      (await response.json()) as readonly GitLabGroupProjectApiResponse[];

    return {
      groupIdOrPath: input.groupIdOrPath,
      page:
        parsePositiveIntegerHeader(response.headers, "x-page") ?? input.page,
      perPage:
        parsePositiveIntegerHeader(response.headers, "x-per-page") ??
        input.perPage,
      nextPage: parsePositiveIntegerHeader(response.headers, "x-next-page"),
      total: parseNonNegativeIntegerHeader(response.headers, "x-total"),
      totalPages: parseNonNegativeIntegerHeader(
        response.headers,
        "x-total-pages",
      ),
      projects: projects.map((project) => ({
        projectId: String(project.id),
        fullName: project.path_with_namespace,
        name: project.name,
        defaultBranch: project.default_branch ?? null,
        webUrl: project.web_url ?? null,
        visibility: project.visibility ?? "private",
        archived: project.archived ?? false,
      })),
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
    const project = await this.requestJson<GitLabProjectApiResponse>({
      method: "GET",
      path: `/projects/${encodeURIComponent(input.projectPathOrId)}`,
    });
    const accessLevel = Math.max(
      project.permissions?.project_access?.access_level ?? 0,
      project.permissions?.group_access?.access_level ?? 0,
    );

    const defaultBranch = project.default_branch ?? "main";
    const hasRootCiConfig = await this.hasRootCiConfig({
      projectId: String(project.id),
      ref: defaultBranch,
    });

    return {
      projectId: String(project.id),
      fullName: project.path_with_namespace,
      defaultBranch,
      visibility: project.visibility ?? "private",
      ciConfigPath: project.ci_config_path?.trim() || null,
      hasRootCiConfig,
      canEditProjectSettings: accessLevel >= maintainerAccessLevel,
      canCreateMergeRequest: accessLevel >= developerAccessLevel,
    };
  }

  async lintCiConfig(input: {
    readonly projectId: string;
    readonly content: string;
    readonly ref: string;
  }): Promise<GitLabCiLintResult> {
    const lint = await this.requestJson<GitLabCiLintApiResponse>({
      method: "POST",
      path: `/projects/${encodeURIComponent(input.projectId)}/ci/lint`,
      body: {
        content: input.content,
        include_merged_yaml: true,
        include_jobs: false,
        ref: input.ref,
      },
    });
    const valid = lint.valid === true || lint.status === "valid";
    return {
      valid,
      errors: lint.errors ?? [],
    };
  }

  async updateProjectCiConfigPath(input: {
    readonly projectId: string;
    readonly ciConfigPath: string;
  }): Promise<void> {
    await this.requestJson({
      method: "PUT",
      path: `/projects/${encodeURIComponent(input.projectId)}`,
      body: { ci_config_path: input.ciConfigPath },
    });
  }

  async upsertCiVariable(input: {
    readonly variable: GitLabCiVariableSpec;
  }): Promise<void> {
    const endpoint = variableEndpoint(input.variable);
    const body = variableBody(input.variable);
    const updated = await this.request({
      method: "PUT",
      path: `${endpoint}/${encodeURIComponent(input.variable.key)}`,
      body,
      allowNotFound: true,
    });
    if (updated.status !== 404) {
      await ensureOk(updated);
      return;
    }
    const created = await this.request({
      method: "POST",
      path: endpoint,
      body: {
        key: input.variable.key,
        ...body,
      },
    });
    await ensureOk(created);
  }

  async createSetupMergeRequest(input: {
    readonly projectId: string;
    readonly sourceBranch: string;
    readonly targetBranch: string;
    readonly title: string;
    readonly description: string;
    readonly prepared: GitLabPreparedSetup;
  }): Promise<{ readonly iid: string; readonly webUrl: string }> {
    const actions = input.prepared.files.map((file) => ({
      action: file.action,
      file_path: file.path,
      content: file.content,
    }));
    // A repeated install must not stack up setup branches and merge requests.
    const open = await this.findOpenSetupMergeRequest(input);
    if (
      open &&
      (await this.carriesActions(input.projectId, open.sourceBranch, actions))
    ) {
      return { iid: open.iid, webUrl: open.webUrl };
    }
    // Commit and create the branch from the validated immutable snapshot.
    await this.requestJson({
      method: "POST",
      path: `/projects/${encodeURIComponent(input.projectId)}/repository/commits`,
      body: {
        branch: input.sourceBranch,
        start_sha: input.prepared.baseSha,
        commit_message: "Install ReviewRouter GitLab CI include",
        actions,
      },
    });
    const mergeRequest = await this.requestJson<GitLabMergeRequestApiResponse>({
      method: "POST",
      path: `/projects/${encodeURIComponent(input.projectId)}/merge_requests`,
      body: {
        source_branch: input.sourceBranch,
        target_branch: input.targetBranch,
        title: input.title,
        description: input.description,
        remove_source_branch: true,
      },
    });
    if (open) {
      // Our own merge request no longer matches what is installed now (the
      // control project or the target file changed). It is closed only once its
      // replacement exists, so a failure above never leaves the project without one.
      await this.requestJson({
        method: "PUT",
        path: `/projects/${encodeURIComponent(input.projectId)}/merge_requests/${open.iid}`,
        body: { state_event: "close" },
      });
    }
    return {
      iid: String(mergeRequest.iid),
      webUrl: mergeRequest.web_url,
    };
  }

  async validateSetupMergeRequest(input: {
    readonly projectId: string;
    readonly targetBranch: string;
    readonly files: readonly GitLabSetupMergeRequestFile[];
  }): Promise<GitLabSetupMergeRequestValidation> {
    const baseSha = await this.getBranchHead(
      input.projectId,
      input.targetBranch,
    );
    let built;
    try {
      built = await this.buildCommitActions({
        projectId: input.projectId,
        ref: baseSha,
        files: input.files,
      });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith("gitlab_ci_unparseable")
      ) {
        return {
          status: "invalid",
          reason: "ci_lint_invalid",
          lintErrors: [error.message.replace("gitlab_ci_unparseable: ", "")],
        };
      }
      throw error;
    }
    // The merged or unchanged file is what the project will run: refuse a setup GitLab
    // cannot build (custom stages, broken YAML) before anything is created.
    for (const action of built.actions) {
      const lint = await this.lintCiConfig({
        projectId: input.projectId,
        content: action.content,
        ref: input.targetBranch,
      });
      if (!lint.valid) {
        return {
          status: "invalid",
          reason: "ci_lint_invalid",
          lintErrors: lint.errors,
        };
      }
    }
    // CI lint uses branch context; reject a moving branch before applying.
    if (
      (await this.getBranchHead(input.projectId, input.targetBranch)) !==
      baseSha
    ) {
      return {
        status: "invalid",
        reason: "ci_lint_invalid",
        lintErrors: [
          "The target branch changed during setup validation; retry.",
        ],
      };
    }
    if (!built.changed) return { status: "unchanged" };
    return {
      status: "ready",
      prepared: {
        baseSha,
        files: built.actions.map((action) => ({
          action: action.action,
          path: action.file_path,
          content: action.content,
        })),
      },
    };
  }

  private async hasRootCiConfig(input: {
    readonly projectId: string;
    readonly ref: string;
  }): Promise<boolean> {
    try {
      return (
        (await this.getRepositoryFile({
          projectId: input.projectId,
          path: ".gitlab-ci.yml",
          ref: input.ref,
        })) !== null
      );
    } catch (error) {
      // A token that cannot read the repository must not abort the settings
      // read; assuming a file exists only routes the install through a merge request.
      if (error instanceof Error && error.message === "gitlab_api_error_403") {
        return true;
      }
      throw error;
    }
  }

  private async currentUserId(): Promise<number> {
    this.userId ??= (
      await this.requestJson<{ readonly id: number }>({
        method: "GET",
        path: "/user",
      })
    ).id;
    return this.userId;
  }

  private async carriesActions(
    projectId: string,
    sourceBranch: string,
    actions: readonly GitLabCommitAction[],
  ): Promise<boolean> {
    for (const action of actions) {
      const file = await this.getRepositoryFile({
        projectId,
        path: action.file_path,
        ref: sourceBranch,
      });
      if (file?.content !== action.content) return false;
    }
    return true;
  }

  private async findOpenSetupMergeRequest(input: {
    readonly projectId: string;
    readonly sourceBranch: string;
    readonly targetBranch: string;
    readonly title: string;
  }): Promise<{
    readonly iid: string;
    readonly webUrl: string;
    readonly sourceBranch: string;
  } | null> {
    // Setup branches are `<prefix>-<project id>-<timestamp>`: match the family.
    const family = input.sourceBranch.slice(
      0,
      input.sourceBranch.lastIndexOf("-") + 1,
    );
    const me = await this.currentUserId();
    const params = new URLSearchParams({
      state: "opened",
      target_branch: input.targetBranch,
      author_id: String(me),
      per_page: "100",
    });
    let page = 1;
    while (true) {
      params.set("page", String(page));
      const response = await this.request({
        method: "GET",
        path: `/projects/${encodeURIComponent(input.projectId)}/merge_requests?${params.toString()}`,
      });
      await ensureOk(response);
      const merged =
        (await response.json()) as readonly GitLabMergeRequestApiResponse[];
      const existing = merged.find(
        (mergeRequest) =>
          stripDraftPrefix(mergeRequest.title) === input.title &&
          mergeRequest.source_branch?.startsWith(family) === true &&
          // Only a merge request this token's user opened inside the project:
          // a fork's or a stranger's look-alike is never offered as ours.
          mergeRequest.author?.id === me &&
          String(mergeRequest.source_project_id) === input.projectId &&
          String(mergeRequest.target_project_id) === input.projectId,
      );
      if (existing?.source_branch) {
        return {
          iid: String(existing.iid),
          webUrl: existing.web_url,
          sourceBranch: existing.source_branch,
        };
      }
      const nextPage = parsePositiveIntegerHeader(
        response.headers,
        "x-next-page",
      );
      if (nextPage === null) return null;
      if (nextPage <= page) throw new Error("gitlab_invalid_pagination");
      page = nextPage;
    }
  }

  private async getBranchHead(
    projectId: string,
    branch: string,
  ): Promise<string> {
    const result = await this.requestJson<{
      readonly commit: { readonly id: string };
    }>({
      method: "GET",
      path: `/projects/${encodeURIComponent(projectId)}/repository/branches/${encodeURIComponent(branch)}`,
    });
    return result.commit.id;
  }

  private async buildCommitActions(input: {
    readonly projectId: string;
    readonly ref: string;
    readonly files: readonly GitLabSetupMergeRequestFile[];
  }): Promise<{
    readonly actions: readonly GitLabCommitAction[];
    readonly changed: boolean;
  }> {
    const actions: GitLabCommitAction[] = [];
    let changed = false;
    for (const file of input.files) {
      const existing = await this.getRepositoryFile({
        projectId: input.projectId,
        path: file.path,
        ref: input.ref,
      });
      const merged = existing
        ? mergeReviewRouterInclude(existing.content, file.content)
        : { content: file.content, changed: true };
      const content = merged.content;
      if (merged.changed) changed = true;
      actions.push({
        action: existing ? "update" : "create",
        file_path: file.path,
        content,
      });
    }
    return { actions, changed };
  }

  private async getRepositoryFile(input: {
    readonly projectId: string;
    readonly path: string;
    readonly ref: string;
  }): Promise<{ readonly content: string } | null> {
    const params = new URLSearchParams({ ref: input.ref });
    const response = await this.request({
      method: "GET",
      path: `/projects/${encodeURIComponent(input.projectId)}/repository/files/${encodeURIComponent(input.path)}?${params.toString()}`,
      allowNotFound: true,
    });
    if (response.status === 404) {
      return null;
    }
    await ensureOk(response);
    const file = (await response.json()) as GitLabRepositoryFileApiResponse;
    if (file.encoding !== "base64") {
      throw new Error("gitlab_repository_file_encoding_unsupported");
    }
    return {
      content: Buffer.from(file.content, "base64").toString("utf8"),
    };
  }

  private async requestJson<T = unknown>(input: {
    readonly method: string;
    readonly path: string;
    readonly body?: unknown | undefined;
  }): Promise<T> {
    const response = await this.request(input);
    await ensureOk(response);
    return (await response.json()) as T;
  }

  private async request(input: {
    readonly method: string;
    readonly path: string;
    readonly body?: unknown | undefined;
    readonly allowNotFound?: boolean | undefined;
    readonly redirect?: RequestRedirect | undefined;
    readonly signal?: AbortSignal | undefined;
  }): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...this.authHeaders(),
    };
    const init: RequestInit = {
      method: input.method,
      headers,
      ...(input.redirect === undefined ? {} : { redirect: input.redirect }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    };
    if (input.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(input.body);
    }
    const response = await this.fetchImpl(
      `${this.apiBaseUrl}${input.path}`,
      init,
    );
    if (input.allowNotFound && response.status === 404) {
      return response;
    }
    return response;
  }

  private authHeaders(): Record<string, string> {
    if (this.tokenAuthMode === "bearer") {
      return { Authorization: `Bearer ${this.token}` };
    }
    return { "PRIVATE-TOKEN": this.token };
  }
}

function variableEndpoint(variable: GitLabCiVariableSpec): string {
  const encodedId = encodeURIComponent(variable.target.id);
  return variable.target.kind === "group"
    ? `/groups/${encodedId}/variables`
    : `/projects/${encodedId}/variables`;
}

function variableBody(variable: GitLabCiVariableSpec): Record<string, unknown> {
  return {
    value: variable.value,
    protected: variable.protected ?? false,
    masked: variable.masked ?? false,
    raw: variable.raw ?? true,
    variable_type: variable.variableType ?? "env_var",
  };
}

function stripDraftPrefix(title: string | undefined): string | undefined {
  return title?.replace(/^(?:draft:|\[draft\]|\(draft\))\s*/i, "");
}

async function ensureOk(response: Response): Promise<void> {
  if (!response.ok) {
    throw new Error(`gitlab_api_error_${response.status}`);
  }
}

function parsePositiveIntegerHeader(
  headers: Headers,
  name: string,
): number | null {
  const value = headers.get(name)?.trim();
  if (!value) {
    return null;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseNonNegativeIntegerHeader(
  headers: Headers,
  name: string,
): number | null {
  const value = headers.get(name)?.trim();
  if (!value) {
    return null;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}
