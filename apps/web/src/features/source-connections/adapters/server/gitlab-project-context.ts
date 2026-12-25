import type { NextRequest } from "next/server";
import type { GitLabConnectionDependencies } from "@reviewrouter/features-auth/gitlab-connection";
import {
  createUserGitLabFetch,
  gitLabInstanceId,
} from "@reviewrouter/features-gitlab-integration";
import {
  gitLabDotCom,
  gitLabInstance,
  type GitLabInstance,
} from "@reviewrouter/shared/scm";
import { getPrisma } from "../../../../platform/database/prisma";
import { getDashboardSignedInActor } from "../../../workspace-access/server";
import { createGitLabAccountConnectionDependencies } from "./gitlab-account-connection";
import { createGitLabInstanceConnectionDependencies } from "./gitlab-instance-connection";
import { gitLabInstancesConfiguration } from "./gitlab-instance-registry";

/** A grant and the only host its token may be sent to. */
export type GitLabProjectContext = {
  readonly connection: GitLabConnectionDependencies;
  readonly instance: GitLabInstance;
};

export type GitLabInstanceRouteContext = {
  readonly params: Promise<{ readonly instanceId: string }>;
};

export async function dotComProjectContext(
  request: NextRequest,
): Promise<GitLabProjectContext> {
  return {
    connection: createGitLabAccountConnectionDependencies(request),
    instance: gitLabDotCom(),
  };
}

/** The instance and app come from the signed-in user's own grant. */
export async function createGitLabInstanceProjectContext(
  request: NextRequest,
  context: GitLabInstanceRouteContext,
): Promise<GitLabProjectContext> {
  const { instanceId } = await context.params;
  const actor = await getDashboardSignedInActor({ readOnly: true });
  if (actor === null) throw new Error("gitlab_connection_requires_sign_in");
  const enabled = gitLabInstancesConfiguration(actor.userId);
  const grants = await getPrisma().gitLabUserAuthorization.findMany({
    where: { userId: actor.userId, instanceAppId: { not: null } },
    select: { sourceBaseUrl: true, instanceAppId: true },
  });
  const grant = grants.find(
    (row) => gitLabInstanceId(row.sourceBaseUrl) === instanceId,
  );
  if (!grant || enabled === null)
    throw new Error("gitlab_connection_unavailable");
  return {
    connection: await createGitLabInstanceConnectionDependencies(request, {
      instanceId,
      userId: actor.userId,
      appId: grant.instanceAppId,
    }),
    instance: gitLabInstance(
      grant.sourceBaseUrl,
      createUserGitLabFetch(enabled),
    ),
  };
}
