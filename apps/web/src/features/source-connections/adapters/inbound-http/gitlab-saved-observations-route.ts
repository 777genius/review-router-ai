import type { NextRequest } from "next/server";
import { withGitLabConnection } from "@reviewrouter/features-auth/gitlab-connection";
import { gitLabInstanceId } from "@reviewrouter/features-gitlab-integration";
import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";
import { getPrisma } from "../../../../platform/database/prisma";
import {
  assertDashboardActorCurrent,
  getDashboardSignedInActor,
} from "../../../auth/server";
import { resolveReviewRouterPublicWebUrl } from "../../../workflow-provisioning/server";
import {
  createGitLabInstanceProjectContext,
  dotComProjectContext,
} from "../server/gitlab-project-context";

const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  Vary: "Cookie",
};
const unavailable = () => Response.json({ available: false }, { headers });
type Context = {
  source_base_url: string;
  project_id: string;
  merge_request_number: number;
  execution_id: string;
  head_sha: string;
  binding_version: number;
  authorization_id: string;
  authorization_revision: number;
  observations: unknown;
};
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

import { projectSavedObservations } from "../server/gitlab-saved-observation-projection";

async function boundedBody(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<string> {
  if (!body) throw new Error("body_unavailable");
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > limit) throw new Error("body_too_large");
      chunks.push(next.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function boundedJson(response: Response): Promise<unknown> {
  if (!response.ok) throw new Error("gitlab_unavailable");
  return JSON.parse(await boundedBody(response.body, 524288));
}

export async function handleGitLabSavedObservationsPost(
  request: NextRequest,
): Promise<Response> {
  try {
    if (
      request.headers.get("origin") !== resolveReviewRouterPublicWebUrl() ||
      (request.headers.has("sec-fetch-site") &&
        request.headers.get("sec-fetch-site") !== "same-origin")
    )
      return unavailable();
    const actor = await getDashboardSignedInActor({ readOnly: true });
    if (!actor) return unavailable();
    const input = await boundedBody(request.body, 1024);
    const body: unknown = JSON.parse(input);
    if (
      !record(body) ||
      Object.keys(body).sort().join(",") !== "repositoryId,workspaceId" ||
      typeof body.workspaceId !== "string" ||
      typeof body.repositoryId !== "string" ||
      !/^[a-zA-Z0-9_-]{1,160}$/u.test(body.workspaceId) ||
      !/^[a-zA-Z0-9_-]{1,160}$/u.test(body.repositoryId)
    )
      return unavailable();
    const prisma = getPrisma();
    const read = (execution: string | null) =>
      prisma.$queryRaw<
        Context[]
      >`SELECT * FROM public.rr_gitlab_saved_observation_read(${actor.userId}, ${body.workspaceId as string}, ${body.repositoryId as string}, ${execution})`;
    const initial = (await read(null))[0];
    if (
      !initial ||
      !/^[1-9][0-9]{0,15}$/u.test(initial.project_id) ||
      !Number.isSafeInteger(initial.merge_request_number) ||
      initial.merge_request_number < 1
    )
      return unavailable();
    const context =
      initial.source_base_url === gitLabDotComBaseUrl
        ? await dotComProjectContext(request)
        : await createGitLabInstanceProjectContext(request, {
            params: Promise.resolve({
              instanceId: gitLabInstanceId(initial.source_base_url),
            }),
          });
    if (context.instance.baseUrl !== initial.source_base_url)
      return unavailable();
    return await withGitLabConnection(
      context.connection,
      async (lease, assertCurrent) => {
        if (
          lease.userId !== actor.userId ||
          lease.authorizationId !== initial.authorization_id
        )
          return unavailable();
        await assertCurrent();
        await assertDashboardActorCurrent(actor);
        // Acquiring the connection can refresh the grant and advance its
        // revision. Re-read scope before network I/O; never reuse the stale
        // revision or widen a repository permission cache across a refresh.
        const refreshed = (await read(null))[0];
        if (
          !refreshed ||
          refreshed.execution_id !== initial.execution_id ||
          refreshed.head_sha !== initial.head_sha ||
          refreshed.binding_version !== initial.binding_version ||
          refreshed.authorization_id !== lease.authorizationId ||
          refreshed.authorization_revision !== lease.revision ||
          refreshed.source_base_url !== initial.source_base_url ||
          refreshed.project_id !== initial.project_id ||
          refreshed.merge_request_number !== initial.merge_request_number
        )
          return unavailable();
        const response = await context.instance.fetch(
          `${context.instance.apiUrl}/projects/${initial.project_id}/merge_requests/${initial.merge_request_number}`,
          {
            headers: { Authorization: `Bearer ${lease.accessToken}` },
            redirect: "error",
            cache: "no-store",
            signal: AbortSignal.timeout(10000),
          },
        );
        const mr = await boundedJson(response);
        if (
          !record(mr) ||
          String(mr.project_id) !== initial.project_id ||
          mr.iid !== initial.merge_request_number ||
          mr.sha !== initial.head_sha
        )
          return unavailable();
        await assertCurrent();
        await assertDashboardActorCurrent(actor);
        const current = (await read(initial.execution_id))[0];
        if (
          !current ||
          current.head_sha !== initial.head_sha ||
          current.binding_version !== initial.binding_version ||
          current.authorization_id !== initial.authorization_id ||
          current.authorization_revision !== lease.revision ||
          current.source_base_url !== initial.source_base_url ||
          current.project_id !== initial.project_id ||
          current.merge_request_number !== initial.merge_request_number
        )
          return unavailable();
        const findings = projectSavedObservations(current.observations);
        if (findings === null) return unavailable();
        await assertCurrent();
        await assertDashboardActorCurrent(actor);
        return Response.json(
          {
            available: true,
            mergeRequestNumber: current.merge_request_number,
            findings,
          },
          { headers },
        );
      },
    );
  } catch {
    return unavailable();
  }
}
