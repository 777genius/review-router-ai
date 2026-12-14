import type { GitLabProtectedReviewPipelinePort } from "../../application/ports/gitlab-protected-review-pipeline-port";
import { gitLabReviewRequestIdPattern } from "../../domain/gitlab-review-request-id";

/**
 * This adapter does not establish branch trust or authorize a review. The
 * caller must persist a single-use dispatch claim and validate the trusted
 * branch before calling it. An uncertain response must never be replayed.
 */
export class GitLabProtectedReviewPipelineGateway implements GitLabProtectedReviewPipelinePort {
  constructor(
    private readonly oauthToken: string,
    private readonly fetchImpl: typeof fetch = fetch,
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
      response = await this.fetchImpl(
        `https://gitlab.com/api/v4/projects/${input.projectId}/pipeline`,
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
    !/[\u0000-\u0020\u007f~^:?*\[\\]/u.test(value) &&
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
