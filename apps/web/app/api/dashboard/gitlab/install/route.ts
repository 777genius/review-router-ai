import { NextResponse, type NextRequest } from "next/server";
import { GitLabConnectionFailure } from "@reviewrouter/features-auth/gitlab-connection";
import { z } from "zod";
import { assertDashboardWorkspaceAdminMutationAllowed } from "../../../../../src/server/dashboard-mutations";
import { installGitLabOAuthProjects } from "../../../../../src/server/gitlab-oauth-installation";
import { assertGitLabJsonMutation } from "../../../../../src/server/gitlab-connection-http";
import { readBoundedRequestJson } from "../../../../../src/server/bounded-request-body";

const bodySchema = z
  .object({
    workspaceId: z.string().min(1),
    sourceUrl: z.string().min(1),
    reviewToken: z.string().trim().min(1).max(16_384),
    selectedProjectIds: z.array(z.string().regex(/^[1-9][0-9]*$/)).min(1),
  })
  .strict();

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    assertGitLabJsonMutation(request);
    const body = bodySchema.parse(
      await readBoundedRequestJson(request, 65_536),
    );
    await assertDashboardWorkspaceAdminMutationAllowed(body.workspaceId);
    const result = await installGitLabOAuthProjects(request, body);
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
    : error instanceof GitLabConnectionFailure
      ? "gitlab_" + error.code.replaceAll("-", "_")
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
    message.includes("gitlab_install_superseded") ||
    message.includes("gitlab_connect_project_selection_stale")
  )
    return 409;
  if (
    message.includes("requires_sign_in") ||
    message === "gitlab_sign_in_required"
  )
    return 401;
  if (message.includes("forbidden")) return 403;
  if (message.includes("gitlab_api_error_401")) return 401;
  if (message.includes("gitlab_api_error_403")) return 403;
  if (message.includes("gitlab_api_error_404")) return 404;
  return 400;
}
