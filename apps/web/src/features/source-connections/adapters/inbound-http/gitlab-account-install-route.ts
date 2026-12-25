import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  gitLabWebhookConfigurationDigest,
  withGitLabConnection,
} from "@reviewrouter/features-auth/gitlab-connection";
import {
  GitLabInstallationGateway,
  GitLabManagedReviewBranchGateway,
  GitLabProjectServiceAccounts,
  GitLabProjectReviewWebhook,
  parseGitLabRuntimeReleaseBindings,
  resolveGitLabRuntimeImages,
} from "@reviewrouter/features-gitlab-integration";
import { assertDashboardWorkspaceAdminMutationAllowed } from "../../../workspace-access/server";
import {
  resolveReviewRouterPublicWebUrl,
  resolveWorkflowPublicApiUrl,
} from "../../../workflow-provisioning/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { readBoundedRequestJson } from "../../../../platform/http-guards/bounded-request-body";
import { createGitLabAccountConnectionDependencies } from "../server/gitlab-account-connection";
import { checkGitLabAccountProjectAccess } from "../server/gitlab-account-install";
import { installProtectedGitLabAccountProject } from "../server/gitlab-protected-account-install";
import { PrismaGitLabProtectedPublisherCredentialWriter } from "../server/gitlab-protected-publisher-credential";
import { PrismaGitLabInstallationInventory } from "../server/gitlab-installation-inventory";
import { PrismaGitLabPublisherJournal } from "../server/gitlab-project-publisher-journal";
import { PrismaGitLabProjectWebhookProvisioner } from "../server/gitlab-project-webhook-provisioner";
import { readGitLabReviewSetupStatus } from "../server/gitlab-review-setup-status";

const bodySchema = z
  .object({
    workspaceId: z.string().min(1).max(256),
    projectId: z.string().regex(/^[1-9][0-9]{0,15}$/u),
    operation: z.enum(["check_access", "check_status"]).optional(),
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
        if (body.operation === "check_status") {
          await assertCurrent();
          const currentImage =
            process.env.REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE?.trim();
          const status = await readGitLabReviewSetupStatus(prisma, {
            projectId: body.projectId,
            workspaceId: body.workspaceId,
            userId: lease.userId,
            authorizationId: lease.authorizationId,
            webhookConfigDigest: gitLabWebhookConfigurationDigest({
              projectId: body.projectId,
              apiBaseUrl: resolveWorkflowPublicApiUrl(),
              workspaceId: body.workspaceId,
              userId: lease.userId,
              authorizationId: lease.authorizationId,
            }),
            supportedRuntimeImages: currentImage
              ? resolveGitLabRuntimeImages({
                  current: currentImage,
                  rawBindings:
                    process.env
                      .REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON,
                }).supported
              : null,
          });
          await assertCurrent();
          return { result: { mode: "review_status" as const, status } };
        }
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
        const runtimeImage =
          process.env.REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE?.trim();
        if (!runtimeImage)
          throw new Error("gitlab_protected_runtime_unavailable");
        // These operator-owned receipts are the same trusted release bindings
        // used by the API and worker. Project YAML is never an authority.
        const bindings =
          process.env.REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON;
        const trustedRuntimeImages = bindings
          ? [...parseGitLabRuntimeReleaseBindings(bindings).keys()]
          : undefined;
        return installProtectedGitLabAccountProject(
          {
            projectId: body.projectId,
            workspaceId: body.workspaceId,
            lease,
            runtimeImage,
            ...(trustedRuntimeImages ? { trustedRuntimeImages } : {}),
            apiBaseUrl: resolveWorkflowPublicApiUrl(),
            audience:
              process.env.REVIEW_ROUTER_GITLAB_OIDC_AUDIENCE ?? "reviewrouter",
          },
          {
            gateway,
            accounts: new GitLabProjectServiceAccounts(lease.accessToken),
            branch: new GitLabManagedReviewBranchGateway(
              lease.accessToken,
              assertCurrent,
            ),
            journal,
            credentials: new PrismaGitLabProtectedPublisherCredentialWriter(
              prisma,
            ),
            inventory: new PrismaGitLabInstallationInventory(prisma),
            webhook: new PrismaGitLabProjectWebhookProvisioner(
              prisma,
              new GitLabProjectReviewWebhook(lease.accessToken, assertCurrent),
            ),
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
      "workspace_admin_forbidden:insufficient_role",
      "workspace_admin_forbidden:missing_role",
    ].includes(message)
      ? "gitlab_workspace_admin_required"
      : [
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
            "gitlab_protected_runtime_unavailable",
            "gitlab_publisher_custody_unavailable",
            "gitlab_protected_branch_policy_invalid",
            "gitlab_protected_ci_attestation_invalid",
            "gitlab_protected_ci_lint_invalid",
            "gitlab_protected_ci_merge_conflict",
            "gitlab_protected_ci_changed",
            "gitlab_managed_branch_repair_required",
            "gitlab_managed_branch_update_required",
            "gitlab_webhook_setup_repair_required",
            "gitlab_webhook_setup_busy",
          ].includes(message)
        ? message
        : "gitlab_project_setup_unavailable";
    const status =
      safe === "gitlab_connection_requires_sign_in"
        ? 401
        : safe === "gitlab_project_permission_required" ||
            safe === "gitlab_workspace_admin_required"
          ? 403
          : [
                "gitlab_project_setup_unavailable",
                "gitlab_protected_runtime_unavailable",
                "gitlab_publisher_custody_unavailable",
              ].includes(safe)
            ? 503
            : 409;
    return Response.json({ error: { code: safe } }, { status, headers });
  }
}
