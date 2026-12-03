import type { NextRequest } from "next/server";
import { disconnectGitHubConnection } from "@reviewrouter/features-auth/github-connection";
import { createGitHubConnectionDependencies } from "../server/github-connection";
import { clearEmptyRepositoryAccessCacheForUser } from "../../../workspace-access/adapters/server/github-repository-permission-cache";
import {
  readGitHubConnectionMutation,
  githubConnectionFailureResponse,
  githubConnectionRedirect,
} from "../server/github-connection-http";

export async function handleGitHubConnectionDisconnectPost(
  request: NextRequest,
): Promise<Response> {
  try {
    const revision = await readGitHubConnectionMutation(request);
    const dependencies = createGitHubConnectionDependencies(request);
    const actor = await disconnectGitHubConnection(revision, dependencies);
    clearEmptyRepositoryAccessCacheForUser(actor.userId);
    return githubConnectionRedirect("disconnected");
  } catch (error) {
    return githubConnectionFailureResponse(error);
  }
}
