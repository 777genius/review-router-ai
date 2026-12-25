/**
 * A durable, admitted dispatch bound to the pipeline returned by GitLab.
 * Implementations must return null for revoked, superseded or uncertain
 * dispatches; a request ID supplied by CI is never authority by itself.
 */
export interface GitLabProtectedReviewDispatchPort {
  findActive(input: {
    readonly requestId: string;
    readonly sourceBaseUrl: string;
  }): Promise<{
    readonly requestId: string;
    readonly workspaceId: string;
    readonly repositoryId: string;
    readonly projectId: string;
    readonly pipelineId: string;
    readonly jobId: string;
    readonly mergeRequestIid: string;
    readonly headSha: string;
    readonly targetBranch: string;
    readonly targetSha: string;
    readonly mergeBaseSha: string;
    readonly protectedBranch: string;
    readonly configSha: string;
    readonly configRefUri: string;
    readonly runtimeImage: string;
    readonly expiresAt: Date;
  } | null>;
}
