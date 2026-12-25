/** Only a durably claimed, currently authorized request may invoke this port. */
export interface GitLabProtectedReviewPipelinePort {
  findReviewJob(input: {
    readonly projectId: string;
    readonly pipelineId: string;
  }): Promise<string | null>;
  start(input: {
    readonly projectId: string;
    readonly protectedBranch: string;
    readonly mergeRequestIid: string;
    readonly headSha: string;
    readonly targetBranch: string;
    readonly targetSha: string;
    readonly mergeBaseSha: string;
    readonly requestId: string;
  }): Promise<{
    readonly pipelineId: string;
    readonly projectId: string;
    readonly ref: string;
    readonly sha: string;
    readonly status: string;
  }>;
}
