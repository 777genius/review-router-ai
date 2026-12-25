import { NextResponse } from "next/server";
import { z } from "zod";
import { assertDashboardWorkspaceAdminAllowed } from "../../../workspace-access/server";
import { discoverGitLabConnectProjects } from "../server/gitlab-connect";
import { resolveManualGitLabInstance } from "../server/gitlab-manual-instance";
import { readBoundedRequestJson } from "../../../../platform/http-guards/bounded-request-body";

const bodySchema = z
  .object({
    workspaceId: z.string().min(1),
    sourceUrl: z.string().min(1),
    token: z.string().min(1),
  })
  .strict();

export async function handleGitLabDiscoverPost(
  request: Request,
): Promise<NextResponse> {
  try {
    const body = bodySchema.parse(
      await readBoundedRequestJson(request, 65_536),
    );
    const actor = await assertDashboardWorkspaceAdminAllowed(body.workspaceId);
    const instance = await resolveManualGitLabInstance({
      sourceUrl: body.sourceUrl,
      userId: actor.userId,
    });
    const result = await discoverGitLabConnectProjects({ ...body, instance });
    return NextResponse.json(result);
  } catch (error) {
    return gitLabConnectErrorResponse(error);
  }
}

function gitLabConnectErrorResponse(error: unknown): NextResponse {
  const message = error instanceof Error ? error.message : "unknown_error";
  return NextResponse.json(
    {
      error: {
        code: safeGitLabConnectErrorCode(message),
        message: safeGitLabConnectErrorCode(message).replaceAll("_", " "),
      },
    },
    { status: statusForError(message) },
  );
}

function safeGitLabConnectErrorCode(message: string): string {
  const code = message.split(":")[0] ?? "unknown_error";
  return /^[a-z0-9_]{1,96}$/.test(code) ? code : "unknown_error";
}

function statusForError(message: string): number {
  if (message === "request_body_too_large") return 413;
  if (message.includes("requires_sign_in")) return 401;
  if (message.includes("forbidden")) return 403;
  if (message.includes("gitlab_api_error_401")) return 401;
  if (message.includes("gitlab_api_error_403")) return 403;
  if (message.includes("gitlab_api_error_404")) return 404;
  return 400;
}
