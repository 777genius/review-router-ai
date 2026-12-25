import { type GitLabInstance } from "@reviewrouter/shared/scm";
/** Read-only facts about the project's default branch, not job attestation. */
export class GitLabProtectedBranchPolicyGateway {
  constructor(
    private readonly oauthToken: string,
    private readonly instance: GitLabInstance,
  ) {
    if (!oauthToken || oauthToken !== oauthToken.trim())
      throw new Error("gitlab_protected_branch_credential_invalid");
  }

  async inspect(input: {
    readonly projectId: string;
    readonly fullName: string;
    /** A previously recorded managed branch and exact commit, never request data. */
    readonly managedBranch?:
      | Readonly<{ name: string; commitSha: string }>
      | undefined;
    /** Also require that a maintainer may push to the branch. */
    readonly requirePush?: boolean | undefined;
  }) {
    return this.inspectPolicy(input, false);
  }

  /** The base is only a source snapshot; it never authorizes a review job. */
  async inspectManagedBase(input: {
    readonly projectId: string;
    readonly fullName: string;
  }) {
    return this.inspectPolicy(input, true);
  }

  private async inspectPolicy(
    input: {
      readonly projectId: string;
      readonly fullName: string;
      readonly managedBranch?:
        | Readonly<{ name: string; commitSha: string }>
        | undefined;
      readonly requirePush?: boolean | undefined;
    },
    baseOnly: boolean,
  ) {
    if (
      !/^[1-9][0-9]{0,15}$/u.test(input.projectId) ||
      !Number.isSafeInteger(Number(input.projectId)) ||
      !input.fullName ||
      input.fullName.length > 1024 ||
      /[\p{Cc}\u0020]/u.test(input.fullName) ||
      (input.managedBranch !== undefined &&
        (!/^reviewrouter\/managed-[a-f0-9]{32}$/u.test(
          input.managedBranch.name,
        ) ||
          !/^[a-f0-9]{40}$/u.test(input.managedBranch.commitSha)))
    )
      throw new Error("gitlab_protected_branch_input_invalid");
    const prefix = `/projects/${input.projectId}`;
    const project = record(await this.json(prefix));
    if (
      String(project.id) !== input.projectId ||
      project.path_with_namespace !== input.fullName ||
      project.ci_pipeline_variables_minimum_override_role !==
        "no_one_allowed" ||
      ![null, "", ".gitlab-ci.yml"].includes(
        project.ci_config_path as string | null,
      ) ||
      typeof project.default_branch !== "string" ||
      !isSafeBranch(project.default_branch)
    )
      throw new Error("gitlab_protected_branch_policy_invalid");
    const branch = input.managedBranch?.name ?? project.default_branch;
    if (input.managedBranch && branch === project.default_branch)
      throw new Error("gitlab_protected_branch_policy_invalid");
    const branchRecord = record(
      await this.json(
        `${prefix}/repository/branches/${encodeURIComponent(branch)}`,
      ),
    );
    const commit = record(branchRecord.commit);
    if (
      branchRecord.name !== branch ||
      (!baseOnly && branchRecord.protected !== true) ||
      typeof commit.id !== "string" ||
      !/^[a-f0-9]{40}$/u.test(commit.id) ||
      (input.managedBranch !== undefined &&
        commit.id !== input.managedBranch.commitSha)
    )
      throw new Error("gitlab_protected_branch_policy_invalid");
    const protections: unknown[] = [];
    for (let page = 1; page <= 10; page += 1) {
      const response = await this.request(
        `${prefix}/protected_branches?per_page=100&page=${page}`,
      );
      const body = await boundedJson(response);
      if (!Array.isArray(body) || body.length > 100)
        throw new Error("gitlab_protected_branch_policy_invalid");
      protections.push(...body);
      const header = response.headers.get("x-next-page")?.trim() ?? "";
      if (header && header !== String(page + 1))
        throw new Error("gitlab_protected_branch_policy_invalid");
      if (!header && body.length < 100) break;
      if (page === 10)
        throw new Error("gitlab_protected_branch_policy_invalid");
    }
    const rows = protections.map(record);
    // Wildcard rules can overlap exact rules and grant the most permissive
    // access. Do not assume an incomplete pattern evaluation is safe.
    if (
      rows.some(
        (row) => typeof row.name !== "string" || /[*?[\]]/u.test(row.name),
      )
    )
      throw new Error("gitlab_protected_branch_policy_invalid");
    const exact = rows.filter((row) => row.name === branch);
    if (
      !baseOnly &&
      (exact.length !== 1 ||
        exact[0]!.allow_force_push !== false ||
        !trustedLevels(exact[0]!.push_access_levels) ||
        !trustedLevels(exact[0]!.merge_access_levels))
    )
      throw new Error("gitlab_protected_branch_policy_invalid");
    if (
      input.requirePush &&
      !(exact[0]!.push_access_levels as { access_level: number }[]).some(
        (row) => row.access_level === 40,
      )
    )
      throw new Error("gitlab_protected_branch_push_denied");
    return {
      projectId: input.projectId,
      fullName: input.fullName,
      protectedBranch: branch,
      configSha: commit.id,
      configRefUri: `${this.instance.ciHost}/${input.fullName}//.gitlab-ci.yml@refs/heads/${branch}`,
    };
  }

  private async json(path: string): Promise<unknown> {
    return boundedJson(await this.request(path));
  }
  private async request(path: string): Promise<Response> {
    let response: Response;
    try {
      response = await this.instance.fetch(`${this.instance.apiUrl}${path}`, {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
        headers: {
          Authorization: `Bearer ${this.oauthToken}`,
          Accept: "application/json",
        },
      });
    } catch {
      throw new Error("gitlab_protected_branch_unavailable");
    }
    if (!response.ok) throw new Error("gitlab_protected_branch_unavailable");
    return response;
  }
}

async function boundedJson(response: Response): Promise<unknown> {
  try {
    const raw = await response.text();
    if (!raw || raw.length > 1_000_000) throw new Error();
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Error("gitlab_protected_branch_policy_invalid");
  }
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("gitlab_protected_branch_policy_invalid");
  return value as Record<string, unknown>;
}
function trustedLevels(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((entry: unknown) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry))
        return false;
      const row = entry as Record<string, unknown>;
      return (
        [0, 40, 60].includes(Number(row.access_level)) &&
        typeof row.access_level === "number" &&
        ["user_id", "group_id", "deploy_key_id", "member_role_id"].every(
          (key) => row[key] == null,
        )
      );
    })
  );
}
function isSafeBranch(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 255 &&
    !value.startsWith("-") &&
    !/[\p{Cc}\u0020~^:?*[\\]/u.test(value) &&
    !value.endsWith(".") &&
    !value.includes("..") &&
    !value.includes("@{") &&
    !value
      .split("/")
      .some((part) => !part || part.startsWith(".") || part.endsWith(".lock"))
  );
}
