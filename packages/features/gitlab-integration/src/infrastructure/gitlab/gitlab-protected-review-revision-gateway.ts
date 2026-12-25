import {
  fetchGitLabReadThroughThrottle,
  type GitLabThrottleSleep,
} from "@reviewrouter/shared/scm";
import { type GitLabInstance } from "@reviewrouter/shared/scm";

/** Resolve the provider facts needed to bind a protected review dispatch. */
export class GitLabProtectedReviewRevisionGateway {
  constructor(
    private readonly oauthToken: string,
    private readonly instance: GitLabInstance,
    private readonly sleep?: GitLabThrottleSleep,
  ) {
    if (!oauthToken || oauthToken !== oauthToken.trim())
      throw new Error("gitlab_review_revision_credential_invalid");
  }

  async read(input: {
    readonly projectId: string;
    readonly mergeRequestIid: string;
  }) {
    if (!positiveId(input.projectId) || !positiveId(input.mergeRequestIid))
      throw new Error("gitlab_review_revision_input_invalid");
    const path = `/projects/${input.projectId}/merge_requests/${input.mergeRequestIid}`;
    const first = mergeRequest(await this.json(path), input);
    const versions = await this.json(`${path}/versions?per_page=1`);
    if (!Array.isArray(versions) || versions.length !== 1)
      throw new Error("gitlab_review_revision_unavailable");
    const version = object(versions[0]);
    if (
      version.state !== "collected" ||
      !sha(version.head_commit_sha) ||
      !sha(version.start_commit_sha) ||
      !sha(version.base_commit_sha) ||
      version.head_commit_sha !== first.headSha
    )
      throw new Error("gitlab_review_revision_unavailable");
    const branch = object(
      await this.json(
        `/projects/${input.projectId}/repository/branches/${encodeURIComponent(first.targetBranch)}`,
      ),
    );
    const commit = object(branch.commit);
    if (branch.name !== first.targetBranch || !sha(commit.id))
      throw new Error("gitlab_review_revision_unavailable");
    const last = mergeRequest(await this.json(path), input);
    if (
      last.headSha !== first.headSha ||
      last.targetBranch !== first.targetBranch
    )
      throw new Error("gitlab_review_revision_stale");
    return {
      targetBranch: first.targetBranch,
      headSha: version.head_commit_sha,
      // GitLab keeps the diff version's start SHA from when it was created;
      // the actual target may have advanced since then. The protected fetch
      // checks this current head and verifies the version's merge base.
      targetSha: commit.id,
      mergeBaseSha: version.base_commit_sha,
    };
  }

  /** Head of the open merge request, in one request. */
  async readHead(input: {
    readonly projectId: string;
    readonly mergeRequestIid: string;
  }): Promise<string> {
    if (!positiveId(input.projectId) || !positiveId(input.mergeRequestIid))
      throw new Error("gitlab_review_revision_input_invalid");
    const path = `/projects/${input.projectId}/merge_requests/${input.mergeRequestIid}`;
    return mergeRequest(await this.json(path), input).headSha;
  }

  /** Check draft state against the same project and head used by the intent. */
  async readDraft(input: {
    readonly projectId: string;
    readonly mergeRequestIid: string;
  }) {
    if (!positiveId(input.projectId) || !positiveId(input.mergeRequestIid))
      throw new Error("gitlab_review_revision_input_invalid");
    const path = `/projects/${input.projectId}/merge_requests/${input.mergeRequestIid}`;
    const firstRaw = await this.json(path);
    const first = mergeRequest(firstRaw, input);
    const firstDraft = object(firstRaw).draft;
    if (typeof firstDraft !== "boolean")
      throw new Error("gitlab_review_revision_unavailable");
    const lastRaw = await this.json(path);
    const last = mergeRequest(lastRaw, input);
    const lastDraft = object(lastRaw).draft;
    if (typeof lastDraft !== "boolean")
      throw new Error("gitlab_review_revision_unavailable");
    if (
      first.headSha !== last.headSha ||
      first.targetBranch !== last.targetBranch ||
      firstDraft !== lastDraft
    )
      throw new Error("gitlab_review_revision_stale");
    return { ...last, draft: lastDraft };
  }

