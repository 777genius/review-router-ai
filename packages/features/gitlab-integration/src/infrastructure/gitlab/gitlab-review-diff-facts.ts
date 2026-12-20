type GitLabRevision = {
  readonly projectId: string;
  readonly mergeRequestIid: string;
  readonly headSha: string;
  readonly targetBranch: string;
  readonly targetSha: string;
  readonly mergeBaseSha: string;
};

/** GitLab could not be asked (network, timeout or non-2xx status). The message
 * stays the generic unavailable code; `transient` marks only failures that say
 * nothing about the revision itself (throttling, GitLab-side errors, no
 * answer). A 401/403/404 is an authoritative refusal and is never transient. */
export class GitLabReviewDiffFactsTransportError extends Error {
  readonly transient: boolean;
  constructor(
    readonly kind: "network" | "timeout" | "http",
    readonly httpStatus?: number,
  ) {
    super("gitlab_diff_facts_unavailable");
    this.name = "GitLabReviewDiffFactsTransportError";
    this.transient =
      kind !== "http" ||
      httpStatus === 408 ||
      httpStatus === 429 ||
      (httpStatus !== undefined && httpStatus >= 500 && httpStatus <= 599);
  }
}

/** Read exact, complete GitLab MR diff facts for the existing review-size gate.
 * The caller owns admission, credential custody and revalidation. */
export class GitLabReviewDiffFacts {
  constructor(
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly sleep: (milliseconds: number) => Promise<void> = (
      milliseconds,
    ) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  ) {
    if (!token || token !== token.trim())
      throw new Error("gitlab_diff_facts_unavailable");
  }

  /** Revalidate a previously admitted revision without downloading its diff. */
  async verifyRevision(input: GitLabRevision): Promise<void> {
    this.validate(input);
    const before = await this.inspect(input);
    const after = await this.inspect(input);
    if (before.count !== after.count || before.versionId !== after.versionId)
      throw new Error("gitlab_diff_facts_changed");
  }

  /** Read prompt metadata only while the admitted MR revision stays stable. */
  async readReviewMetadata(input: GitLabRevision) {
    this.validate(input);
    const before = await this.inspect(input);
    const metadata = reviewMetadata(before.mr, input);
    const after = await this.inspect(input);
    if (
      before.count !== after.count ||
      before.versionId !== after.versionId ||
      JSON.stringify(metadata) !==
        JSON.stringify(reviewMetadata(after.mr, input))
    )
      throw new Error("gitlab_diff_facts_changed");
    return Object.freeze(metadata);
  }

  async resolve(
    input: GitLabRevision,
  ): Promise<{ readonly additions: number; readonly deletions: number }> {
    this.validate(input);
    const root = `/projects/${input.projectId}/merge_requests/${input.mergeRequestIid}`;
    const initial = await this.inspect(input);
    let additions = 0;
    let deletions = 0;
    let files = 0;
    const paths = new Set<string>();
    let complete = false;
    for (let page = 1; page <= 11; page++) {
      const response = await this.request(
        `${root}/diffs?per_page=100&page=${page}`,
      );
      const rows = await boundedJson(response);
      if (!Array.isArray(rows) || rows.length > 100)
        throw new Error("gitlab_diff_facts_unavailable");
      for (const value of rows) {
        const row = object(value);
        if (
          typeof row.old_path !== "string" ||
          !row.old_path ||
          typeof row.new_path !== "string" ||
          !row.new_path ||
          typeof row.diff !== "string" ||
          row.collapsed !== false ||
          row.too_large !== false
        )
          throw new Error("gitlab_diff_facts_unavailable");
        const pathKey = JSON.stringify([row.old_path, row.new_path]);
        if (paths.has(pathKey))
          throw new Error("gitlab_diff_facts_unavailable");
        paths.add(pathKey);
        const lines = countDiffLines(row.diff);
        additions += lines.additions;
        deletions += lines.deletions;
        files++;
        if (!Number.isSafeInteger(additions + deletions) || files > 1000)
          throw new Error("gitlab_diff_facts_unavailable");
      }
      const next = response.headers.get("x-next-page")?.trim() ?? "";
      if (next && next !== String(page + 1))
        throw new Error("gitlab_diff_facts_unavailable");
      if (!next && rows.length < 100) {
        complete = true;
        break;
      }
    }
    if (!complete || files !== initial.count)
      throw new Error("gitlab_diff_facts_unavailable");
    const current = await this.inspect(input);
    if (
      current.count !== initial.count ||
      current.versionId !== initial.versionId
    )
      throw new Error("gitlab_diff_facts_changed");
    return { additions, deletions };
  }

