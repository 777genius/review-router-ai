import type { GitLabProtectedReviewPipelinePort } from "../../application/ports/gitlab-protected-review-pipeline-port";
import { gitLabReviewRequestIdPattern } from "../../domain/gitlab-review-request-id";
import { gitLabProtectedReviewJobName } from "../../domain/gitlab-protected-review-config";
import { type GitLabInstance } from "@reviewrouter/shared/scm";

/**
 * This adapter does not establish branch trust or authorize a review. The
 * caller must persist a single-use dispatch claim and validate the trusted
 * branch before calling it. An uncertain response must never be replayed.
 */
export class GitLabProtectedReviewPipelineGateway implements GitLabProtectedReviewPipelinePort {
  constructor(
    private readonly oauthToken: string,
    private readonly instance: GitLabInstance,
  ) {
    if (!oauthToken || oauthToken !== oauthToken.trim())
      throw new Error("gitlab_review_pipeline_credential_invalid");
  }

  async start(
    input: Parameters<GitLabProtectedReviewPipelinePort["start"]>[0],
  ) {
    if (
      !isPositiveId(input.projectId) ||
      !isPositiveId(input.mergeRequestIid) ||
      !/^[a-f0-9]{40}$/u.test(input.headSha) ||
      !/^[a-f0-9]{40}$/u.test(input.targetSha) ||
      !/^[a-f0-9]{40}$/u.test(input.mergeBaseSha) ||
      !isSafeBranch(input.targetBranch) ||
      !gitLabReviewRequestIdPattern.test(input.requestId) ||
      !isSafeBranch(input.protectedBranch)
    )
      throw new Error("gitlab_review_pipeline_input_invalid");

    let response: Response;
    try {
      response = await this.instance.fetch(
        `${this.instance.apiUrl}/projects/${input.projectId}/pipeline`,
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
          headers: {
            Authorization: `Bearer ${this.oauthToken}`,
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            ref: input.protectedBranch,
            inputs: {
              reviewrouter_mr_iid: input.mergeRequestIid,
              reviewrouter_head_sha: input.headSha,
              reviewrouter_target_branch_b64: Buffer.from(
                input.targetBranch,
                "utf8",
              ).toString("base64url"),
              reviewrouter_target_sha: input.targetSha,
              reviewrouter_merge_base_sha: input.mergeBaseSha,
              reviewrouter_request_id: input.requestId,
            },
          }),
        },
      );
    } catch {
      throw new Error("gitlab_review_pipeline_outcome_unknown");
    }
    if (!response.ok) throw new Error("gitlab_review_pipeline_outcome_unknown");
    try {
      const raw = await response.text();
      if (!raw || raw.length > 65_536) throw new Error();
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error();
      const row = value as Record<string, unknown>;
      if (
        !Number.isSafeInteger(row.id) ||
        Number(row.id) <= 0 ||
        String(row.project_id) !== input.projectId ||
        row.ref !== input.protectedBranch ||
        typeof row.sha !== "string" ||
        !/^[a-f0-9]{40}$/u.test(row.sha) ||
        typeof row.status !== "string" ||
        !/^[a-z_]{1,32}$/u.test(row.status)
      )
        throw new Error();
      return {
        pipelineId: String(row.id),
        projectId: input.projectId,
        ref: input.protectedBranch,
        sha: row.sha,
        status: row.status,
      };
    } catch {
      throw new Error("gitlab_review_pipeline_outcome_unknown");
    }
  }

  /** Read the exact job identity for a known pipeline without creating or
   * retrying anything. A missing job may mean GitLab is still scheduling it. */
  async findReviewJob(input: {
    readonly projectId: string;
    readonly pipelineId: string;
  }): Promise<string | null> {
    if (!isPositiveId(input.projectId) || !isPositiveId(input.pipelineId))
      throw new Error("gitlab_review_pipeline_input_invalid");
    const matches: string[] = [];
    for (let page = 1; page <= 10; page += 1) {
      let response: Response;
      try {
        response = await this.instance.fetch(
          `${this.instance.apiUrl}/projects/${input.projectId}/pipelines/${input.pipelineId}/jobs?include_retried=true&per_page=100&page=${page}`,
          {
            redirect: "error",
            signal: AbortSignal.timeout(10_000),
            headers: {
              Authorization: `Bearer ${this.oauthToken}`,
              Accept: "application/json",
            },
          },
        );
        if (!response.ok) throw new Error();
        const raw = await response.text();
        if (!raw || raw.length > 2_000_000) throw new Error();
        const rows: unknown = JSON.parse(raw);
        if (!Array.isArray(rows) || rows.length > 100) throw new Error();
        for (const value of rows) {
          if (!value || typeof value !== "object" || Array.isArray(value))
            throw new Error();
          const row = value as Record<string, unknown>;
          if (row.name !== gitLabProtectedReviewJobName) continue;
          if (
            !Number.isSafeInteger(row.id) ||
            !isPositiveId(String(row.id)) ||
            !row.pipeline ||
            typeof row.pipeline !== "object" ||
            Array.isArray(row.pipeline) ||
            String((row.pipeline as Record<string, unknown>).id) !==
              input.pipelineId
          )
            throw new Error();
          matches.push(String(row.id));
        }
        const next = response.headers.get("x-next-page");
        if (next && next !== String(page + 1)) throw new Error();
        if (next === "" || (next === null && rows.length < 100)) break;
        if (page === 10) throw new Error();
      } catch {
        throw new Error("gitlab_review_pipeline_job_unavailable");
      }
    }
    if (matches.length > 1)
      throw new Error("gitlab_review_pipeline_job_ambiguous");
    return matches[0] ?? null;
  }
}

function isPositiveId(value: string): boolean {
  return (
    /^[1-9][0-9]{0,15}$/u.test(value) && Number.isSafeInteger(Number(value))
  );
}

function isSafeBranch(value: string): boolean {
  if (value.length > 255) return false;
  return (
    value.length > 0 &&
    Buffer.byteLength(value, "utf8") <= 1024 &&
    Buffer.from(value, "utf8").toString("utf8") === value &&
    value !== "HEAD" &&
    !/[\p{Cc}\u0020~^:?*[\\]/u.test(value) &&
    !value.startsWith("-") &&
    !value.startsWith("/") &&
    !value.endsWith("/") &&
    !value.endsWith(".") &&
    !value.includes("..") &&
    !value.includes("@{") &&
    !value
      .split("/")
      .some((part) => !part || part.startsWith(".") || part.endsWith(".lock"))
  );
}
