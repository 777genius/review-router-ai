import type {
  GitLabConnectionConfiguration,
  GitLabConnectionOAuthPort,
} from "@reviewrouter/features-auth/gitlab-connection";
import { gitLabDotCom, gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";
import type { GitLabWorkerInstances } from "../gitlab-worker-instances";

/** A worker that knows GitLab.com only. */
export function dotComInstances(
  input: {
    readonly configuration?: GitLabConnectionConfiguration;
    readonly oauth?: Pick<GitLabConnectionOAuthPort, "refresh">;
    readonly fetch?: typeof fetch;
  } = {},
): GitLabWorkerInstances {
  const instance = () => gitLabDotCom(input.fetch ?? fetch);
  return {
    baseUrls: async () => [gitLabDotComBaseUrl],
    instance,
    connection: async () => ({
      instance: instance(),
      configuration: input.configuration!,
      oauth: input.oauth!,
    }),
  };
}
