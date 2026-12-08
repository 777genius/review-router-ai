import type { NextRequest } from "next/server";
import { beginGitHubConnection } from "@reviewrouter/features-auth/github-connection";
import { createGitHubConnectionDependencies } from "../server/github-connection";
import {
  readGitHubConnectionMutation,
  githubConnectionFailureResponse,
} from "../server/github-connection-http";

export async function handleGitHubConnectionBeginPost(
  request: NextRequest,
): Promise<Response> {
  try {
    const revision = await readGitHubConnectionMutation(request);
    const url = await beginGitHubConnection(
      revision,
      createGitHubConnectionDependencies(request),
    );
    return new Response(null, {
      status: 303,
      headers: {
        Location: url,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (error) {
    return githubConnectionFailureResponse(error);
  }
}
