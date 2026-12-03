import type { NextRequest } from "next/server";
import { completeGitHubConnection } from "@reviewrouter/features-auth/github-connection";
import { createGitHubConnectionDependencies } from "../../../../../src/features/source-connections/adapters/server/github-connection";
import { clearEmptyRepositoryAccessCacheForUser } from "../../../../../src/features/workspace-access/adapters/server/github-repository-permission-cache";
import {
  readGitHubConnectionCallback,
  githubConnectionFailureResponse,
  githubConnectionRedirect,
} from "../../../../../src/features/source-connections/adapters/server/github-connection-http";

export async function GET(request: NextRequest): Promise<Response> {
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
