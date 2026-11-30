import type { NextRequest } from "next/server";
import { createGitLabConnectionDependencies } from "../../../../../src/server/gitlab-connection";
import { confirmGitLabConnection } from "@reviewrouter/features-auth/gitlab-connection";
import {
  readGitLabConnectionForm,
  gitLabConsentState,
  gitLabConnectionRedirect,
  gitLabConnectionFailureResponse,
} from "../../../../../src/server/gitlab-connection-http";

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const body = await readGitLabConnectionForm(request, ["state"]);
    const state = gitLabConsentState(body.get("state"));
    const resume = await confirmGitLabConnection(
      state,
      createGitLabConnectionDependencies(request),
    );
    return gitLabConnectionRedirect("connected", resume, state);
  } catch (error) {
    return gitLabConnectionFailureResponse(error);
  }
}
