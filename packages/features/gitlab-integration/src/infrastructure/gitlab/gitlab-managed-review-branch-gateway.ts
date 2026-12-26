import { renderGitLabProtectedReviewCiConfig } from "../../domain/gitlab-protected-review-config";
import { type GitLabInstance } from "@reviewrouter/shared/scm";
import { readGitLabRunnerTag } from "./gitlab-protected-ci-merge";

/** Single external effects only. The caller must persist a unique branch claim
 * before creation and each returned receipt before starting the next effect.
 * An uncertain outcome must be reconciled, never replayed blindly. */
export class GitLabManagedReviewBranchGateway {
  /** The provider refused the commit and the branch is still unchanged. */
  static readonly rejected = "gitlab_managed_branch_rejected";

  constructor(
    private readonly oauthToken: string,
    private readonly assertCurrent: () => Promise<void>,
    private readonly instance: GitLabInstance,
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
    readonly runnerTag?: string | undefined;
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
      runnerTag: input.runnerTag,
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
    return { commitSha: createdCommit(value, input.baseSha) };
  }

  /** Move an existing managed branch to another image. The branch head decides
   * whether an earlier attempt landed. Every attempt names the last commit of
   * the file, so GitLab rejects a late or repeated one after the first lands. */
  async updateRuntimeImage(input: {
    readonly projectId: string;
    readonly branch: string;
    readonly commitSha: string;
    readonly runtimeImage: string;
  }): Promise<{ readonly commitSha: string }> {
    const { projectId, branch, commitSha, runtimeImage } = input;
    validate({ projectId, branch, baseSha: commitSha });
    const root = `/projects/${projectId}/repository`;
    const readHead = async () => {
      const current = await this.readJson(
        `${root}/branches/${encodeURIComponent(branch)}`,
      );
      return isRecord(current) && isRecord(current.commit)
        ? current.commit.id
        : null;
    };
    let lastCommitId: unknown;
    let runnerTag: string | undefined;
    try {
      const head = await readHead();
      // The recorded commit is ours: its runner tag survives the update.
      const file = await this.readJson(
        `${root}/files/${encodeURIComponent(".gitlab-ci.yml")}?ref=${commitSha}`,
      );
      if (!isRecord(file) || typeof file.content !== "string")
        throw new Error();
      runnerTag = readGitLabRunnerTag(
        Buffer.from(file.content, "base64").toString("utf8"),
      );
      if (head === commitSha) {
        lastCommitId = file.last_commit_id;
        if (
          typeof lastCommitId !== "string" ||
          !/^[a-f0-9]{40}$/u.test(lastCommitId)
        )
          throw new Error();
      }
    } catch {
      throw new Error("gitlab_managed_branch_outcome_unknown");
    }
    if (lastCommitId === undefined)
      return this.reconcileCreate({
        projectId,
        branch,
        baseSha: commitSha,
        baseHasRootCi: true,
        runtimeImage,
        runnerTag: runnerTag ?? null,
      });
    const content = renderGitLabProtectedReviewCiConfig({
      runtimeImage,
      runnerTag,
    });
    let refused = false;
    const value = await this.mutate(
      `${root}/commits`,
      {
        branch,
        commit_message: "Update ReviewRouter managed review runtime",
        actions: [
          {
            action: "update",
            file_path: ".gitlab-ci.yml",
            content,
            last_commit_id: lastCommitId,
          },
        ],
      },
      () => {
        refused = true;
      },
    ).catch(async (error: unknown) => {
      // A refusal may also mean that an earlier attempt already landed.
      if (refused && (await readHead().catch(() => null)) === commitSha)
        throw new Error(GitLabManagedReviewBranchGateway.rejected);
      throw error;
    });
    return { commitSha: createdCommit(value, commitSha) };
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

  /** Reconcile an uncertain create without replaying it. The root Git trees
   * prove no tracked content other than the generated CI file changed. */
  async reconcileCreate(input: {
    readonly projectId: string;
    readonly branch: string;
    readonly baseSha: string;
    readonly baseHasRootCi: boolean;
    readonly runtimeImage: string;
    /** Absent: take it from the commit being reconciled. Null: no tag. */
    readonly runnerTag?: string | null | undefined;
  }): Promise<{ readonly commitSha: string }> {
    validate(input);
    if (
      typeof input.baseSha !== "string" ||
      !/^[a-f0-9]{40}$/u.test(input.baseSha) ||
      typeof input.baseHasRootCi !== "boolean"
    )
      throw new Error("gitlab_managed_branch_input_invalid");
    try {
      const root = `/projects/${input.projectId}/repository`;
      const branch = await this.readJson(
        `${root}/branches/${encodeURIComponent(input.branch)}`,
      );
      const commit =
        isRecord(branch) && isRecord(branch.commit) ? branch.commit : null;
      const sha = commit?.id;
      if (typeof sha !== "string" || !/^[a-f0-9]{40}$/u.test(sha))
        throw new Error();
      const details = await this.readJson(`${root}/commits/${sha}`);
      if (
        !isRecord(details) ||
        details.id !== sha ||
        !Array.isArray(details.parent_ids) ||
        details.parent_ids.length !== 1 ||
        details.parent_ids[0] !== input.baseSha
      )
        throw new Error();
      const [before, after, content] = await Promise.all([
        this.readRootTree(root, input.baseSha),
        this.readRootTree(root, sha),
        this.read(
          `${root}/files/${encodeURIComponent(".gitlab-ci.yml")}/raw?ref=${sha}`,
        ),
      ]);
      const expected = renderGitLabProtectedReviewCiConfig({
        runtimeImage: input.runtimeImage,
        runnerTag:
          input.runnerTag === undefined
            ? readGitLabRunnerTag(content)
            : (input.runnerTag ?? undefined),
      });
      if (content !== expected) throw new Error();
      const ciBefore = before.get(".gitlab-ci.yml");
      const ciAfter = after.get(".gitlab-ci.yml");
      if (
        Boolean(ciBefore) !== input.baseHasRootCi ||
        !ciAfter ||
        ciAfter.type !== "blob" ||
        (ciAfter.mode !== "100644" && ciAfter.mode !== "100755") ||
        (ciBefore &&
          (ciBefore.type !== "blob" || ciBefore.mode !== ciAfter.mode))
      )
        throw new Error();
      before.delete(".gitlab-ci.yml");
      after.delete(".gitlab-ci.yml");
      if (before.size !== after.size) throw new Error();
      for (const [name, item] of before) {
        const other = after.get(name);
        if (
          !other ||
          item.id !== other.id ||
          item.type !== other.type ||
          item.mode !== other.mode
        )
          throw new Error();
      }
      await this.assertCurrent();
      return { commitSha: sha };
    } catch {
      throw new Error("gitlab_managed_branch_outcome_unknown");
    }
  }

  private async readRootTree(
    root: string,
    ref: string,
  ): Promise<Map<string, TreeEntry>> {
    const result = new Map<string, TreeEntry>();
    for (let page = 1; page <= 11; page++) {
      const value = await this.readJson(
        `${root}/tree?ref=${ref}&per_page=100&page=${page}`,
      );
      if (
        !Array.isArray(value) ||
        value.length > 100 ||
        (page === 11 && value.length > 0)
      )
        throw new Error();
      for (const item of value) {
        if (
          !isRecord(item) ||
          typeof item.name !== "string" ||
          !item.name ||
          item.name.includes("/") ||
          item.path !== item.name ||
          typeof item.id !== "string" ||
          !/^[a-f0-9]{40}$/u.test(item.id) ||
          typeof item.type !== "string" ||
          typeof item.mode !== "string" ||
          result.has(item.name)
        )
          throw new Error();
        result.set(item.name, {
          id: item.id,
          type: item.type,
          mode: item.mode,
        });
      }
      // Do not infer completion from a short page: the provider may apply a
      // smaller page size than requested. Require an explicit empty page.
      if (value.length === 0) return result;
    }
    throw new Error();
  }

  private async readJson(path: string): Promise<unknown> {
    return JSON.parse(await this.read(path));
  }

  private async read(path: string): Promise<string> {
    await this.assertCurrent();
    const response = await this.instance.fetch(
      `${this.instance.apiUrl}${path}`,
      {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
        headers: {
          Authorization: `Bearer ${this.oauthToken}`,
          Accept: "application/json",
        },
      },
    );
    if (!response.ok) throw new Error();
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > 1_048_576) throw new Error();
    await this.assertCurrent();
    return text;
  }

  private async mutate(
    path: string,
    body: unknown,
    onRefused?: () => void,
  ): Promise<Record<string, unknown>> {
    await this.assertCurrent();
    try {
      const response = await this.instance.fetch(
        `${this.instance.apiUrl}${path}`,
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
      // A timeout status does not prove that the request had no effect.
      if (
        response.status >= 400 &&
        response.status < 500 &&
        response.status !== 408
      )
        onRefused?.();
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

function createdCommit(
  value: Record<string, unknown>,
  parentSha: string,
): string {
  if (
    typeof value.id !== "string" ||
    !/^[a-f0-9]{40}$/u.test(value.id) ||
    !Array.isArray(value.parent_ids) ||
    value.parent_ids.length !== 1 ||
    value.parent_ids[0] !== parentSha
  )
    throw new Error("gitlab_managed_branch_outcome_unknown");
  return value.id;
}

type TreeEntry = Readonly<{ id: string; type: string; mode: string }>;
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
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
