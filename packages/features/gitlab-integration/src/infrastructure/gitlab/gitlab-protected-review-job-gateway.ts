import { gitLabProtectedReviewJobName } from "../../domain/gitlab-protected-review-config";
import { type GitLabInstance } from "@reviewrouter/shared/scm";

const knownStatuses = new Set([
  "created",
  "pending",
  "preparing",
  "running",
  "waiting_for_resource",
  "canceling",
  "success",
  "failed",
  "canceled",
  "skipped",
  "manual",
  "scheduled",
]);
const terminalStatuses = new Set([
  "success",
  "failed",
  "canceled",
  "skipped",
  "manual",
]);

/** Inspect and cancel only the exact project job bound to a dispatch. */
export class GitLabProtectedReviewJobGateway {
  constructor(
    private readonly oauthToken: string,
    private readonly instance: GitLabInstance,
  ) {
    if (!oauthToken || oauthToken !== oauthToken.trim())
      throw new Error("gitlab_review_job_credential_invalid");
  }

  async inspect(input: {
    readonly projectId: string;
    readonly pipelineId: string;
    readonly jobId: string;
    readonly signal?: AbortSignal | undefined;
  }) {
    validate(input);
    const job = await this.request(input, "GET");
    if (
      String(job.id) !== input.jobId ||
      job.name !== gitLabProtectedReviewJobName ||
      !job.pipeline ||
      typeof job.pipeline !== "object" ||
      Array.isArray(job.pipeline) ||
      String((job.pipeline as Record<string, unknown>).id) !==
        input.pipelineId ||
      String((job.pipeline as Record<string, unknown>).project_id) !==
        input.projectId ||
      typeof job.status !== "string" ||
      !knownStatuses.has(job.status) ||
      !(job.started_at === null || typeof job.started_at === "string") ||
      !(
        job.runner === null ||
        (typeof job.runner === "object" && !Array.isArray(job.runner))
      )
    )
      throw new Error("gitlab_review_job_identity_invalid");
    return {
      status: job.status,
      terminal: terminalStatuses.has(job.status),
      // GitLab may assign a runner before starting a job. Ambiguous evidence
      // never extends the runner-wait deadline.
      neverStarted: job.started_at === null && job.runner === null,
    };
  }

  async cancel(input: {
    readonly projectId: string;
    readonly pipelineId: string;
    readonly jobId: string;
    readonly signal?: AbortSignal | undefined;
    readonly assertCurrent?: (() => Promise<void>) | undefined;
  }) {
    const current = await this.inspect(input);
    if (current.terminal) return;
    await input.assertCurrent?.();
    input.signal?.throwIfAborted();
    // The identity was validated before the only external mutation. The
    // endpoint addresses the job itself, not other jobs in its pipeline.
    await this.request(input, "POST");
  }

  private async request(
    input: {
      projectId: string;
      jobId: string;
      signal?: AbortSignal | undefined;
    },
    method: "GET" | "POST",
  ) {
    input.signal?.throwIfAborted();
    let response: Response;
    try {
      response = await this.instance.fetch(
        `${this.instance.apiUrl}/projects/${input.projectId}/jobs/${input.jobId}${method === "POST" ? "/cancel" : ""}`,
        {
          method,
          redirect: "error",
          signal: input.signal
            ? AbortSignal.any([input.signal, AbortSignal.timeout(10_000)])
            : AbortSignal.timeout(10_000),
          headers: {
            Authorization: `Bearer ${this.oauthToken}`,
            Accept: "application/json",
          },
        },
      );
      if (!response.ok) throw new Error();
      const text = await response.text();
      if (!text || text.length > 1_000_000) throw new Error();
      const value: unknown = JSON.parse(text);
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error();
      return value as Record<string, unknown>;
    } catch {
      input.signal?.throwIfAborted();
      throw new Error(
        method === "POST"
          ? "gitlab_review_job_cancel_outcome_unknown"
          : "gitlab_review_job_unavailable",
      );
    }
  }
}

function validate(input: {
  projectId: string;
  pipelineId: string;
  jobId: string;
}): void {
  if (
    ![input.projectId, input.pipelineId, input.jobId].every(
      (id) =>
        /^[1-9][0-9]{0,15}$/u.test(id) && Number.isSafeInteger(Number(id)),
    )
  )
    throw new Error("gitlab_review_job_input_invalid");
}
