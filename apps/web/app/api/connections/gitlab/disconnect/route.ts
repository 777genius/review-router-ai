import type { NextRequest } from "next/server";
import { createGitLabConnectionDependencies } from "../../../../../src/server/gitlab-connection";
import { disconnectGitLabConnection } from "@reviewrouter/features-auth/gitlab-connection";
import {
  readGitLabConnectionForm,
  gitLabRevision,
  gitLabConnectionRedirect,
  gitLabConnectionFailureResponse,
} from "../../../../../src/server/gitlab-connection-http";

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const body = await readGitLabConnectionForm(request, ["revision"]);
    await disconnectGitLabConnection(
      gitLabRevision(body.get("revision")),
      createGitLabConnectionDependencies(request),
    );
    return gitLabConnectionRedirect("disconnected");
  } catch (error) {
    return gitLabConnectionFailureResponse(error);
  }
}
