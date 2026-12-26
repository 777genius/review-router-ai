import {
  gitLabDotComBaseUrl,
  type GitLabInstance,
} from "@reviewrouter/shared/scm";

/** Own runners are a self-managed option: GitLab.com never gets a tag. */
export function assertGitLabRunnerTagScope(
  instance: GitLabInstance,
  runnerTag: string | undefined,
): void {
  if (runnerTag !== undefined && instance.baseUrl === gitLabDotComBaseUrl)
    throw new Error("gitlab_runner_tag_invalid");
}
