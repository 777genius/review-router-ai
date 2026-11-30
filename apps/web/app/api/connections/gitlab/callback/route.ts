import type { NextRequest } from "next/server";
import { createGitLabConnectionDependencies } from "../../../../../src/server/gitlab-connection";
import { completeGitLabConnection } from "@reviewrouter/features-auth/gitlab-connection";
import {
  readGitLabConnectionCallback,
  gitLabConnectionRedirect,
  gitLabConnectionFailureResponse,
} from "../../../../../src/server/gitlab-connection-http";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const input = readGitLabConnectionCallback(request);
    const result = await completeGitLabConnection(
      input,
      createGitLabConnectionDependencies(request),
    );
    return gitLabConnectionRedirect(
      result.confirm ? "confirm" : "declined",
      result.resume,
      input.state,
    );
  } catch (error) {
    return gitLabConnectionFailureResponse(error);
  }
}