  private validate(input: GitLabRevision): void {
    if (
      ![input.projectId, input.mergeRequestIid].every(positiveId) ||
      ![input.headSha, input.targetSha, input.mergeBaseSha].every((value) =>
        /^[a-f0-9]{40}$/u.test(value),
      ) ||
      !input.targetBranch ||
      input.targetBranch.length > 255 ||
      /[\p{Cc}\u0020]/u.test(input.targetBranch)
    )
      throw new Error("gitlab_diff_facts_invalid");
  }

  private async inspect(input: GitLabRevision) {
    const root = `/projects/${input.projectId}/merge_requests/${input.mergeRequestIid}`;
    const mr = object(await this.json(root));
    const versions = await this.json(`${root}/versions?per_page=1`);
    const branch = object(
      await this.json(
        `/projects/${input.projectId}/repository/branches/${encodeURIComponent(input.targetBranch)}`,
      ),
    );
    const commit = object(branch.commit);
    if (!Array.isArray(versions) || versions.length !== 1)
      throw new Error("gitlab_diff_facts_unavailable");
    const version = object(versions[0]);
    const count =
      typeof mr.changes_count === "string" &&
      /^(0|[1-9][0-9]{0,3})$/u.test(mr.changes_count)
        ? Number(mr.changes_count)
        : NaN;
    if (
      String(mr.project_id) !== input.projectId ||
      String(mr.iid) !== input.mergeRequestIid ||
      String(mr.source_project_id) !== input.projectId ||
      String(mr.target_project_id) !== input.projectId ||
      mr.state !== "opened" ||
      mr.sha !== input.headSha ||
      mr.target_branch !== input.targetBranch ||
      branch.name !== input.targetBranch ||
      commit.id !== input.targetSha ||
      !Number.isSafeInteger(count) ||
      count > 1000 ||
      version.state !== "collected" ||
      version.head_commit_sha !== input.headSha ||
      version.base_commit_sha !== input.mergeBaseSha ||
      !positiveId(String(version.id))
    )
      throw new Error("gitlab_diff_facts_unavailable");
    return { count, versionId: String(version.id), mr };
  }

  private async request(path: string): Promise<Response> {
    for (let attempt = 0; ; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetchImpl(`https://gitlab.com/api/v4${path}`, {
          method: "GET",
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
          headers: { Accept: "application/json", "PRIVATE-TOKEN": this.token },
        });
      } catch (error) {
        throw transportFailure(error);
      }
      if (response.ok) return response;
      // GitLab.com throttles a free-plan user in short bursts (429 with
      // Retry-After); parallel lease checks hit it, so wait and retry briefly.
      if (response.status !== 429 || attempt >= rateLimitRetries) {
        await response.body?.cancel().catch(() => {});
        throw new GitLabReviewDiffFactsTransportError("http", response.status);
      }
      await this.sleep(retryAfterMilliseconds(response));
    }
  }
  private async json(path: string): Promise<unknown> {
    return boundedJson(await this.request(path));
  }
}

