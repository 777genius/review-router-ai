import { buildGitLabSetupBranchName } from "../../domain/gitlab-installation";
import type {
  GitLabInstallationPort,
  GitLabPreparedSetup,
} from "../ports/gitlab-installation-port";

type ProtectedSetupPort = Pick<
  GitLabInstallationPort,
  "createSetupMergeRequest"
> & {
  prepareProtectedReviewSetup(input: {
    readonly projectId: string;
    readonly fullName: string;
    readonly runtimeImage: string;
    readonly trustedRuntimeImages?: readonly string[] | undefined;
  }): Promise<{
    readonly protectedBranch: string;
    readonly configSha: string;
    readonly configRefUri: string;
    readonly changed: boolean;
    readonly prepared: GitLabPreparedSetup;
  }>;
};

/** Prepare a reviewable CI change first; do not create the bot before it merges. */
export async function prepareProtectedGitLabReviewSetup(
  input: {
    readonly projectId: string;
    readonly fullName: string;
    readonly runtimeImage: string;
    readonly trustedRuntimeImages?: readonly string[] | undefined;
    readonly now: Date;
  },
  dependencies: {
    readonly gateway: ProtectedSetupPort;
    readonly assertCurrent: () => Promise<void>;
  },
) {
  if (!Number.isFinite(input.now.getTime()))
    throw new Error("gitlab_project_setup_invalid");
  const candidate =
    await dependencies.gateway.prepareProtectedReviewSetup(input);
  await dependencies.assertCurrent();
  if (!candidate.changed) return { mode: "ready" as const, ...candidate };
  const mergeRequest = await dependencies.gateway.createSetupMergeRequest({
    projectId: input.projectId,
    sourceBranch: buildGitLabSetupBranchName({
      projectId: input.projectId,
      now: input.now,
      prefix: "reviewrouter-protected",
    }),
    targetBranch: candidate.protectedBranch,
    title: "Configure protected ReviewRouter reviews",
    description:
      "Prepare a protected ReviewRouter CI job for merge request reviews. Review and merge this change, then finish setup in ReviewRouter.",
    prepared: candidate.prepared,
  });
  await dependencies.assertCurrent();
  return {
    mode: "setup_merge_request" as const,
    mergeRequestIid: mergeRequest.iid,
    mergeRequestUrl: mergeRequest.webUrl,
  };
}
