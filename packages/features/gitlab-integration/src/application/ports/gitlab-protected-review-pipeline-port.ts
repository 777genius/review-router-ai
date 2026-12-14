/** Only a durably claimed, currently authorized request may invoke this port. */
export interface GitLabProtectedReviewPipelinePort {
  start(input: {
    readonly projectId: string;
    readonly protectedBranch: string;
    readonly mergeRequestIid: string;
    readonly headSha: string;
    readonly requestId: string;
  }): Promise<{
    readonly pipelineId: string;
    readonly projectId: string;
    readonly ref: string;
    readonly sha: string;
    readonly status: string;
  }>;
}