function reviewMetadata(mr: Record<string, unknown>, revision: GitLabRevision) {
  const author = object(mr.author);
  if (
    typeof mr.title !== "string" ||
    mr.title.length > 1000 ||
    (mr.description !== null && typeof mr.description !== "string") ||
    (typeof mr.description === "string" && mr.description.length > 1_000_000) ||
    typeof author.username !== "string" ||
    !author.username ||
    author.username.length > 255 ||
    typeof mr.draft !== "boolean" ||
    !Array.isArray(mr.labels) ||
    mr.labels.length > 256 ||
    mr.labels.some((label) => typeof label !== "string" || label.length > 255)
  )
    throw new Error("gitlab_diff_facts_unavailable");
  return {
    number: Number(revision.mergeRequestIid),
    title: mr.title,
    body: mr.description ?? "",
    author: author.username,
    draft: mr.draft,
    labels: [...mr.labels] as string[],
    baseSha: revision.targetSha,
    mergeBaseSha: revision.mergeBaseSha,
    headSha: revision.headSha,
  };
}

function positiveId(value: string): boolean {
  return (
    /^[1-9][0-9]{0,15}$/u.test(value) && Number.isSafeInteger(Number(value))
  );
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("gitlab_diff_facts_unavailable");
  return value as Record<string, unknown>;
}
function transportFailure(error: unknown) {
  return new GitLabReviewDiffFactsTransportError(
    error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError")
      ? "timeout"
      : "network",
  );
}
async function boundedJson(response: Response): Promise<unknown> {
  try {
    if (!response.body) throw new Error();
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let size = 0;
    let text = "";
    try {
      for (;;) {
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = await reader.read();
        } catch (error) {
          // The 10 s request signal also covers the body: an abort or a cut
          // connection says nothing about the revision.
          throw transportFailure(error);
        }
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > 4_000_000) throw new Error();
        text += decoder.decode(chunk.value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      await reader.cancel().catch(() => {});
    }
    if (!text) throw new Error();
    return JSON.parse(text) as unknown;
  } catch (error) {
    // Oversized, empty, non-UTF-8 or malformed bodies stay final.
    if (error instanceof GitLabReviewDiffFactsTransportError) throw error;
    throw new Error("gitlab_diff_facts_unavailable", { cause: error });
  }
}
function countDiffLines(diff: string): {
  additions: number;
  deletions: number;
} {
  let inHunk = false;
  let oldRemaining = 0;
  let newRemaining = 0;
  let additions = 0;
  let deletions = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@ ")) {
      if (oldRemaining !== 0 || newRemaining !== 0)
        throw new Error("gitlab_diff_facts_unavailable");
      const match =
        /^@@ -[0-9]+(?:,([0-9]+))? \+[0-9]+(?:,([0-9]+))? @@(?:.*)$/u.exec(
          line,
        );
      if (!match) throw new Error("gitlab_diff_facts_unavailable");
      oldRemaining = match[1] === undefined ? 1 : Number(match[1]);
      newRemaining = match[2] === undefined ? 1 : Number(match[2]);
      if (
        !Number.isSafeInteger(oldRemaining) ||
        !Number.isSafeInteger(newRemaining)
      )
        throw new Error("gitlab_diff_facts_unavailable");
      inHunk = true;
      continue;
    }
    if (!line || line.startsWith("\\ No newline at end of file")) continue;
    if (!inHunk) throw new Error("gitlab_diff_facts_unavailable");
    if (line.startsWith("+")) {
      additions++;
      newRemaining--;
    } else if (line.startsWith("-")) {
      deletions++;
      oldRemaining--;
    } else if (line.startsWith(" ")) {
      oldRemaining--;
      newRemaining--;
    } else throw new Error("gitlab_diff_facts_unavailable");
    if (oldRemaining < 0 || newRemaining < 0)
      throw new Error("gitlab_diff_facts_unavailable");
  }
  if (oldRemaining !== 0 || newRemaining !== 0)
    throw new Error("gitlab_diff_facts_unavailable");
  return { additions, deletions };
}

const rateLimitRetries = 2;
const maxRetryAfterMilliseconds = 8_000;

function retryAfterMilliseconds(response: Response): number {
  const seconds = Number(response.headers.get("retry-after"));
  const requested =
    Number.isFinite(seconds) && seconds > 0 ? seconds * 1_000 : 2_000;
  return Math.min(requested, maxRetryAfterMilliseconds);
}
