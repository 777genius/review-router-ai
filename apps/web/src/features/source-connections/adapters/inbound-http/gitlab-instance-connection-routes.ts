import type { NextRequest } from "next/server";
import {
  beginGitLabConnection,
  completeGitLabConnection,
  disconnectGitLabConnection,
  type GitLabConnectionScope,
} from "@reviewrouter/features-auth/gitlab-connection";
import { resolveReviewRouterPublicWebUrl } from "../../../workflow-provisioning/server";
import { assertDashboardSignedInMutationActor } from "../../../workspace-access/server";
import {
  createGitLabInstanceCallbackDependencies,
  createGitLabInstanceConnectionDependencies,
  createGitLabInstanceDisconnectDependencies,
} from "../server/gitlab-instance-connection";
import {
  readGitHubConnectionCallback,
  readGitHubConnectionMutation,
} from "../server/github-connection-http";
import { gitLabConnectionErrorCode } from "./gitlab-account-connection-routes";

type Context = { readonly params: Promise<{ readonly instanceId: string }> };

function redirect(location: string): Response {
  return new Response(null, {
    status: 303,
    headers: {
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      Location: location,
    },
  });
}

function outcome(result: string, baseUrl?: string): Response {
  const url = new URL(
    "/setup/gitlab/instance",
    resolveReviewRouterPublicWebUrl(),
  );
  if (baseUrl) url.searchParams.set("url", baseUrl);
  url.searchParams.set("result", result);
  return redirect(url.href);
}

async function readInstanceId(context: Context): Promise<string> {
  const { instanceId } = await context.params;
  if (!/^[0-9a-f]{32}$/u.test(instanceId))
    throw new Error("gitlab_connection_unavailable");
  return instanceId;
}

async function begin(
  request: NextRequest,
  context: Context,
  scope: GitLabConnectionScope,
): Promise<Response> {
  try {
    const revision = await readGitHubConnectionMutation(request);
    const instanceId = await readInstanceId(context);
    const { userId } = await assertDashboardSignedInMutationActor();
    const url = await beginGitLabConnection(
      revision,
      await createGitLabInstanceConnectionDependencies(request, {
        instanceId,
        userId,
      }),
      scope,
    );
    return redirect(url);
  } catch (error) {
    return outcome(gitLabConnectionErrorCode(error));
  }
}

export function handleGitLabInstanceBeginPost(
  request: NextRequest,
  context: Context,
): Promise<Response> {
  return begin(request, context, "read_api");
}

export function handleGitLabInstanceSetupConsentPost(
  request: NextRequest,
  context: Context,
): Promise<Response> {
  return begin(request, context, "api");
}

export async function handleGitLabInstanceCallbackGet(
  request: NextRequest,
  context: Context,
): Promise<Response> {
  let baseUrl: string | undefined;
  try {
    const input = readGitHubConnectionCallback(request);
    const instanceId = await readInstanceId(context);
    const { userId } = await assertDashboardSignedInMutationActor();
    const dependencies = await createGitLabInstanceCallbackDependencies(
      request,
      { instanceId, userId, state: input.state },
    );
    baseUrl = dependencies.configuration.sourceBaseUrl;
    const issuer = new URL(request.url).searchParams.get("iss");
    if (issuer !== null && issuer !== baseUrl)
      throw new Error("gitlab_connection_intent_unavailable");
    const result = await completeGitLabConnection(input, dependencies);
    return outcome(result.outcome, baseUrl);
  } catch (error) {
    return outcome(gitLabConnectionErrorCode(error), baseUrl);
  }
}

export async function handleGitLabInstanceDisconnectPost(
  request: NextRequest,
  context: Context,
): Promise<Response> {
  try {
    const revision = await readGitHubConnectionMutation(request);
    const instanceId = await readInstanceId(context);
    const { userId } = await assertDashboardSignedInMutationActor();
    const dependencies = await createGitLabInstanceDisconnectDependencies(
      request,
      { instanceId, userId },
    );
    await disconnectGitLabConnection(revision, dependencies);
    return outcome("disconnected", dependencies.configuration.sourceBaseUrl);
  } catch (error) {
    return outcome(gitLabConnectionErrorCode(error));
  }
}
