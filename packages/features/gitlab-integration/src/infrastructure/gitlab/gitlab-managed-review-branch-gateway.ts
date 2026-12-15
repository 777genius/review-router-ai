import { renderGitLabProtectedReviewCiConfig } from "../../domain/gitlab-protected-review-config";

/** Single external effects only. The caller must persist a unique branch claim
 * before creation and each returned receipt before starting the next effect.
 * An uncertain outcome must be reconciled, never replayed blindly. */
export class GitLabManagedReviewBranchGateway {
  constructor(
    private readonly oauthToken: string,
    private readonly assertCurrent: () => Promise<void>,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    if (!oauthToken || oauthToken !== oauthToken.trim())
      throw new Error("gitlab_managed_branch_credential_invalid");
  }

  async create(input: {
    readonly projectId: string;
    readonly branch: string;
    readonly baseSha: string;
    readonly baseHasRootCi: boolean;
    readonly runtimeImage: string;
  }): Promise<{ readonly commitSha: string }> {
    validate(input);
    if (
      typeof input.baseSha !== "string" ||
      !/^[a-f0-9]{40}$/u.test(input.baseSha) ||
      typeof input.baseHasRootCi !== "boolean"
    )
      throw new Error("gitlab_managed_branch_input_invalid");
    const content = renderGitLabProtectedReviewCiConfig({
      runtimeImage: input.runtimeImage,
    });
    const value = await this.mutate(
      `/projects/${input.projectId}/repository/commits`,
      {
        branch: input.branch,
        start_sha: input.baseSha,
        commit_message: "Configure ReviewRouter managed review branch",
        actions: [
          {
            action: input.baseHasRootCi ? "update" : "create",
            file_path: ".gitlab-ci.yml",
            content,
          },
        ],
      },
    );
    if (
      typeof value.id !== "string" ||
      !/^[a-f0-9]{40}$/u.test(value.id) ||
      !Array.isArray(value.parent_ids) ||
      value.parent_ids.length !== 1 ||
      value.parent_ids[0] !== input.baseSha
    )
      throw new Error("gitlab_managed_branch_outcome_unknown");
    return { commitSha: value.id };
  }

  async protect(input: {
    readonly projectId: string;
    readonly branch: string;
  }) {
    validate(input);
    const value = await this.mutate(
      `/projects/${input.projectId}/protected_branches`,
      {
        name: input.branch,
        push_access_level: 40,
        merge_access_level: 40,
        allow_force_push: false,
      },
    );
    if (value.name !== input.branch)
      throw new Error("gitlab_managed_branch_outcome_unknown");
    // The caller must still inspect the exact protected branch and commit via
    // GitLabProtectedBranchPolicyGateway before marking its receipt ready.
  }

  private async mutate(
    path: string,
    body: unknown,
  ): Promise<Record<string, unknown>> {
    await this.assertCurrent();
    try {
      const response = await this.fetchImpl(
        `https://gitlab.com/api/v4${path}`,
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
          headers: {
            Authorization: `Bearer ${this.oauthToken}`,
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) throw new Error();
      const text = await response.text();
      if (!text || Buffer.byteLength(text, "utf8") > 65_536) throw new Error();
      const value: unknown = JSON.parse(text);
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error();
      await this.assertCurrent();
      return value as Record<string, unknown>;
    } catch {
      throw new Error("gitlab_managed_branch_outcome_unknown");
    }
  }
}

function validate(input: {
  readonly projectId: string;
  readonly branch: string;
  readonly baseSha?: string;
}): void {
  if (
    !/^[1-9][0-9]{0,15}$/u.test(input.projectId) ||
    !Number.isSafeInteger(Number(input.projectId)) ||
    !/^reviewrouter\/managed-[a-f0-9]{32}$/u.test(input.branch) ||
    (input.baseSha !== undefined && !/^[a-f0-9]{40}$/u.test(input.baseSha))
  )
    throw new Error("gitlab_managed_branch_input_invalid");
}
