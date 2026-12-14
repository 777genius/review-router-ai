import type { NextRequest } from "next/server";
import { z } from "zod";
import { withGitLabConnection } from "@reviewrouter/features-auth/gitlab-connection";
import {
  GitLabInstallationGateway,
  GitLabProjectServiceAccounts,
  defaultReviewRouterRemoteCiConfig,
} from "@reviewrouter/features-gitlab-integration";
import { assertDashboardWorkspaceAdminMutationAllowed } from "../../../workspace-access/server";
import {
  resolveReviewRouterPublicWebUrl,
  resolveWorkflowPublicApiUrl,
} from "../../../workflow-provisioning/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { readBoundedRequestJson } from "../../../../platform/http-guards/bounded-request-body";
import { createGitLabAccountConnectionDependencies } from "../server/gitlab-account-connection";
import {
  checkGitLabAccountProjectAccess,
  installGitLabAccountProject,
} from "../server/gitlab-account-install";
import { PrismaGitLabInstallationInventory } from "../server/gitlab-installation-inventory";
import { PrismaGitLabPublisherJournal } from "../server/gitlab-project-publisher-journal";

const bodySchema = z
  .object({
    workspaceId: z.string().min(1).max(256),
    projectId: z.string().regex(/^[1-9][0-9]{0,15}$/u),
    operation: z.literal("check_access").optional(),
  })
  .strict();
const headers = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

/** Resolve the selected project name from the current GitLab grant for confirmation. */
export async function handleGitLabAccountSelectedProjectGet(
  request: NextRequest,
): Promise<Response> {
  try {
    const params = [...request.nextUrl.searchParams.entries()];
    if (params.length !== 1 || params[0]?.[0] !== "projectId")
      return Response.json(
        { error: { code: "invalid-query" } },
        { status: 400, headers },
      );
    const parsed = z
      .string()
      .regex(/^[1-9][0-9]{0,15}$/u)
      .safeParse(params[0][1]);
    if (!parsed.success || !Number.isSafeInteger(Number(parsed.data)))
      return Response.json(
        { error: { code: "invalid-query" } },
        { status: 400, headers },
      );
    const projectId = parsed.data;
    const connection = createGitLabAccountConnectionDependencies(request);
    const project = await withGitLabConnection(
      connection,
      async (lease, assertCurrent) => {
        if (lease.scope !== "api")
          throw new Error("gitlab_setup_consent_required");
        const gateway = new GitLabInstallationGateway({
          token: lease.accessToken,
          tokenAuthMode: "bearer",
          assertCurrent,
        });
        const selected = await gateway.resolveSelectedAccountProject({
          projectId,
          externalUserId: lease.externalUserId,
        });
        return { projectId: selected.projectId, fullName: selected.fullName };
      },
    );
    return Response.json(project, { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const code =
      message === "gitlab_connection_requires_sign_in"
        ? "sign-in"
        : message === "gitlab_connection_reconnect_required"
          ? "reconnect-required"
          : message === "gitlab_project_archived"
            ? "archived"
            : message === "gitlab_project_permission_required" ||
                message === "gitlab_api_error_403" ||
                message === "gitlab_api_error_404"
              ? "permission-required"
              : message === "gitlab_setup_consent_required"
                ? "consent-required"
                : "unavailable";
    return Response.json(
      { error: { code } },
      {
        status:
          code === "sign-in"
            ? 401
            : code === "permission-required"
              ? 403
              : code === "unavailable"
                ? 503
                : 409,
        headers,
      },
    );
  }
}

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
        const journal = new PrismaGitLabPublisherJournal(prisma);
        if (body.operation === "check_access") {
          await checkGitLabAccountProjectAccess(
            { projectId: body.projectId, workspaceId: body.workspaceId, lease },
            { gateway, journal, assertCurrent },
          );
          return { result: { mode: "access_available" as const } };
        }
        const controlProjectPath =
          process.env.REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_PATH?.trim() ||
          undefined;
        const controlProjectConfigPath =
          process.env.REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_CONFIG_PATH?.trim() ||
          undefined;
        const controlProjectRef =
          process.env.REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_REF?.trim() ||
          undefined;
        const legacyConfigured =
          controlProjectPath || controlProjectConfigPath || controlProjectRef;
        return installGitLabAccountProject(
          {
            projectId: body.projectId,
            workspaceId: body.workspaceId,
            lease,
            controlProjectPath:
              controlProjectPath ??
              (legacyConfigured
                ? "777genius/review-router"
                : defaultReviewRouterRemoteCiConfig),
            ...(!legacyConfigured
              ? { legacyControlProjectPath: "777genius/review-router" }
              : {}),
            controlProjectConfigPath,
            controlProjectRef,
            apiBaseUrl: resolveWorkflowPublicApiUrl(),
            audience:
              process.env.REVIEW_ROUTER_GITLAB_OIDC_AUDIENCE ?? "reviewrouter",
          },
          {
            gateway,
            accounts: new GitLabProjectServiceAccounts(lease.accessToken),
            journal,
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
      "gitlab_project_archived",
      "gitlab_project_variable_conflict",
      "gitlab_project_setup_existing_or_repair_required",
      "gitlab_project_setup_repair_required",
      "gitlab_connection_reconnect_required",
      "gitlab_connection_requires_sign_in",
      "gitlab_project_setup_changed",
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
