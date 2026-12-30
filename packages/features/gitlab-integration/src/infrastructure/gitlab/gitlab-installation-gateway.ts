import {
  generateSealedSecretKey,
  openSealedSecret,
  sealSecret,
  type ScmRepositoryCatalogPage,
} from "@reviewrouter/shared";
import { z } from "zod";
import type { GitLabAccountProjectsPort } from "../../application/ports/gitlab-account-projects-port";
import { mapGitLabAccountProjects } from "./gitlab-account-projects";
import { mergeReviewRouterInclude } from "./gitlab-ci-include-merge";
import { mergeGitLabProtectedReviewCi } from "./gitlab-protected-ci-merge";
import { assertGitLabRunnerTagScope } from "./gitlab-runner-tag-scope";
import { attestGitLabProtectedReviewJob } from "./gitlab-protected-ci-attestation";
import { GitLabProtectedBranchPolicyGateway } from "./gitlab-protected-branch-policy-gateway";
import {
  gitLabProtectedReviewEnvironment,
  renderGitLabProtectedReviewCiConfig,
} from "../../domain/gitlab-protected-review-config";
import type {
  GitLabInstallationPort,
  GitLabPreparedSetup,
  GitLabSetupMergeRequestValidation,
  GitLabSetupMergeRequestResult,
} from "../../application/ports/gitlab-installation-port";
import {
  buildGitLabCiConfigPath,
  buildGitLabReviewRouterVariables,
  buildGitLabSetupBranchName,
  normalizeOptionalCiConfigPath,
  renderGitLabReviewRouterSetupInclude,
} from "../../domain/gitlab-installation";
import type {
  GitLabCiLintResult,
  GitLabGroupProjectsPage,
  GitLabGroupProject,
  GitLabCiVariableSpec,
  GitLabProjectInstallationSettings,
  GitLabSetupMergeRequestFile,
} from "../../domain/gitlab-installation";
import { type GitLabInstance } from "@reviewrouter/shared/scm";

const maintainerAccessLevel = 40;
const ownerAccessLevel = 50;
const developerAccessLevel = 30;
const productReviewVariableKeys = [
  "REVIEWROUTER_API_URL",
  "REVIEWROUTER_ID_TOKEN_AUDIENCE",
  "REVIEWROUTER_GITLAB_TOKEN",
  "REVIEWROUTER_GITLAB_CREDENTIAL_KEY",
] as const;
const selectedProjectSchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  path_with_namespace: z.string().min(3).max(1024),
  name: z.string().min(1).max(255),
  default_branch: z.string().min(1).max(1024),
  visibility: z.enum(["private", "internal", "public"]),
  archived: z.literal(false),
  web_url: z.string().url().max(2048),
});
const selectedMemberSchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  access_level: z.number().int().min(0).max(50),
});

const groupSchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  name: z.string().min(1).max(255),
  full_path: z.string().min(1).max(1024),
  parent_id: z.number().int().positive().nullable(),
  avatar_url: z.unknown().optional(),
});
// Only the connection flow needs these; other readers of a project ignore them.
const projectNamespaceSchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  namespace: z.object({
    id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    kind: z.enum(["user", "group"]),
    name: z.string().min(1).max(255),
    full_path: z.string().min(1).max(1024),
    parent_id: z.number().int().positive().nullable(),
    avatar_url: z.unknown().optional(),
  }),
  owner: z
    .object({ id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) })
    .optional(),
});

export type GitLabRootNamespace = Readonly<{
  id: string;
  name: string;
  kind: "user" | "group";
  /** Only for personal namespaces. */
  ownerUserId: string | null;
  /** Undefined means the GitLab response omitted this optional field. */
  avatarUrl?: string | null | undefined;
}>;

function namespaceAvatarUrl(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username ||
      url.password
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}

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
  readonly merged_yaml?: string | undefined;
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
  readonly instance: GitLabInstance;
  /** Optional session and workspace fence for every provider request. */
  readonly assertCurrent?: (() => Promise<void>) | undefined;
};

