import type { NextRequest } from "next/server";
import { completeGitHubConnection } from "@reviewrouter/features-auth/github-connection";
import { createGitHubConnectionDependencies } from "../server/github-connection";
import { clearEmptyRepositoryAccessCacheForUser } from "../../../workspace-access/adapters/server/github-repository-permission-cache";
import {
  readGitHubConnectionCallback,
  githubConnectionFailureResponse,
  githubConnectionRedirect,
} from "../server/github-connection-http";

export async function handleGitHubConnectionCallbackGet(
  request: NextRequest,
): Promise<Response> {
  try {
    const input = readGitHubConnectionCallback(request);
    const dependencies = createGitHubConnectionDependencies(request);
    const result = await completeGitHubConnection(input, dependencies);
    clearEmptyRepositoryAccessCacheForUser(result.actor.userId);
    return githubConnectionRedirect(result.outcome);
  } catch (error) {
    return githubConnectionFailureResponse(error);
  }
}
