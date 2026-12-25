import {
  GitLabInstanceError,
  parseUserGitLabBaseUrl,
  resolveUserGitLabInstance,
} from "@reviewrouter/features-gitlab-integration";
import type { GitLabInstance } from "@reviewrouter/shared/scm";
import { getPrisma } from "../../../../platform/database/prisma";
import { createDashboardRateLimitPolicy } from "../../../dashboard-mutations/server";
import {
  createGitLabInstanceFetch,
  gitLabInstancesConfiguration,
} from "./gitlab-instance-registry";

/**
 * The instance of a token setup, taken from the address the user entered and
 * reached only through the guarded fetch. Never GitLab.com.
 */
export async function resolveManualGitLabInstance(input: {
  readonly sourceUrl: string;
  readonly userId: string;
}): Promise<GitLabInstance> {
  const configuration = gitLabInstancesConfiguration(input.userId);
  if (configuration === null)
    throw new Error("gitlab_manual_setup_unavailable");
  if (!URL.canParse(input.sourceUrl))
    throw new GitLabInstanceError("gitlab_instance_url_invalid");
  const baseUrl = parseUserGitLabBaseUrl(new URL(input.sourceUrl).origin);
  await createDashboardRateLimitPolicy(
    getPrisma(),
  ).assertGitLabInstanceCheckAllowed({ userId: input.userId });
  return resolveUserGitLabInstance(
    baseUrl,
    createGitLabInstanceFetch(configuration),
  );
}