export class GitLabInstallationGateway
  implements GitLabInstallationPort, GitLabAccountProjectsPort
{
  private readonly token: string;
  private readonly tokenAuthMode: GitLabTokenAuthMode;
  private readonly instance: GitLabInstance;
  private readonly assertCurrent: (() => Promise<void>) | undefined;
  private userId: number | undefined;

  constructor(options: GitLabInstallationGatewayOptions) {
    if (options.token.length === 0) {
      throw new Error("gitlab_token_required");
    }
    this.token = options.token;
    this.tokenAuthMode = options.tokenAuthMode ?? "private-token";
    this.instance = options.instance;
    this.assertCurrent = options.assertCurrent;
  }

  async listAccountProjects(input: {
    readonly page: number;
    readonly perPage: number;
    readonly search?: string | undefined;
  }): Promise<ScmRepositoryCatalogPage> {
    if (this.tokenAuthMode !== "bearer") {
      throw new Error("gitlab_account_oauth_required");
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
    if (input.search) {
      params.set("search", input.search);
      params.set("search_namespaces", "true");
    }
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
      sourceBaseUrl: this.instance.baseUrl,
      page: input.page,
      perPage: input.perPage,
    });
  }

  /** Build and attest the protected root CI change without mutating GitLab. */
  async prepareProtectedReviewSetup(input: {
    readonly projectId: string;
    readonly fullName: string;
    readonly runtimeImage: string;
    readonly trustedRuntimeImages?: readonly string[] | undefined;
    readonly managedBranch?:
      | Readonly<{
          name: string;
          commitSha: string;
          /** As recorded at setup, never read from the branch. */
          runnerTag?: string | undefined;
        }>
      | undefined;
  }): Promise<{
    readonly protectedBranch: string;
    readonly configSha: string;
    readonly configRefUri: string;
    readonly changed: boolean;
    readonly prepared: GitLabPreparedSetup;
  }> {
    this.assertProductOAuthProject(input.projectId);
    const runnerTag = input.managedBranch?.runnerTag;
    assertGitLabRunnerTagScope(this.instance, runnerTag);
    const policy = new GitLabProtectedBranchPolicyGateway(
      this.token,
      this.instance,
    );
    await this.assertCurrent?.();
    const before = await policy.inspect(input);
    await this.assertCurrent?.();
    const existing = await this.getRepositoryFile({
      projectId: input.projectId,
      path: ".gitlab-ci.yml",
      ref: before.configSha,
    });
    const merged = mergeGitLabProtectedReviewCi({
      existingContent: existing?.content ?? "",
      runnerTag,
      runtimeImage: input.runtimeImage,
      ...(input.trustedRuntimeImages
        ? { trustedRuntimeImages: input.trustedRuntimeImages }
        : {}),
    });
    const lint = await this.requestJson<GitLabCiLintApiResponse>({
      method: "POST",
      path: `/projects/${input.projectId}/ci/lint?include_merged_yaml=true`,
      body: {
        content: merged.content,
        include_merged_yaml: true,
        ref: before.configSha,
      },
    });
    if (lint.valid !== true || typeof lint.merged_yaml !== "string")
      throw new Error("gitlab_protected_ci_lint_invalid");
    attestGitLabProtectedReviewJob({
      rootContent: merged.content,
      mergedYaml: lint.merged_yaml,
      runtimeImage: input.runtimeImage,
      runnerTag,
    });
    await this.assertCurrent?.();
    const after = await policy.inspect(input);
    await this.assertCurrent?.();
    if (
      before.protectedBranch !== after.protectedBranch ||
      before.configSha !== after.configSha ||
      before.configRefUri !== after.configRefUri
    )
      throw new Error("gitlab_protected_ci_changed");
    return {
      protectedBranch: before.protectedBranch,
      configSha: before.configSha,
      configRefUri: before.configRefUri,
      changed: merged.changed,
      prepared: {
        baseSha: before.configSha,
        files: [
          {
            path: ".gitlab-ci.yml",
            action: existing ? "update" : "create",
            content: merged.content,
          },
        ],
      },
    };
  }

  /** A matching name is only a conflict, never proof that the branch is ours. */
  async assertNoUnclaimedManagedBranch(projectId: string): Promise<void> {
    this.assertProductOAuthProject(projectId);
    for (let page = 1; page <= 11; page++) {
      const rows: unknown = await this.requestJson({
        method: "GET",
        path: `/projects/${projectId}/repository/branches?per_page=100&page=${page}`,
      });
      if (
        !Array.isArray(rows) ||
        rows.length > 100 ||
        (page === 11 && rows.length)
      )
        throw new Error("gitlab_project_setup_repair_required");
      for (const row of rows) {
        if (!row || typeof row !== "object" || typeof row.name !== "string")
          throw new Error("gitlab_project_setup_repair_required");
        if (/^reviewrouter\/managed-[a-f0-9]{32}$/u.test(row.name))
          throw new Error("gitlab_branch_conflict");
      }
      // A provider may return a short page before the end.
      if (rows.length === 0) return;
    }
    throw new Error("gitlab_project_setup_repair_required");
  }

  /** Check the immutable base and the standalone managed CI before claiming
   * a branch. The caller must journal the claim before any provider mutation. */
  async inspectManagedReviewBranchBase(input: {
    readonly projectId: string;
    readonly fullName: string;
    readonly runtimeImage: string;
    readonly runnerTag?: string | undefined;
  }): Promise<{ readonly baseSha: string; readonly baseHasRootCi: boolean }> {
    this.assertProductOAuthProject(input.projectId);
    assertGitLabRunnerTagScope(this.instance, input.runnerTag);
    const policy = new GitLabProtectedBranchPolicyGateway(
      this.token,
      this.instance,
    );
    await this.assertCurrent?.();
    const before = await policy.inspectManagedBase(input);
    const existing = await this.getRepositoryFile({
      projectId: input.projectId,
      path: ".gitlab-ci.yml",
      ref: before.configSha,
    });
    const content = renderGitLabProtectedReviewCiConfig({
      runtimeImage: input.runtimeImage,
      runnerTag: input.runnerTag,
    });
    const lint = await this.requestJson<GitLabCiLintApiResponse>({
      method: "POST",
      path: `/projects/${input.projectId}/ci/lint?include_merged_yaml=true`,
      body: { content, include_merged_yaml: true, ref: before.configSha },
    });
    if (lint.valid !== true || typeof lint.merged_yaml !== "string")
      throw new Error("gitlab_protected_ci_lint_invalid");
    attestGitLabProtectedReviewJob({
      rootContent: content,
      mergedYaml: lint.merged_yaml,
      runtimeImage: input.runtimeImage,
      runnerTag: input.runnerTag,
    });
    await this.assertCurrent?.();
    const after = await policy.inspectManagedBase(input);
    await this.assertCurrent?.();
    if (
      before.protectedBranch !== after.protectedBranch ||
      before.configSha !== after.configSha ||
      before.configRefUri !== after.configRefUri
    )
      throw new Error("gitlab_protected_ci_changed");
    return { baseSha: before.configSha, baseHasRootCi: existing !== null };
  }

  /** Resolve an explicitly selected ID again with current provider authority. */
  async resolveSelectedAccountProject(input: {
    readonly projectId: string;
    readonly externalUserId: string;
  }): Promise<GitLabGroupProject> {
    this.assertProductOAuthProject(input.projectId);
    if (
      !/^[1-9][0-9]{0,15}$/u.test(input.externalUserId) ||
      !Number.isSafeInteger(Number(input.externalUserId))
    ) {
      throw new Error("gitlab_project_selection_invalid");
    }
    const projectResponse = await this.request({
      method: "GET",
      path: `/projects/${input.projectId}`,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    await ensureOk(projectResponse);
    const projectPayload: unknown = await projectResponse.json();
    const archivedProject = z
      .object({
        id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        archived: z.literal(true),
      })
      .safeParse(projectPayload);
    if (
      archivedProject.success &&
      String(archivedProject.data.id) === input.projectId
    )
      throw new Error("gitlab_project_archived");
    const project = selectedProjectSchema.safeParse(projectPayload);
    if (
      !project.success ||
      String(project.data.id) !== input.projectId ||
      !project.data.web_url.startsWith(`${this.instance.baseUrl}/`) ||
      /[\p{Cc}]/u.test(project.data.path_with_namespace) ||
      project.data.path_with_namespace
        .split("/")
        .some((part) => !part || part === "." || part === "..")
    ) {
      throw new Error("gitlab_project_selection_unavailable");
    }
    const memberResponse = await this.request({
      method: "GET",
      path: `/projects/${input.projectId}/members/all/${input.externalUserId}`,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (memberResponse.status === 403 || memberResponse.status === 404) {
      throw new Error("gitlab_project_permission_required");
    }
    await ensureOk(memberResponse);
    const member = selectedMemberSchema.safeParse(await memberResponse.json());
    if (!member.success || String(member.data.id) !== input.externalUserId) {
      throw new Error("gitlab_project_selection_unavailable");
    }
    if (member.data.access_level < 40) {
      throw new Error("gitlab_project_permission_required");
    }
    return {
      projectId: input.projectId,
      fullName: project.data.path_with_namespace,
      name: project.data.name,
      defaultBranch: project.data.default_branch,
      webUrl: project.data.web_url,
      visibility: project.data.visibility,
      archived: false,
    };
  }

  /** The top-level namespace (account or root group) a project belongs to. */
  async resolveProjectRootNamespace(input: {
    readonly projectId: string;
  }): Promise<GitLabRootNamespace> {
    this.assertProductOAuthProject(input.projectId);
    const project = projectNamespaceSchema.safeParse(
      await this.requestJson({
        method: "GET",
        path: `/projects/${input.projectId}`,
      }),
    );
    if (!project.success || String(project.data.id) !== input.projectId)
      throw new Error("gitlab_project_namespace_unavailable");
    const { namespace, owner } = project.data;
    const rootPath = namespace.full_path.split("/")[0]!;
    if (namespace.kind === "user") {
      if (namespace.parent_id !== null || namespace.full_path !== rootPath)
        throw new Error("gitlab_project_namespace_unavailable");
      return {
        id: String(namespace.id),
        name: namespace.name,
        kind: "user",
        ownerUserId: owner ? String(owner.id) : null,
        avatarUrl: namespaceAvatarUrl(namespace.avatar_url),
      };
    }
    if (namespace.parent_id === null && namespace.full_path === rootPath)
      return {
        id: String(namespace.id),
        name: namespace.name,
        kind: "group",
        ownerUserId: null,
        avatarUrl: namespaceAvatarUrl(namespace.avatar_url),
      };
    const response = await this.request({
      method: "GET",
      path: `/groups/${encodeURIComponent(rootPath)}?with_projects=false`,
    });
    if (response.status === 403 || response.status === 404)
      throw new Error("gitlab_project_namespace_unavailable");
    await ensureOk(response);
    const group = groupSchema.safeParse(await response.json());
    if (
      !group.success ||
      group.data.parent_id !== null ||
      group.data.full_path !== rootPath
    )
      throw new Error("gitlab_project_namespace_unavailable");
    return {
      id: String(group.data.id),
      name: group.data.name,
      kind: "group",
      ownerUserId: null,
      avatarUrl: namespaceAvatarUrl(group.data.avatar_url),
    };
  }

  /** Proof of control: own personal namespace, or Owner of the root group. */
  async isRootNamespaceOwner(input: {
    readonly namespace: GitLabRootNamespace;
    readonly externalUserId: string;
  }): Promise<boolean> {
    if (input.namespace.kind === "user")
      return input.namespace.ownerUserId === input.externalUserId;
    if (!/^[1-9][0-9]{0,15}$/u.test(input.externalUserId)) return false;
    const response = await this.request({
      method: "GET",
      path: `/groups/${input.namespace.id}/members/all/${input.externalUserId}`,
    });
    if (response.status === 403 || response.status === 404) return false;
    await ensureOk(response);
    const member = selectedMemberSchema.safeParse(await response.json());
    return (
      member.success &&
      String(member.data.id) === input.externalUserId &&
      member.data.access_level === ownerAccessLevel
    );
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

  /** Automatic setup must never overwrite pre-existing project variables. */
  async assertProjectReviewVariablesAbsent(projectId: string): Promise<void> {
    this.assertProductOAuthProject(projectId);
    for (const key of productReviewVariableKeys) {
      const response = await this.request({
        method: "GET",
        path: `/projects/${projectId}/variables/${key}`,
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
      // Do not read or log existing values, even when they belong to us.
      if (response.ok) throw new Error("gitlab_project_variable_conflict");
      if (response.status !== 404) await ensureOk(response);
    }
    const response = await this.request({
      method: "GET",
      path: `/projects/${projectId}/secure_files?per_page=100&page=1`,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok || response.headers.get("x-next-page")?.trim())
      throw new Error("gitlab_project_setup_repair_required");
    const files: unknown = await response.json();
    if (!Array.isArray(files) || files.length >= 100)
      throw new Error("gitlab_project_setup_repair_required");
    for (const file of files) {
      if (!file || typeof file !== "object" || typeof file.name !== "string")
        throw new Error("gitlab_project_setup_repair_required");
      if (
        file.name.startsWith(`reviewrouter-publisher-${projectId}-`) ||
        file.name.startsWith(`reviewrouter-publisher-lock-${projectId}-`)
      )
        throw new Error("gitlab_project_variable_conflict");
    }
  }

  /** POST only: a concurrent or user-owned variable is a conflict, not an update. */
  async createProjectReviewVariable(
    variable: GitLabCiVariableSpec,
  ): Promise<void> {
    if (variable.target.kind !== "project") {
      throw new Error("gitlab_project_variable_target_invalid");
    }
    this.assertProductOAuthProject(variable.target.id);
    if (
      !productReviewVariableKeys.includes(
        variable.key as (typeof productReviewVariableKeys)[number],
      )
    ) {
      throw new Error("gitlab_project_variable_key_invalid");
    }
    const body = variableBody(variable);
    let response: Response;
    try {
      response = await this.request({
        method: "POST",
        path: `/projects/${variable.target.id}/variables`,
        body: { key: variable.key, ...body },
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new Error("gitlab_project_variable_repair_required");
    }
    if (response.status >= 500 || response.status === 408) {
      throw new Error("gitlab_project_variable_repair_required");
    }
    await ensureOk(response);
  }

  /** Creates a new encrypted file; an uncertain upload is never replayed. */
  async createEncryptedProjectPublisher(input: {
    readonly projectId: string;
    readonly accountId: string;
    readonly tokenId: string;
    readonly token: string;
  }): Promise<string> {
    this.assertProductOAuthProject(input.projectId);
    if (
      ![input.accountId, input.tokenId].every(
        (id) =>
          /^[1-9][0-9]{0,15}$/u.test(id) && Number.isSafeInteger(Number(id)),
      ) ||
      !input.token ||
      input.token !== input.token.trim() ||
      input.token.length > 16_384
    )
      throw new Error("gitlab_project_setup_repair_required");
    const name = `reviewrouter-publisher-${input.projectId}-${input.accountId}-${input.tokenId}.json`;
    const key = generateSealedSecretKey();
    const sealed = await sealSecret({
      key,
      plaintext: input.token,
      associatedData: `reviewrouter.gitlab.publisher.v1\n${input.projectId}\n${input.accountId}\n${input.tokenId}`,
    });
    const content = JSON.stringify({
      version: 1,
      projectId: input.projectId,
      accountId: input.accountId,
      tokenId: input.tokenId,
      ...sealed,
    });
    const checksum = Array.from(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(content),
        ),
      ),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    const body = new FormData();
    body.set("name", name);
    body.set(
      "file",
      new Blob([content], { type: "application/json" }),
      "credential.json",
    );
    let response: Response;
    try {
      await this.assertCurrent?.();
      response = await this.instance.fetch(
        `${this.instance.apiUrl}/projects/${input.projectId}/secure_files`,
        {
          method: "POST",
          headers: { Accept: "application/json", ...this.authHeaders() },
          body,
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        },
      );
      await this.assertCurrent?.();
    } catch {
      throw new Error("gitlab_project_setup_repair_required");
    }
    if (!response.ok) throw new Error("gitlab_project_setup_repair_required");
    let metadata: unknown;
    try {
      metadata = await response.json();
    } catch {
      throw new Error("gitlab_project_setup_repair_required");
    }
    const parsed = z
      .object({
        id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        name: z.literal(name),
        checksum_algorithm: z.literal("sha256"),
        checksum: z.literal(checksum),
      })
      .safeParse(metadata);
    if (!parsed.success)
      throw new Error("gitlab_project_setup_repair_required");
    // GitLab permits multiple secure files with the same name. The journal
    // serializes our installers, but a conflicting external write must not be
    // reported as a successful installation. This check is not a lock.
    try {
      const list = await this.request({
        method: "GET",
        path: `/projects/${input.projectId}/secure_files?per_page=100&page=1`,
      });
      if (!list.ok || list.headers.get("x-next-page")?.trim())
        throw new Error("invalid");
      const files = z
        .array(
          z.object({
            id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
            name: z.string(),
          }),
        )
        .max(100)
        .parse(await list.json());
      const managed = files.filter(
        (file) =>
          file.name.startsWith(`reviewrouter-publisher-${input.projectId}-`) ||
          file.name.startsWith(
            `reviewrouter-publisher-lock-${input.projectId}-`,
          ),
      );
      if (
        managed.length !== 1 ||
        managed[0]?.id !== parsed.data.id ||
        managed[0]?.name !== name
      )
        throw new Error("invalid");
    } catch {
      throw new Error("gitlab_project_setup_repair_required");
    }
    return key;
  }

  /** Caller must claim the durable rotation journal before invoking this mutation. */
  async replaceEncryptedProjectPublisher(input: {
    readonly projectId: string;
    readonly accountId: string;
    readonly oldTokenId: string;
    readonly newTokenId: string;
    readonly newToken: string;
    readonly now: Date;
  }): Promise<void> {
    this.assertProductOAuthProject(input.projectId);
    const validId = (id: string) =>
      /^[1-9][0-9]{0,15}$/u.test(id) && Number.isSafeInteger(Number(id));
    if (
      ![input.accountId, input.oldTokenId, input.newTokenId].every(validId) ||
      input.oldTokenId === input.newTokenId ||
      !input.newToken ||
      input.newToken !== input.newToken.trim() ||
      input.newToken.length > 16_384 ||
      !Number.isFinite(input.now.getTime())
    )
      throw new Error("gitlab_project_setup_repair_required");
    try {
      // A successful create response alone does not prove the token remains
      // active or belongs to the recorded publisher at handover time.
      await this.assertCurrent?.();
      const self = await this.instance.fetch(
        `${this.instance.apiUrl}/personal_access_tokens/self`,
        {
          method: "GET",
          headers: {
            Accept: "application/json",
            "PRIVATE-TOKEN": input.newToken,
          },
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        },
      );
      await this.assertCurrent?.();
      if (!self.ok) throw new Error("invalid");
      const identity = z
        .object({
          id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
          user_id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
          active: z.literal(true),
          revoked: z.literal(false),
          scopes: z.array(z.string()),
          expires_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
        })
        .parse(await self.json());
      const expiry = new Date(`${identity.expires_at}T00:00:00.000Z`);
      if (
        String(identity.id) !== input.newTokenId ||
        String(identity.user_id) !== input.accountId ||
        identity.scopes.length !== 1 ||
        identity.scopes[0] !== "api" ||
        !Number.isFinite(expiry.getTime()) ||
        expiry.toISOString().slice(0, 10) !== identity.expires_at ||
        expiry.getTime() <= input.now.getTime()
      )
        throw new Error("invalid");
      const key = await this.readPublisherSecretVariable(
        input.projectId,
        "REVIEWROUTER_GITLAB_CREDENTIAL_KEY",
      );
      if (
        !key ||
        (await this.readPublisherSecretVariable(
          input.projectId,
          "REVIEWROUTER_GITLAB_TOKEN",
        ))
      )
        throw new Error("invalid");
      // Authenticate the existing envelope before making a provider mutation.
      await this.readEncryptedPublisherForReconciliation({
        projectId: input.projectId,
        accountId: input.accountId,
        tokenId: input.oldTokenId,
        key,
      });
      const prefix = `reviewrouter-publisher-${input.projectId}-`;
      const lockPrefix = `reviewrouter-publisher-lock-${input.projectId}-`;
      const oldName = `${prefix}${input.accountId}-${input.oldTokenId}.json`;
      const newName = `${prefix}${input.accountId}-${input.newTokenId}.json`;
      const base = `/projects/${input.projectId}/secure_files`;
      const listManaged = async () => {
        const response = await this.request({
          method: "GET",
          path: `${base}?per_page=100&page=1`,
        });
        if (!response.ok || response.headers.get("x-next-page")?.trim())
          throw new Error("invalid");
        const files = z
          .array(
            z.object({
              id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
              name: z.string(),
            }),
          )
          .max(100)
          .parse(await response.json());
        return {
          count: files.length,
          managed: files.filter(
            (file) =>
              file.name.startsWith(prefix) || file.name.startsWith(lockPrefix),
          ),
        };
      };
      const before = await listManaged();
      if (
        before.count >= 100 ||
        before.managed.length !== 1 ||
        before.managed[0]?.name !== oldName
      )
        throw new Error("invalid");
      const oldId = before.managed[0].id;
      const sealed = await sealSecret({
        key,
        plaintext: input.newToken,
        associatedData: `reviewrouter.gitlab.publisher.v1\n${input.projectId}\n${input.accountId}\n${input.newTokenId}`,
      });
      const content = JSON.stringify({
        version: 1,
        projectId: input.projectId,
        accountId: input.accountId,
        tokenId: input.newTokenId,
        ...sealed,
      });
      const checksum = Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(content),
          ),
        ),
        (byte) => byte.toString(16).padStart(2, "0"),
      ).join("");
      const body = new FormData();
      body.set("name", newName);
      body.set(
        "file",
        new Blob([content], { type: "application/json" }),
        "credential.json",
      );
      await this.assertCurrent?.();
      const upload = await this.instance.fetch(
        `${this.instance.apiUrl}${base}`,
        {
          method: "POST",
          headers: { Accept: "application/json", ...this.authHeaders() },
          body,
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        },
      );
      await this.assertCurrent?.();
      if (!upload.ok) throw new Error("invalid");
      const metadata = z
        .object({
          id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
          name: z.literal(newName),
          checksum_algorithm: z.literal("sha256"),
          checksum: z.literal(checksum),
        })
        .parse(await upload.json());
      const staged = await listManaged();
      if (
        metadata.id === oldId ||
        staged.managed.length !== 2 ||
        !staged.managed.some(
          (file) => file.id === oldId && file.name === oldName,
        ) ||
        !staged.managed.some(
          (file) => file.id === metadata.id && file.name === newName,
        )
      )
        throw new Error("invalid");
      const removal = await this.request({
        method: "DELETE",
        path: `${base}/${oldId}`,
      });
      if (removal.status !== 204) throw new Error("invalid");
      const after = await listManaged();
      if (
        after.managed.length !== 1 ||
        after.managed[0]?.id !== metadata.id ||
        after.managed[0]?.name !== newName
      )
        throw new Error("invalid");
      const saved = await this.readEncryptedPublisherForReconciliation({
        projectId: input.projectId,
        accountId: input.accountId,
        tokenId: input.newTokenId,
        key,
      });
      if (saved !== input.newToken) throw new Error("invalid");
    } catch {
      // A write or its response may have succeeded. Never replay blindly.
      throw new Error("gitlab_project_setup_repair_required");
    }
  }

  /** Read-only reconciliation of a previously completed project-owned publisher. */
  async assertProtectedProjectPublisher(input: {
    readonly projectId: string;
    readonly accountId: string;
    readonly tokenId: string;
    readonly token: string;
    readonly expiresAt: Date;
    readonly apiBaseUrl: string;
    readonly audience: string;
  }): Promise<void> {
    this.assertProductOAuthProject(input.projectId);
    if (
      ![input.accountId, input.tokenId].every(
        (id) =>
          /^[1-9][0-9]{0,15}$/u.test(id) && Number.isSafeInteger(Number(id)),
      ) ||
      !input.token ||
      input.token !== input.token.trim() ||
      input.token.length > 16_384 ||
      !(input.expiresAt instanceof Date) ||
      !Number.isFinite(input.expiresAt.getTime())
    )
      throw new Error("gitlab_project_setup_repair_required");
    const specs = buildGitLabReviewRouterVariables({
      target: { kind: "project", id: input.projectId },
      apiBaseUrl: input.apiBaseUrl,
      idTokenAudience: input.audience,
    });
    for (const spec of specs) {
      const response = await this.request({
        method: "GET",
        path: `/projects/${input.projectId}/variables/${spec.key}`,
      });
      if (!response.ok) throw new Error("gitlab_project_setup_repair_required");
      const value = z
        .object({
          key: z.literal(spec.key),
          value: z.string(),
          environment_scope: z.literal("*"),
          masked: z.literal(false),
          protected: z.literal(false),
          raw: z.literal(true),
          variable_type: z.literal("env_var"),
        })
        .safeParse(await response.json());
      if (!value.success || value.data.value !== spec.value)
        throw new Error("gitlab_project_setup_repair_required");
    }
    for (const key of [
      "REVIEWROUTER_GITLAB_TOKEN",
      "REVIEWROUTER_GITLAB_CREDENTIAL_KEY",
    ])
      if (await this.readPublisherSecretVariable(input.projectId, key))
        throw new Error("gitlab_project_setup_repair_required");
    const memberResponse = await this.request({
      method: "GET",
      path: `/projects/${input.projectId}/members/all/${input.accountId}`,
    });
    if (!memberResponse.ok)
      throw new Error("gitlab_project_setup_repair_required");
    const member = z
      .object({ id: z.number().int().positive(), access_level: z.literal(30) })
      .safeParse(await memberResponse.json());
    if (!member.success || String(member.data.id) !== input.accountId)
      throw new Error("gitlab_project_setup_repair_required");
    if (input.expiresAt.getTime() <= Date.now()) {
      const expiresAt = await this.readExpiredProjectPublisher({
        projectId: input.projectId,
        accountId: input.accountId,
        tokenId: input.tokenId,
        now: new Date(),
      });
      if (expiresAt.getTime() !== input.expiresAt.getTime())
        throw new Error("gitlab_project_setup_repair_required");
      return;
    }
    let response: Response;
    try {
      await this.assertCurrent?.();
      response = await this.instance.fetch(
        `${this.instance.apiUrl}/personal_access_tokens/self`,
        {
          method: "GET",
          headers: { Accept: "application/json", "PRIVATE-TOKEN": input.token },
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        },
      );
      await this.assertCurrent?.();
    } catch {
      throw new Error("gitlab_project_setup_repair_required");
    }
    if (!response.ok) throw new Error("gitlab_project_setup_repair_required");
    const token = z
      .object({
        id: z.number().int().positive(),
        user_id: z.number().int().positive(),
        active: z.literal(true),
        revoked: z.literal(false),
        scopes: z.array(z.string()),
        expires_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
      })
      .safeParse(await response.json());
    if (
      !token.success ||
      String(token.data.id) !== input.tokenId ||
      String(token.data.user_id) !== input.accountId ||
      token.data.scopes.length !== 1 ||
      token.data.scopes[0] !== "api" ||
      `${token.data.expires_at}T00:00:00.000Z` !==
        input.expiresAt.toISOString() ||
      input.expiresAt.getTime() <= Date.now()
    )
      throw new Error("gitlab_project_setup_repair_required");
  }

  /** Read-only reconciliation of a previously completed legacy publisher. */
  async assertExistingProjectPublisher(input: {
    readonly projectId: string;
    readonly accountId: string;
    readonly tokenId: string;
    readonly controlProjectPath: string;
    readonly controlProjectConfigPath?: string | undefined;
    readonly controlProjectRef?: string | undefined;
    readonly apiBaseUrl: string;
    readonly audience: string;
    readonly now: Date;
    readonly onPublisherValidated?: (value: {
      readonly expiresAt: Date;
      readonly encrypted: boolean;
    }) => void;
  }): Promise<GitLabSetupMergeRequestResult | void> {
    this.assertProductOAuthProject(input.projectId);
    if (
      ![input.accountId, input.tokenId].every(
        (id) =>
          /^[1-9][0-9]{0,15}$/u.test(id) && Number.isSafeInteger(Number(id)),
      ) ||
      !Number.isFinite(input.now.getTime())
    ) {
      throw new Error("gitlab_project_setup_repair_required");
    }
    const settings = await this.getProjectSettings({
      projectId: input.projectId,
    });
    if (
      settings.projectId !== input.projectId ||
      !settings.canEditProjectSettings
    )
      throw new Error("gitlab_project_setup_repair_required");
    const desiredPath = buildGitLabCiConfigPath({
      controlProjectPath: input.controlProjectPath,
      configPath: input.controlProjectConfigPath,
      ref: input.controlProjectRef,
    });
    const include = renderGitLabReviewRouterSetupInclude({
      controlProjectPath: input.controlProjectPath,
      configPath: input.controlProjectConfigPath,
      ref: input.controlProjectRef,
    });
    const existingPath = normalizeOptionalCiConfigPath(settings.ciConfigPath);
    let pending: GitLabSetupMergeRequestResult | undefined;
    if (existingPath === desiredPath) {
      const lint = await this.lintCiConfig({
        projectId: input.projectId,
        ref: settings.defaultBranch,
        content: include,
      });
      if (!lint.valid) throw new Error("gitlab_project_setup_repair_required");
    } else if (existingPath === null && settings.hasRootCiConfig) {
      const validation = await this.validateSetupMergeRequest({
        projectId: input.projectId,
        targetBranch: settings.defaultBranch,
        files: [{ path: ".gitlab-ci.yml", content: include }],
      });
      if (validation.status === "ready") {
        const open = await this.findOpenSetupMergeRequest({
          projectId: input.projectId,
          sourceBranch: buildGitLabSetupBranchName({
            projectId: input.projectId,
            now: input.now,
          }),
          targetBranch: settings.defaultBranch,
          title: "Install ReviewRouter",
        });
        if (
          !open ||
          !/^[1-9][0-9]*$/u.test(open.iid) ||
          open.webUrl !==
            `${this.instance.baseUrl}/${settings.fullName}/-/merge_requests/${open.iid}` ||
          !(await this.carriesActions(
            input.projectId,
            open.sourceBranch,
            validation.prepared.files.map((file) => ({
              action: file.action,
              file_path: file.path,
              content: file.content,
            })),
          ))
        ) {
          throw new Error("gitlab_project_setup_repair_required");
        }
        // An existing setup MR is still awaiting the user's merge. Validate
        // the publisher too, but do not claim the default branch is ready.
        pending = { iid: open.iid, webUrl: open.webUrl };
      } else if (validation.status !== "unchanged") {
        throw new Error("gitlab_project_setup_repair_required");
      }
    } else {
      throw new Error("gitlab_project_setup_repair_required");
    }
    const specs = buildGitLabReviewRouterVariables({
      target: { kind: "project", id: input.projectId },
      apiBaseUrl: input.apiBaseUrl,
      idTokenAudience: input.audience,
    });
    for (const spec of specs) {
      const response = await this.request({
        method: "GET",
        path: `/projects/${input.projectId}/variables/${spec.key}`,
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error("gitlab_project_setup_repair_required");
      const value: unknown = await response.json();
      const parsed = z
        .object({
          key: z.literal(spec.key),
          value: z.string().min(1).max(16_384),
          environment_scope: z.literal("*"),
          masked: z.boolean(),
          protected: z.boolean(),
          raw: z.boolean(),
          variable_type: z.literal("env_var"),
        })
        .safeParse(value);
      if (
        !parsed.success ||
        parsed.data.masked !== (spec.masked ?? false) ||
        parsed.data.protected !== (spec.protected ?? false) ||
        parsed.data.raw !== (spec.raw ?? true)
      )
        throw new Error("gitlab_project_setup_repair_required");
      if (parsed.data.value !== spec.value)
        throw new Error("gitlab_project_setup_repair_required");
    }
    const legacyToken = await this.readPublisherSecretVariable(
      input.projectId,
      "REVIEWROUTER_GITLAB_TOKEN",
    );
    const encryptionKey = await this.readPublisherSecretVariable(
      input.projectId,
      "REVIEWROUTER_GITLAB_CREDENTIAL_KEY",
    );
    if (Boolean(legacyToken) === Boolean(encryptionKey))
      throw new Error("gitlab_project_setup_repair_required");
    const publisherToken =
      legacyToken ??
      (await this.readEncryptedPublisherForReconciliation({
        projectId: input.projectId,
        accountId: input.accountId,
        tokenId: input.tokenId,
        key: encryptionKey!,
      }));
    const memberResponse = await this.request({
      method: "GET",
      path: `/projects/${input.projectId}/members/all/${input.accountId}`,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!memberResponse.ok)
      throw new Error("gitlab_project_setup_repair_required");
    const member = z
      .object({
        id: z.number().int().positive(),
        access_level: z.literal(30),
      })
      .safeParse(await memberResponse.json());
    if (!member.success || String(member.data.id) !== input.accountId)
      throw new Error("gitlab_project_setup_repair_required");
    await this.assertCurrent?.();
    let tokenResponse: Response;
    try {
      tokenResponse = await this.instance.fetch(
        `${this.instance.apiUrl}/personal_access_tokens/self`,
        {
          method: "GET",
          headers: {
            Accept: "application/json",
            "PRIVATE-TOKEN": publisherToken,
          },
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        },
      );
    } catch {
      throw new Error("gitlab_project_setup_repair_required");
    }
    await this.assertCurrent?.();
    if (
      tokenResponse.status === 401 &&
      encryptionKey &&
      input.onPublisherValidated
    ) {
      const expiresAt = await this.readExpiredProjectPublisher({
        projectId: input.projectId,
        accountId: input.accountId,
        tokenId: input.tokenId,
        now: input.now,
      });
      input.onPublisherValidated({ expiresAt, encrypted: true });
      return pending;
    }
    if (!tokenResponse.ok)
      throw new Error("gitlab_project_setup_repair_required");
    const token = z
      .object({
        id: z.number().int().positive(),
        user_id: z.number().int().positive(),
        active: z.literal(true),
        revoked: z.literal(false),
        scopes: z.array(z.string()),
        expires_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
      })
      .safeParse(await tokenResponse.json());
    if (
      !token.success ||
      String(token.data.id) !== input.tokenId ||
      String(token.data.user_id) !== input.accountId ||
      token.data.scopes.length !== 1 ||
      token.data.scopes[0] !== "api" ||
      !Number.isFinite(
        new Date(`${token.data.expires_at}T00:00:00.000Z`).getTime(),
      ) ||
      new Date(`${token.data.expires_at}T00:00:00.000Z`)
        .toISOString()
        .slice(0, 10) !== token.data.expires_at ||
      new Date(`${token.data.expires_at}T00:00:00.000Z`).getTime() <=
        input.now.getTime()
    )
      throw new Error("gitlab_project_setup_repair_required");
    input.onPublisherValidated?.({
      expiresAt: new Date(`${token.data.expires_at}T00:00:00.000Z`),
      encrypted: Boolean(encryptionKey),
    });
    return pending;
  }

  /** An expired token cannot authenticate itself; use the scoped OAuth list. */
  private async readExpiredProjectPublisher(input: {
    readonly projectId: string;
    readonly accountId: string;
    readonly tokenId: string;
    readonly now: Date;
  }): Promise<Date> {
    const response = await this.request({
      method: "GET",
      path: `/projects/${input.projectId}/service_accounts/${input.accountId}/personal_access_tokens?state=inactive&per_page=100&page=1`,
    });
    if (!response.ok || response.headers.get("x-next-page")?.trim())
      throw new Error("gitlab_project_setup_repair_required");
    const rows = z
      .array(
        z
          .object({
            id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
          })
          .passthrough(),
      )
      .max(100)
      .safeParse(await response.json());
    if (!rows.success) throw new Error("gitlab_project_setup_repair_required");
    const matching = rows.data.filter(
      (row) => String(row.id) === input.tokenId,
    );
    const parsed = z
      .object({
        user_id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        active: z.literal(false),
        revoked: z.literal(false),
        scopes: z.array(z.string()),
        expires_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
      })
      .safeParse(matching[0]);
    if (
      matching.length !== 1 ||
      !parsed.success ||
      String(parsed.data.user_id) !== input.accountId ||
      parsed.data.scopes.length !== 1 ||
      parsed.data.scopes[0] !== "api"
    )
      throw new Error("gitlab_project_setup_repair_required");
    const token = parsed.data;
    const expiresAt = new Date(`${token.expires_at}T00:00:00.000Z`);
    if (
      !Number.isFinite(expiresAt.getTime()) ||
      expiresAt.toISOString().slice(0, 10) !== token.expires_at ||
      expiresAt.getTime() > input.now.getTime()
    )
      throw new Error("gitlab_project_setup_repair_required");
    return expiresAt;
  }

  private async readPublisherSecretVariable(
    projectId: string,
    key: string,
  ): Promise<string | undefined> {
    const response = await this.request({
      method: "GET",
      path: `/projects/${projectId}/variables/${key}`,
    });
    if (response.status === 404) return undefined;
    if (!response.ok) throw new Error("gitlab_project_setup_repair_required");
    const parsed = z
      .object({
        key: z.literal(key),
        value: z.string().min(1).max(16_384),
        environment_scope: z.literal("*"),
        masked: z.literal(true),
        protected: z.literal(false),
        raw: z.literal(true),
        variable_type: z.literal("env_var"),
      })
      .safeParse(await response.json());
    if (!parsed.success)
      throw new Error("gitlab_project_setup_repair_required");
    return parsed.data.value;
  }

  private async readEncryptedPublisherForReconciliation(input: {
    readonly projectId: string;
    readonly accountId: string;
    readonly tokenId: string;
    readonly key: string;
  }): Promise<string> {
    const base = `/projects/${input.projectId}/secure_files`;
    const list = await this.request({
      method: "GET",
      path: `${base}?per_page=100&page=1`,
    });
    if (!list.ok || list.headers.get("x-next-page")?.trim())
      throw new Error("gitlab_project_setup_repair_required");
    const data: unknown = await list.json();
    const files = z
      .array(z.object({ id: z.number().int().positive(), name: z.string() }))
      .max(100)
      .safeParse(data);
    if (!files.success) throw new Error("gitlab_project_setup_repair_required");
    const prefix = `reviewrouter-publisher-${input.projectId}-${input.accountId}-`;
    const lock = `reviewrouter-publisher-lock-${input.projectId}-${input.accountId}`;
    const matching = files.data.filter((file) => file.name.startsWith(prefix));
    if (
      files.data.some((file) => file.name === lock) ||
      matching.length !== 1 ||
      matching[0]!.name !== `${prefix}${input.tokenId}.json`
    )
      throw new Error("gitlab_project_setup_repair_required");
    const response = await this.request({
      method: "GET",
      path: `${base}/${matching[0]!.id}/download`,
    });
    if (!response.ok) throw new Error("gitlab_project_setup_repair_required");
    let envelope: unknown;
    try {
      const text = await response.text();
      if (text.length > 65_536) throw new Error("invalid");
      envelope = JSON.parse(text);
    } catch {
      throw new Error("gitlab_project_setup_repair_required");
    }
    const parsed = z
      .object({
        version: z.literal(1),
        projectId: z.literal(input.projectId),
        accountId: z.literal(input.accountId),
        tokenId: z.literal(input.tokenId),
        iv: z.string(),
        ciphertext: z.string(),
      })
      .strict()
      .safeParse(envelope);
    if (!parsed.success)
      throw new Error("gitlab_project_setup_repair_required");
    try {
      return await openSealedSecret({
        key: input.key,
        sealed: parsed.data,
        associatedData: `reviewrouter.gitlab.publisher.v1\n${input.projectId}\n${input.accountId}\n${input.tokenId}`,
      });
    } catch {
      throw new Error("gitlab_project_setup_repair_required");
    }
  }

  private assertProductOAuthProject(projectId: string): void {
    if (
      this.tokenAuthMode !== "bearer" ||
      !/^[1-9][0-9]{0,15}$/u.test(projectId) ||
      !Number.isSafeInteger(Number(projectId))
    ) {
      throw new Error("gitlab_project_variable_target_invalid");
    }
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
        commit_message: "Configure ReviewRouter GitLab CI",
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
    // All product OAuth calls, including legacy shared CI helpers, keep
    // their authority on the registered instance and have a finite deadline.
    const redirect = this.tokenAuthMode === "bearer" ? "error" : input.redirect;
    const signal =
      input.signal ??
      (this.tokenAuthMode === "bearer"
        ? AbortSignal.timeout(10_000)
        : undefined);
    const init: RequestInit = {
      method: input.method,
      headers,
      ...(redirect === undefined ? {} : { redirect }),
      ...(signal === undefined ? {} : { signal }),
    };
    if (input.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(input.body);
    }
    await this.assertCurrent?.();
    const response = await this.instance.fetch(
      `${this.instance.apiUrl}${input.path}`,
      init,
    );
    await this.assertCurrent?.();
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
  if (
    variable.environmentScope !== undefined &&
    (variable.target.kind !== "project" ||
      variable.key !== "REVIEWROUTER_GITLAB_CREDENTIAL_KEY" ||
      variable.environmentScope !== gitLabProtectedReviewEnvironment ||
      variable.protected !== true ||
      variable.masked !== true ||
      variable.raw !== true ||
      (variable.variableType ?? "env_var") !== "env_var")
  )
    throw new Error("gitlab_protected_variable_invalid");
  return {
    value: variable.value,
    protected: variable.protected ?? false,
    masked: variable.masked ?? false,
    raw: variable.raw ?? true,
    variable_type: variable.variableType ?? "env_var",
    ...(variable.environmentScope !== undefined
      ? { environment_scope: variable.environmentScope }
      : {}),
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
