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
  gitLabWebhookInstanceId,
  resolveGitLabRuntimeImages,
  type GitLabRuntimeImages,
} from "@reviewrouter/features-gitlab-integration";
import {
  gitLabDotComBaseUrl,
  gitLabRunnerTagPattern,
} from "@reviewrouter/shared/scm";
import { assertDashboardSignedInMutationActor } from "../../../workspace-access/server";
import {
  resolveReviewRouterPublicWebUrl,
  resolveWorkflowPublicApiUrl,
} from "../../../workflow-provisioning/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { readBoundedRequestJson } from "../../../../platform/http-guards/bounded-request-body";
import {
  createGitLabInstanceProjectContext,
  dotComProjectContext,
  type GitLabInstanceRouteContext,
  type GitLabProjectContext,
} from "../server/gitlab-project-context";
import { checkGitLabAccountProjectAccess } from "../server/gitlab-project-access";
import {
  ensureGitLabNamespaceWorkspace,
  readGitLabConnectionTarget,
} from "../server/gitlab-namespace-workspace";
import { installProtectedGitLabAccountProject } from "../server/gitlab-protected-account-install";
import { PrismaGitLabProtectedPublisherCredentialWriter } from "../server/gitlab-protected-publisher-credential";
import { PrismaGitLabInstallationInventory } from "../server/gitlab-installation-inventory";
import { PrismaGitLabPublisherJournal } from "../server/gitlab-project-publisher-journal";
import { PrismaGitLabProjectWebhookProvisioner } from "../server/gitlab-project-webhook-provisioner";
import { readGitLabReviewSetupStatus } from "../server/gitlab-review-setup-status";

/** A self-managed project is installed or rechecked only with images whose job
 * supports it. */
export function trustedGitLabRuntimeImages(
  images: GitLabRuntimeImages,
  sourceBaseUrl: string,
): readonly string[] {
  if (sourceBaseUrl === gitLabDotComBaseUrl) return [...images.supported];
  if (!images.selfManaged.has(images.current))
    throw new Error("gitlab_protected_runtime_unavailable");
  return [...images.selfManaged];
}

const bodySchema = z
  .object({
    projectId: z.string().regex(/^[1-9][0-9]{0,15}$/u),
    operation: z.enum(["check_access", "check_status"]).optional(),
    runnerTag: z.string().max(256).optional(),
  })
  .strict();
const headers = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

/** Resolve the selected project name from the current GitLab grant for confirmation. */
export function handleGitLabAccountSelectedProjectGet(
  request: NextRequest,
): Promise<Response> {
  return selectedProjectGet(request, () => dotComProjectContext(request));
}

export function handleGitLabInstanceSelectedProjectGet(
  request: NextRequest,
  context: GitLabInstanceRouteContext,
): Promise<Response> {
  return selectedProjectGet(request, () =>
    createGitLabInstanceProjectContext(request, context),
  );
}

