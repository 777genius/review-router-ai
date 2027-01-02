import { NextResponse, type NextRequest } from "next/server";
import { loadOnboardingSnapshot } from "./load-snapshot";
import { createOnboardingTestPullRequest } from "./create-test-pull-request";

const referencePattern = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/u;
const idempotencyPattern = /^[A-Za-z0-9][A-Za-z0-9_.:-]{7,199}$/u;

function requiredString(
  record: Record<string, unknown>,
  key: string,
): string | null {
  const value = record[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function sameOriginRequest(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).host === request.headers.get("host");
    } catch {
      return false;
    }
  }
  return request.headers.get("sec-fetch-site") === "same-origin";
}

export async function handleOnboardingStatusGet(
  request: NextRequest,
): Promise<NextResponse> {
  const params = request.nextUrl.searchParams;
  const workspaceId = params.get("workspaceId")?.trim() ?? "";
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
    const snapshot = await loadOnboardingSnapshot({
      workspaceId,
      testRepositoryId: repositoryId,
      testPullRequestNumber: pullRequestNumber,
      preview: params.get("preview") === "1",
    });
    if (!snapshot)
      return NextResponse.json({ error: "onboarding_not_found" }, { status: 404 });
    return NextResponse.json(snapshot, {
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
  if (!sameOriginRequest(request))
    return NextResponse.json({ error: "forbidden_origin" }, { status: 403 });
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json"))
    return NextResponse.json({ error: "invalid_content_type" }, { status: 400 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  const record = body as Record<string, unknown>;
  const workspaceId = requiredString(record, "workspaceId");
  const repositoryId = requiredString(record, "repositoryId");
  const idempotencyKey = requiredString(record, "idempotencyKey");
  if (
    !workspaceId ||
    !repositoryId ||
    !idempotencyKey ||
    !referencePattern.test(workspaceId) ||
    !referencePattern.test(repositoryId) ||
    !idempotencyPattern.test(idempotencyKey)
  )
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });

  const result = await createOnboardingTestPullRequest({
    workspaceId,
    repositoryId,
    idempotencyKey,
    preview: request.nextUrl.searchParams.get("preview") === "1",
  });
  if (result.ok)
    return NextResponse.json(result, {
      headers: { "cache-control": "private, no-store" },
    });
  switch (result.error) {
    case "forbidden":
    case "repository_write_forbidden":
      return NextResponse.json({ error: result.error }, { status: 403 });
    case "repository_not_found":
      return NextResponse.json({ error: result.error }, { status: 404 });
    case "repository_not_ready":
    case "repository_empty":
    case "provider_connection_missing":
      return NextResponse.json({ error: result.error }, { status: 409 });
    case "rate_limited":
      return NextResponse.json({ error: result.error }, { status: 429 });
    case "pull_request_failed":
      return NextResponse.json({ error: result.error }, { status: 502 });
  }
}
