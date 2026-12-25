import type { GitLabMergeRequestPort } from "../../application/ports/gitlab-repository-port";
import type { GitLabMergeRequestIdentity } from "../../domain/gitlab-ci-identity";

const defaultGitLabApiBaseUrl = "https://gitlab.com/api/v4";
type GitLabTokenAuthMode = "private-token" | "bearer";

type GitLabMergeRequestApiResponse = {
  readonly project_id: number;
  readonly iid: number;
  readonly sha: string;
  readonly source_project_id: number;
  readonly target_project_id: number;
  readonly source_branch?: string | undefined;
  readonly target_branch?: string | undefined;
  readonly head_pipeline?:
    | { readonly id?: number | undefined }
    | null
    | undefined;
  readonly state: string;
};

export type GitLabMergeRequestGatewayOptions = {
  readonly token?: string | undefined;
  readonly tokenAuthMode?: GitLabTokenAuthMode | undefined;
  readonly apiBaseUrl?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
};

export class GitLabMergeRequestGateway implements GitLabMergeRequestPort {
  private readonly token: string | undefined;
  private readonly tokenAuthMode: GitLabTokenAuthMode;
  private readonly apiBaseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GitLabMergeRequestGatewayOptions) {
    this.token = options.token;
    this.tokenAuthMode = options.tokenAuthMode ?? "private-token";
    this.apiBaseUrl = (options.apiBaseUrl ?? defaultGitLabApiBaseUrl).replace(
      /\/+$/,
      "",
    );
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async getMergeRequest(input: {
    readonly projectId: string;
    readonly mergeRequestIid: string;
    readonly jobToken?: string | undefined;
    readonly jobId?: string | undefined;
    readonly expectedJob?:
      | { readonly name: string; readonly pipelineId: string }
      | undefined;
  }): Promise<GitLabMergeRequestIdentity> {
    let headers: Record<string, string>;
    if (input.expectedJob && !input.jobToken)
      throw new Error("gitlab_job_token_required");
    if (input.jobToken) {
      if (!input.jobId || !/^[1-9][0-9]*$/.test(input.jobId))
        throw new Error("gitlab_job_identity_invalid");
      headers = { "JOB-TOKEN": input.jobToken };
      const job = await this.requestJson<{
        readonly id?: unknown;
        readonly name?: unknown;
        readonly status?: unknown;
        readonly pipeline?: { readonly id?: unknown } | null;
      }>("/job", headers);
      if (
        !job ||
        String(job.id) !== input.jobId ||
        (input.expectedJob &&
          (!/^[1-9][0-9]*$/u.test(input.expectedJob.pipelineId) ||
            job.name !== input.expectedJob.name ||
            job.status !== "running" ||
            String(job.pipeline?.id) !== input.expectedJob.pipelineId))
      )
        throw new Error("gitlab_job_identity_invalid");
    } else {
      if (!this.token) throw new Error("gitlab_job_token_required");
      headers = this.authHeaders();
    }
    const mergeRequest = await this.requestJson<GitLabMergeRequestApiResponse>(
      `/projects/${encodeURIComponent(input.projectId)}/merge_requests/${encodeURIComponent(input.mergeRequestIid)}`,
      headers,
    );

    return {
      projectId: String(mergeRequest.project_id),
      mergeRequestIid: String(mergeRequest.iid),
      headSha: mergeRequest.sha,
      sourceProjectId: String(mergeRequest.source_project_id),
      targetProjectId: String(mergeRequest.target_project_id),
      ...(typeof mergeRequest.source_branch === "string"
        ? { sourceBranch: mergeRequest.source_branch }
        : {}),
      ...(typeof mergeRequest.target_branch === "string"
        ? { targetBranch: mergeRequest.target_branch }
        : {}),
      ...(Number.isSafeInteger(mergeRequest.head_pipeline?.id) &&
      (mergeRequest.head_pipeline?.id ?? 0) > 0
        ? { headPipelineId: String(mergeRequest.head_pipeline?.id) }
        : {}),
      state: mergeRequest.state,
    };
  }

  private async requestJson<T>(
    path: string,
    headers: Record<string, string>,
  ): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.apiBaseUrl}${path}`, {
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
        headers: {
          Accept: "application/json",
          ...headers,
        },
      });
    } catch (error) {
      throw new Error("gitlab_api_unavailable", { cause: error });
    }
    if (!response.ok) {
      throw new Error(`gitlab_api_error_${response.status}`);
    }
    try {
      return (await response.json()) as T;
    } catch (error) {
      throw new Error("gitlab_api_unavailable", { cause: error });
    }
  }

  private authHeaders(): Record<string, string> {
    if (!this.token) throw new Error("gitlab_job_token_required");
    if (this.tokenAuthMode === "bearer") {
      return { Authorization: `Bearer ${this.token}` };
    }
    return { "PRIVATE-TOKEN": this.token };
  }
}
