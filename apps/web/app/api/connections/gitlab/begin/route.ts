import type { NextRequest } from "next/server";
import { createGitLabConnectionDependencies } from "../../../../../src/server/gitlab-connection";
import {
  beginGitLabConnection,
  GitLabConnectionFailure,
} from "@reviewrouter/features-auth/gitlab-connection";
import {
  readGitLabConnectionForm,
  gitLabRevision,
  gitLabConnectionFailureResponse,
} from "../../../../../src/server/gitlab-connection-http";

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const body = await readGitLabConnectionForm(request, [
      "revision",
      "purpose",
      "workspaceId",
      "sourceUrl",
      "projects",
    ]);
    const purpose = body.get("purpose");
    if (purpose !== "inventory" && purpose !== "setup")
      throw new GitLabConnectionFailure("intent-unavailable");
    const parsedProjects: unknown = JSON.parse(body.get("projects") ?? "");
    if (!Array.isArray(parsedProjects))
      throw new GitLabConnectionFailure("intent-unavailable");
    const values: readonly unknown[] = parsedProjects;
    const projectIds: string[] = [];
    for (const value of values) {
      if (typeof value !== "string")
        throw new GitLabConnectionFailure("intent-unavailable");
      projectIds.push(value);
    }
    const url = await beginGitLabConnection(
      {
        purpose,
        expectedRevision: gitLabRevision(body.get("revision")),
        resume: {
          workspaceId: body.get("workspaceId") || null,
          sourceUrl: body.get("sourceUrl") || null,
          projectIds,
        },
      },
      createGitLabConnectionDependencies(request),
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
    return gitLabConnectionFailureResponse(error);
  }
}
