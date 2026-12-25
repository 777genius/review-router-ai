import { NextResponse } from "next/server";
import { z } from "zod";
import { assertDashboardWorkspaceAdminMutationAllowed } from "../../../workspace-access/server";
import { installGitLabConnectProjects } from "../server/gitlab-connect";
import { resolveManualGitLabInstance } from "../server/gitlab-manual-instance";
import { readBoundedRequestJson } from "../../../../platform/http-guards/bounded-request-body";

const bodySchema = z
  .object({
    workspaceId: z.string().min(1),
    sourceUrl: z.string().min(1),
    token: z.string().min(1),
    reviewToken: z.string().trim().min(1).max(16_384),
    selectedProjectIds: z.array(z.string().regex(/^[1-9][0-9]*$/)).min(1),
  })
  .strict();

export async function handleGitLabInstallPost(
  request: Request,
): Promise<NextResponse> {
  try {
    const body = bodySchema.parse(
      await readBoundedRequestJson(request, 65_536),
    );
    const actor = await assertDashboardWorkspaceAdminMutationAllowed(
      body.workspaceId,
    );
    const instance = await resolveManualGitLabInstance({
      sourceUrl: body.sourceUrl,
      userId: actor.userId,
    });
    const result = await installGitLabConnectProjects({
      ...body,
      instance,
      installedByUserId: actor.userId,
    });
    return NextResponse.json(result);
  } catch (error) {
    return gitLabConnectErrorResponse(error);
  }
}

function gitLabConnectErrorResponse(error: unknown): NextResponse {
  const missingReviewToken =
    error instanceof z.ZodError &&
    error.issues.some(
      (issue) =>
        issue.path[0] === "reviewToken" &&
        (issue.code === "invalid_type" || issue.code === "too_small"),
    );
  const message = missingReviewToken
    ? "gitlab_review_token_missing"
    : error instanceof Error
      ? error.message
      : "unknown_error";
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
  if (
    message.includes("gitlab_repository_already_owned") ||
    message.includes("gitlab_repository_installation_conflict") ||
    message.includes("gitlab_repository_full_name_conflict") ||
    message.includes("gitlab_install_superseded") ||
    message.includes("gitlab_connect_project_selection_stale")
  )
    return 409;
  if (message.includes("requires_sign_in")) return 401;
  if (message.includes("forbidden")) return 403;
  if (message.includes("gitlab_api_error_401")) return 401;
  if (message.includes("gitlab_api_error_403")) return 403;
  if (message.includes("gitlab_api_error_404")) return 404;
  return 400;
}