async function selectedProjectGet(
  request: NextRequest,
  projectContext: () => Promise<GitLabProjectContext>,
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
    const { connection, instance } = await projectContext();
    const project = await withGitLabConnection(
      connection,
      async (lease, assertCurrent) => {
        if (lease.scope !== "api")
          throw new Error("gitlab_setup_consent_required");
        const gateway = new GitLabInstallationGateway({
          token: lease.accessToken,
          tokenAuthMode: "bearer",
          assertCurrent,
          instance: instance,
        });
        const selected = await gateway.resolveSelectedAccountProject({
          projectId,
          externalUserId: lease.externalUserId,
        });
        const target = await readGitLabConnectionTarget(getPrisma(), gateway, {
          projectId,
          userId: lease.userId,
          externalUserId: lease.externalUserId,
          sourceBaseUrl: instance.baseUrl,
        });
        return {
          projectId: selected.projectId,
          fullName: selected.fullName,
          target,
        };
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
                : message === "gitlab_project_namespace_unavailable"
                  ? "namespace-unavailable"
                  : message === "gitlab_workspace_deleted"
                    ? "workspace-deleted"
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

export function handleGitLabAccountInstallPost(
  request: NextRequest,
): Promise<Response> {
  return installPost(request, () => dotComProjectContext(request));
}

export function handleGitLabInstanceInstallPost(
  request: NextRequest,
  context: GitLabInstanceRouteContext,
): Promise<Response> {
  return installPost(request, () =>
    createGitLabInstanceProjectContext(request, context),
  );
}

async function installPost(
  request: NextRequest,
  projectContext: () => Promise<GitLabProjectContext>,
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
    const actor = await assertDashboardSignedInMutationActor();
    const { connection, instance } = await projectContext();
    const sourceBaseUrl = instance.baseUrl;
    if (
      body.runnerTag !== undefined &&
      (sourceBaseUrl === gitLabDotComBaseUrl ||
        !new RegExp(`^${gitLabRunnerTagPattern}$`, "u").test(body.runnerTag))
    )
      throw new Error("gitlab_runner_tag_invalid");
    const result = await withGitLabConnection(
      connection,
      async (lease, assertLease) => {
        if (lease.userId !== actor.userId)
          throw new Error("gitlab_connection_requires_sign_in");
        const assertCurrent = async () => {
          await assertLease();
          const current = await assertDashboardSignedInMutationActor();
          if (current.userId !== lease.userId)
            throw new Error("gitlab_connection_requires_sign_in");
          await assertLease();
        };
        const prisma = getPrisma();
        // Only the caller's own receipt names a workspace here, so status and
        // access checks work after access is lost and reveal nothing else.
        const receipt = await prisma.gitLabProjectProvisioning.findUnique({
          where: {
            sourceBaseUrl_projectId: {
              sourceBaseUrl,
              projectId: body.projectId,
            },
          },
          select: { workspaceId: true, userId: true },
        });
        const ownWorkspaceId =
          receipt?.userId === lease.userId ? receipt.workspaceId : undefined;
        if (body.operation === "check_status") {
          await assertCurrent();
          if (ownWorkspaceId === undefined)
            return {
              result: {
                mode: "review_status" as const,
                status: "needs_attention" as const,
              },
            };
          const currentImage =
            process.env.REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE?.trim();
          const images = currentImage
            ? resolveGitLabRuntimeImages({
                current: currentImage,
                rawBindings:
                  process.env
                    .REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON,
              })
            : null;
          const status = await readGitLabReviewSetupStatus(prisma, {
            projectId: body.projectId,
            sourceBaseUrl,
            workspaceId: ownWorkspaceId,
            userId: lease.userId,
            authorizationId: lease.authorizationId,
            webhookConfigDigest: gitLabWebhookConfigurationDigest({
              projectId: body.projectId,
              instanceId: gitLabWebhookInstanceId(sourceBaseUrl),
              apiBaseUrl: resolveWorkflowPublicApiUrl(),
              workspaceId: ownWorkspaceId,
              userId: lease.userId,
              authorizationId: lease.authorizationId,
            }),
            supportedRuntimeImages: images
              ? sourceBaseUrl === gitLabDotComBaseUrl
                ? images.supported
                : images.selfManaged
              : null,
          });
          await assertCurrent();
          return { result: { mode: "review_status" as const, status } };
        }
        const gateway = new GitLabInstallationGateway({
          token: lease.accessToken,
          tokenAuthMode: "bearer",
          assertCurrent,
          instance: instance,
        });
        const journal = new PrismaGitLabPublisherJournal(prisma, sourceBaseUrl);
        // Maintainer access on the live project comes before any lookup of the
        // project in our data beyond the caller's own receipt.
        await checkGitLabAccountProjectAccess(
          { projectId: body.projectId, workspaceId: ownWorkspaceId, lease },
          { gateway, journal, assertCurrent },
        );
        if (body.operation === "check_access")
          return { result: { mode: "access_available" as const } };
        const runtimeImage =
          process.env.REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE?.trim();
        if (!runtimeImage)
          throw new Error("gitlab_protected_runtime_unavailable");
        // These operator-owned receipts are the same trusted release bindings
        // used by the API and worker. Project YAML is never an authority.
        const images = resolveGitLabRuntimeImages({
          current: runtimeImage,
          rawBindings:
            process.env.REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON,
        });
        const trustedRuntimeImages = trustedGitLabRuntimeImages(
          images,
          sourceBaseUrl,
        );
        const credentials = new PrismaGitLabProtectedPublisherCredentialWriter(
          prisma,
          sourceBaseUrl,
        );
        // Do not create a workspace for a setup that cannot start.
        credentials.assertConfigured();
        const { workspaceId } = await ensureGitLabNamespaceWorkspace(
          prisma,
          gateway,
          { projectId: body.projectId, lease, sourceBaseUrl },
        );
        return installProtectedGitLabAccountProject(
          {
            projectId: body.projectId,
            sourceBaseUrl,
            workspaceId,
            lease,
            runtimeImage,
            trustedRuntimeImages,
            runnerTag: body.runnerTag,
            apiBaseUrl: resolveWorkflowPublicApiUrl(),
            audience:
              process.env.REVIEW_ROUTER_GITLAB_OIDC_AUDIENCE ?? "reviewrouter",
          },
          {
            gateway,
            accounts: new GitLabProjectServiceAccounts(
              lease.accessToken,
              instance,
            ),
            branch: new GitLabManagedReviewBranchGateway(
              lease.accessToken,
              assertCurrent,
              instance,
            ),
            journal,
            credentials,
            inventory: new PrismaGitLabInstallationInventory(prisma),
            webhook: new PrismaGitLabProjectWebhookProvisioner(
              prisma,
              new GitLabProjectReviewWebhook(
                lease.accessToken,
                assertCurrent,
                instance,
              ),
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
      "gitlab_namespace_owner_required",
      "gitlab_project_namespace_unavailable",
      "gitlab_project_already_connected",
      "gitlab_workspace_deleted",
      "gitlab_setup_consent_required",
      "gitlab_project_selection_unavailable",
      "gitlab_project_permission_required",
      "gitlab_project_archived",
      "gitlab_project_variable_conflict",
      "gitlab_project_setup_existing_or_repair_required",
      "gitlab_project_setup_repair_required",
      "gitlab_service_account_rate_limited",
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
      "gitlab_runner_tag_invalid",
      "gitlab_runner_tag_unchangeable",
      "gitlab_webhook_setup_repair_required",
      "gitlab_webhook_setup_busy",
    ].includes(message)
      ? message
      : "gitlab_project_setup_unavailable";
    // Only our own codes are logged: other messages may carry private values.
    if (safe === "gitlab_project_setup_unavailable")
      console.warn("gitlab_project_setup_failed", {
        name: error instanceof Error ? error.name : typeof error,
        reason: /^gitlab_[a-z0-9_]+$/u.test(message) ? message : "unclassified",
      });
    const status =
      safe === "gitlab_connection_requires_sign_in"
        ? 401
        : safe === "gitlab_project_permission_required" ||
            safe === "gitlab_namespace_owner_required"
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
