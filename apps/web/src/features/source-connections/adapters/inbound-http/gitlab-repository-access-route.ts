import type { NextRequest } from "next/server";
import { getDashboardSignedInActor } from "../../../workspace-access/server";
import { createDashboardRateLimitPolicy } from "../../../dashboard-mutations/server";
import { resolveReviewRouterPublicWebUrl } from "../../../workflow-provisioning/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { refreshGitLabRepositoryAccess } from "../server/gitlab-repository-access";

const headers = { "Cache-Control": "no-store" };

/** Check the signed-in user's GitLab project roles and cache them. */
export async function handleGitLabRepositoryAccessPost(
  request: NextRequest,
): Promise<Response> {
  try {
    // The token may be refreshed here, so only same-origin requests count.
    if (
      request.headers.get("origin") !== resolveReviewRouterPublicWebUrl() ||
      (request.headers.has("sec-fetch-site") &&
        request.headers.get("sec-fetch-site") !== "same-origin")
    )
      return Response.json({ ok: false }, { status: 400, headers });
    const actor = await getDashboardSignedInActor();
    if (!actor) return Response.json({ ok: false }, { status: 401, headers });
    const prisma = getPrisma();
    await createDashboardRateLimitPolicy(
      prisma,
    ).assertRepositoryAccessRefreshAllowed({
      userId: actor.userId,
      provider: "gitlab",
    });
    await refreshGitLabRepositoryAccess({
      prisma,
      request,
      userId: actor.userId,
    });
    return Response.json({ ok: true }, { headers });
  } catch {
    return Response.json({ ok: false }, { status: 503, headers });
  }
}
