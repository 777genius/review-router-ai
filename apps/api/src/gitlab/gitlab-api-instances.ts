import {
  createUserGitLabFetch,
  readGitLabInstanceDeniedCidrs,
} from "@reviewrouter/features-gitlab-integration";
import type { PrismaClient } from "@reviewrouter/platform-db";
import {
  gitLabDotCom,
  gitLabDotComBaseUrl,
  gitLabInstance,
  type GitLabInstance,
} from "@reviewrouter/shared/scm";

type Env = Readonly<Record<string, string | undefined>>;

/** Instances API reads may touch: GitLab.com and, when enabled, connected ones. */
export async function readGitLabApiBaseUrls(
  reader: Pick<PrismaClient, "$queryRaw">,
  env: Env,
): Promise<string[]> {
  if (!readGitLabInstanceDeniedCidrs(env)) return [gitLabDotComBaseUrl];
  const rows = await reader.$queryRaw<Array<{ baseUrl: string }>>`
    SELECT url AS "baseUrl" FROM public.rr_gitlab_worker_instance_urls() AS url
  `;
  return [gitLabDotComBaseUrl, ...rows.map((row) => row.baseUrl)];
}

export class GitLabApiInstances {
  private readonly guardedFetch: typeof fetch | null;

  constructor(
    env: Env,
    private readonly dotComFetch: typeof fetch = fetch,
  ) {
    const deniedCidrs = readGitLabInstanceDeniedCidrs(env);
    this.guardedFetch = deniedCidrs
      ? createUserGitLabFetch({ deniedCidrs })
      : null;
  }

  instance(baseUrl: string): GitLabInstance {
    if (baseUrl === gitLabDotComBaseUrl) return gitLabDotCom(this.dotComFetch);
    if (!this.guardedFetch) throw new Error("gitlab_instances_disabled");
    return gitLabInstance(baseUrl, this.guardedFetch);
  }
}