  /** Resolve current lifecycle and author type before applying a webhook hint. */
  async readForIngress(input: {
    readonly projectId: string;
    readonly mergeRequestIid: string;
  }) {
    if (!positiveId(input.projectId) || !positiveId(input.mergeRequestIid))
      throw new Error("gitlab_review_revision_input_invalid");
    const path = `/projects/${input.projectId}/merge_requests/${input.mergeRequestIid}`;
    const first = ingressMergeRequest(await this.json(path), input);
    const author = object(await this.json(`/users/${first.authorId}`));
    if (String(author.id) !== first.authorId || typeof author.bot !== "boolean")
      throw new Error("gitlab_review_revision_unavailable");
    const last = ingressMergeRequest(await this.json(path), input);
    if (
      first.authorId !== last.authorId ||
      first.state !== last.state ||
      first.draft !== last.draft ||
      first.headSha !== last.headSha ||
      first.targetBranch !== last.targetBranch
    )
      throw new Error("gitlab_review_revision_stale");
    return {
      state: last.state,
      draft: last.draft,
      authorIsBot: author.bot,
      headSha: last.headSha,
      targetBranch: last.targetBranch,
      title: last.title,
    };
  }

  private async json(path: string): Promise<unknown> {
    let response: Response;
    try {
      response = await fetchGitLabReadThroughThrottle(
        () =>
          this.instance.fetch(`${this.instance.apiUrl}${path}`, {
            redirect: "error",
            signal: AbortSignal.timeout(10_000),
            headers: {
              Authorization: `Bearer ${this.oauthToken}`,
              Accept: "application/json",
            },
          }),
        this.sleep,
      );
    } catch {
      throw new Error("gitlab_review_revision_unavailable");
    }
    if (!response.ok) throw new Error("gitlab_review_revision_unavailable");
    try {
      const text = await response.text();
      if (!text || text.length > 1_000_000) throw new Error();
      return JSON.parse(text) as unknown;
    } catch {
      throw new Error("gitlab_review_revision_unavailable");
    }
  }
}

function ingressMergeRequest(
  value: unknown,
  input: { projectId: string; mergeRequestIid: string },
) {
  const row = object(value);
  const author = object(row.author);
  const authorId = String(author.id);
  if (
    String(row.project_id) !== input.projectId ||
    String(row.iid) !== input.mergeRequestIid ||
    String(row.source_project_id) !== input.projectId ||
    String(row.target_project_id) !== input.projectId ||
    !positiveId(authorId) ||
    !["opened", "closed", "merged"].includes(String(row.state)) ||
    typeof row.draft !== "boolean" ||
    !sha(row.sha) ||
    typeof row.target_branch !== "string" ||
    !row.target_branch ||
    row.target_branch.length > 255 ||
    /[\p{Cc}\u0020]/u.test(row.target_branch) ||
    typeof row.title !== "string" ||
    row.title.length > 2048
  )
    throw new Error("gitlab_review_revision_unavailable");
  return {
    authorId,
    state: row.state === "opened" ? ("opened" as const) : ("closed" as const),
    draft: row.draft,
    headSha: row.sha,
    targetBranch: row.target_branch,
    title: row.title,
  };
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("gitlab_review_revision_unavailable");
  return value as Record<string, unknown>;
}

function positiveId(value: string): boolean {
  return (
    /^[1-9][0-9]{0,15}$/u.test(value) && Number.isSafeInteger(Number(value))
  );
}

function sha(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{40}$/u.test(value);
}

function mergeRequest(
  value: unknown,
  input: { projectId: string; mergeRequestIid: string },
) {
  const row = object(value);
  if (
    String(row.project_id) === input.projectId &&
    String(row.iid) === input.mergeRequestIid &&
    (row.state === "closed" || row.state === "merged")
  )
    throw new Error("gitlab_review_revision_stale");
  if (
    String(row.project_id) !== input.projectId ||
    String(row.iid) !== input.mergeRequestIid ||
    String(row.source_project_id) !== input.projectId ||
    String(row.target_project_id) !== input.projectId ||
    row.state !== "opened" ||
    !sha(row.sha) ||
    typeof row.target_branch !== "string" ||
    !row.target_branch ||
    row.target_branch.length > 255 ||
    /[\p{Cc}\u0020]/u.test(row.target_branch)
  )
    throw new Error("gitlab_review_revision_unavailable");
  return { headSha: row.sha, targetBranch: row.target_branch };
}
