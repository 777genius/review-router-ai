import type { NextRequest } from "next/server";
import { disconnectGitHubConnection } from "@reviewrouter/features-auth/github-connection";
import { createGitHubConnectionDependencies } from "../../../../../src/features/source-connections/adapters/server/github-connection";
import { clearEmptyRepositoryAccessCacheForUser } from "../../../../../src/features/workspace-access/adapters/server/github-repository-permission-cache";
import {
  readGitHubConnectionMutation,
  githubConnectionFailureResponse,
  githubConnectionRedirect,
} from "../../../../../src/features/source-connections/adapters/server/github-connection-http";

export async function POST(request: NextRequest): Promise<Response> {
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
