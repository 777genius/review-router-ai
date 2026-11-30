import type { NextRequest } from "next/server";
import { createGitLabConnectionDependencies } from "../../../../../src/server/gitlab-connection";
import { GitLabConnectionFailure } from "@reviewrouter/features-auth/gitlab-connection";
import {
  readGitLabConnectionForm,
  gitLabRevision,
  gitLabConnectionRedirect,
  gitLabConnectionFailureResponse,
} from "../../../../../src/server/gitlab-connection-http";

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const body = await readGitLabConnectionForm(request, ["revision"]);
    const dependencies = createGitLabConnectionDependencies(request);
    const actor = await dependencies.principals.read();
    if (actor === null) throw new GitLabConnectionFailure("sign-in-required");
    await dependencies.store.abandonSetup(
      actor,
      gitLabRevision(body.get("revision")),
    );
    return gitLabConnectionRedirect("setup-abandoned");
  } catch (error) {
    return gitLabConnectionFailureResponse(error);
  }
}
