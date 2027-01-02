import { NextResponse, type NextRequest } from "next/server";
import { loadOnboardingStatus } from "../server/onboarding-status-loader";
import { createOnboardingTestPullRequest } from "../server/onboarding-test-pull-request";

const referencePattern = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/u;

export async function handleOnboardingStatusGet(
  request: NextRequest,
): Promise<NextResponse> {
  const params = request.nextUrl.searchParams;
  const workspaceId = params.get("workspaceId")?.trim();
  if (!workspaceId || !referencePattern.test(workspaceId))
    return NextResponse.json({ error: "workspace_required" }, { status: 400 });
  const repositoryId = params.get("repositoryId")?.trim() || null;
  const rawNumber = params.get("pullRequestNumber");
  const pullRequestNumber = rawNumber ? Number(rawNumber) : null;
  if (
    (repositoryId !== null && !referencePattern.test(repositoryId)) ||
    (pullRequestNumber !== null &&
      (!Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1))
  )
    return NextResponse.json({ error: "invalid_query" }, { status: 400 });

  try {
    const status = await loadOnboardingStatus({
      workspaceId,
      testRepositoryId: repositoryId,
      testPullRequestNumber: pullRequestNumber,
    });
    if (!status)
      return NextResponse.json(
        { error: "onboarding_forbidden" },
        { status: 403 },
      );
    return NextResponse.json(status, {
      headers: { "cache-control": "private, no-store" },
    });
  } catch {
    return NextResponse.json(
      { error: "onboarding_status_unavailable" },
      { status: 500 },
    );
  }
}

export async function handleOnboardingTestPullRequestPost(
  request: NextRequest,
): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  const record = body as Record<string, unknown>;
  const workspaceId =
    typeof record.workspaceId === "string" ? record.workspaceId.trim() : "";
  const repositoryId =
    typeof record.repositoryId === "string" ? record.repositoryId.trim() : null;
  if (
    !referencePattern.test(workspaceId) ||
    (repositoryId && !referencePattern.test(repositoryId))
  )
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });

  const result = await createOnboardingTestPullRequest({
    workspaceId,
    repositoryId,
  });
  if (result.ok)
    return NextResponse.json(result, {
      headers: { "cache-control": "private, no-store" },
    });
  switch (result.error) {
    case "forbidden":
      return NextResponse.json({ error: result.error }, { status: 403 });
    case "repository_not_found":
      return NextResponse.json({ error: result.error }, { status: 404 });
    case "repository_not_ready":
    case "provider_connection_missing":
      return NextResponse.json({ error: result.error }, { status: 409 });
    default:
      return NextResponse.json({ error: result.error }, { status: 502 });
  }
}
