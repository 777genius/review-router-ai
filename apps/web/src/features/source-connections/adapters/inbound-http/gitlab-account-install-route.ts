import type { NextRequest } from "next/server";
import { z } from "zod";
import { withGitLabConnection } from "@reviewrouter/features-auth/gitlab-connection";
import {
  GitLabInstallationGateway,
  GitLabProjectServiceAccounts,
} from "@reviewrouter/features-gitlab-integration";
import { assertDashboardWorkspaceAdminMutationAllowed } from "../../../workspace-access/server";
import {
  resolveReviewRouterPublicWebUrl,
  resolveWorkflowPublicApiUrl,
} from "../../../workflow-provisioning/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { readBoundedRequestJson } from "../../../../platform/http-guards/bounded-request-body";
import { createGitLabAccountConnectionDependencies } from "../server/gitlab-account-connection";
import { installGitLabAccountProject } from "../server/gitlab-account-install";
import { PrismaGitLabInstallationInventory } from "../server/gitlab-installation-inventory";
import { PrismaGitLabPublisherJournal } from "../server/gitlab-project-publisher-journal";

const bodySchema = z
  .object({
    workspaceId: z.string().min(1).max(256),
    projectId: z.string().regex(/^[1-9][0-9]{0,15}$/u),
  })
  .strict();
const headers = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

export async function handleGitLabAccountInstallPost(
  request: NextRequest,
): Promise<Response> {
  try {
    if (
      request.headers.get("origin") !== resolveReviewRouterPublicWebUrl() ||
      request.headers.get("content-type")?.split(";")[0]?.trim() !==
        "application/json" ||
      (request.headers.has("sec-fetch-site") &&
        request.headers.get("sec-fetch-site") !== "same-origin")
    ) {
      throw new Error("gitlab_project_setup_invalid");
    }
    const body = bodySchema.parse(await readBoundedRequestJson(request, 4096));
    const actor = await assertDashboardWorkspaceAdminMutationAllowed(
      body.workspaceId,
    );
    const connection = createGitLabAccountConnectionDependencies(request);
    const result = await withGitLabConnection(
      connection,
      async (lease, assertLease) => {
        if (lease.userId !== actor.userId)
          throw new Error("gitlab_connection_requires_sign_in");
        const assertCurrent = async () => {
          await assertLease();
          const current = await assertDashboardWorkspaceAdminMutationAllowed(
            body.workspaceId,
          );
          if (current.userId !== lease.userId)
            throw new Error("gitlab_connection_requires_sign_in");
          await assertLease();
        };
        const prisma = getPrisma();
        const gateway = new GitLabInstallationGateway({
          token: lease.accessToken,
          tokenAuthMode: "bearer",
          assertCurrent,
        });
        return installGitLabAccountProject(
          {
            ...body,
            lease,
            controlProjectPath:
              process.env.REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_PATH ??
              "777genius/review-router",
            controlProjectConfigPath:
              process.env.REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_CONFIG_PATH,
            controlProjectRef:
              process.env.REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_REF,
            apiBaseUrl: resolveWorkflowPublicApiUrl(),
            audience:
              process.env.REVIEW_ROUTER_GITLAB_OIDC_AUDIENCE ?? "reviewrouter",
          },
          {
            gateway,
            accounts: new GitLabProjectServiceAccounts(lease.accessToken),
            journal: new PrismaGitLabPublisherJournal(prisma),
            inventory: new PrismaGitLabInstallationInventory(prisma),
            assertCurrent,
            now: () => new Date(),
          },
        );
      },
    );
    return Response.json(result, { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const safe = [
      "gitlab_setup_consent_required",
      "gitlab_project_selection_unavailable",
      "gitlab_project_permission_required",
      "gitlab_project_variable_conflict",
      "gitlab_project_setup_existing_or_repair_required",
      "gitlab_project_setup_repair_required",
      "gitlab_connection_reconnect_required",
      "gitlab_connection_requires_sign_in",
    ].includes(message)
      ? message
      : "gitlab_project_setup_unavailable";
    const status =
      safe === "gitlab_connection_requires_sign_in"
        ? 401
        : safe === "gitlab_project_permission_required"
          ? 403
          : safe === "gitlab_project_setup_unavailable"
            ? 503
            : 409;
    return Response.json({ error: { code: safe } }, { status, headers });
  }
}
