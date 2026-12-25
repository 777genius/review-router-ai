import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Clock } from "@reviewrouter/shared";
import { z } from "zod";
import type { GitLabInstallationPort } from "../../application/ports/gitlab-installation-port";
import type { GitLabProtectedReviewDispatchPort } from "../../application/ports/gitlab-protected-review-dispatch-port";
import {
  exchangeProtectedGitLabCiIdToken,
  type ProtectedGitLabReviewAdmissionInput,
} from "../../application/use-cases/exchange-protected-gitlab-ci-id-token";
import {
  exchangeGitLabCiIdToken,
  type ExchangeGitLabCiIdTokenDependencies,
} from "../../application/use-cases/exchange-gitlab-ci-id-token";
import { discoverGitLabGroupProjects } from "../../application/use-cases/discover-gitlab-group-projects";
import { provisionGitLabReviewRouterProject } from "../../application/use-cases/provision-gitlab-reviewrouter-project";
import { provisionGitLabReviewRouterProjects } from "../../application/use-cases/provision-gitlab-reviewrouter-projects";
import {
  defaultReviewRouterControlProjectConfigPath,
  renderGitLabReviewRouterControlCiConfig,
} from "../../domain/gitlab-installation";
import { defaultGitLabAudience } from "../../domain/gitlab-ci-identity";
import { gitLabReviewRequestIdPattern } from "../../domain/gitlab-review-request-id";

type GitLabExchangeRouteDependencies = Omit<
  ExchangeGitLabCiIdTokenDependencies,
  "clock"
>;

export type GitLabIntegrationEnvironmentStatus = {
  readonly actionSessionSecretConfigured: boolean;
  readonly installerAdminTokenConfigured: boolean;
  readonly installerTokenConfigured: boolean;
  readonly apiTokenConfigured: boolean;
  readonly staticRepositoriesConfigured: boolean;
  readonly registeredRepositoryCount: number | null;
  readonly oidcAudienceConfigured: boolean;
  readonly runtimeImageConfigured: boolean;
};

export type RegisterGitLabIntegrationRoutesDependencies = {
  readonly clock: Clock;
  readonly exchange?: GitLabExchangeRouteDependencies | undefined;
  /** Disabled until a revocation-aware durable dispatch store is composed. */
  readonly protectedDispatches?: GitLabProtectedReviewDispatchPort | undefined;
  readonly protectedReviewAdmission?:
    | {
        evaluate(
          input: ProtectedGitLabReviewAdmissionInput,
        ): Promise<
          { readonly status: "admitted" } | { readonly status: "skipped" }
        >;
      }
    | undefined;
  /** Disabled until protected dispatch, custody and runtime grants are composed. */
  readonly protectedPublisherCredentials?:
    | {
        read(input: {
          readonly requestId: string;
          readonly accountId: string;
        }): Promise<string>;
      }
    | undefined;
  readonly installation?: GitLabInstallationPort | undefined;
  readonly environmentStatus?: GitLabIntegrationEnvironmentStatus | undefined;
  readonly defaultAudience?: string | undefined;
  readonly defaultRuntimeImage?: string | undefined;
  readonly installerAdminToken?: string | undefined;
  readonly controlPlaneEnabled?: boolean | undefined;
  readonly onSessionExchangeRejected?:
    | ((diagnostic: GitLabSessionExchangeRejection) => void)
    | undefined;
};

/** Contains codes only: never a token, a payload or a raw error message. */
export type GitLabSessionExchangeRejection = {
  readonly code: string;
  readonly statusCode: number;
  readonly errorName: string;
  readonly errorCode?: string | undefined;
};

const exchangeBodySchema = z
  .object({
    idToken: z.string().min(1),
    jobToken: z.string().min(1).max(4096).optional(),
    audience: z.string().min(1).optional(),
    mergeRequestIid: z.string().regex(/^[1-9][0-9]*$/),
    headSha: z.string().regex(/^[a-fA-F0-9]{40}$/),
    requestId: z.string().regex(gitLabReviewRequestIdPattern).optional(),
    targetBranch: z.string().min(1).max(255).optional(),
    targetSha: z
      .string()
      .regex(/^[a-f0-9]{40}$/u)
      .optional(),
    mergeBaseSha: z
      .string()
      .regex(/^[a-f0-9]{40}$/u)
      .optional(),
  })
  .strict();

const provisionParamsSchema = z
  .object({
    projectId: z.string().regex(/^[1-9][0-9]*$/),
  })
  .strict();

const provisionBodySchema = z
  .object({
    controlProjectPath: z.string().min(1),
    controlProjectConfigPath: z.string().min(1).optional(),
    controlProjectRef: z.string().min(1).optional(),
    reviewRouterApiBaseUrl: z.string().url(),
    idTokenAudience: z.string().min(1).optional(),
    variableTarget: z
      .object({
        kind: z.enum(["group", "project"]),
        id: z.string().regex(/^[1-9][0-9]*$/),
      })
      .strict()
      .optional(),
    reviewToken: z.string().min(1).optional(),
  })
  .strict();

const bulkProvisionBodySchema = provisionBodySchema.extend({
  projectIds: z
    .array(z.string().regex(/^[1-9][0-9]*$/))
    .min(1)
    .max(100),
});

const booleanQuerySchema = z.enum(["true", "false"]).transform((value) => {
  return value === "true";
});

const positiveIntegerQuerySchema = z
  .string()
  .regex(/^[1-9][0-9]*$/)
  .transform((value) => Number.parseInt(value, 10));

const discoverGroupProjectsQuerySchema = z
  .object({
    groupId: z.string().min(1),
    includeSubgroups: booleanQuerySchema.optional(),
    archived: booleanQuerySchema.optional(),
    withShared: booleanQuerySchema.optional(),
    page: positiveIntegerQuerySchema.optional(),
    perPage: positiveIntegerQuerySchema.optional(),
    search: z.string().min(1).max(128).optional(),
    workspaceId: z.string().min(1).max(128).optional(),
  })
  .strict();

const controlCiConfigQuerySchema = z
  .object({
    runtimeImage: z.string().min(1).optional(),
  })
  .strict();

export async function registerGitLabIntegrationRoutes(
  app: FastifyInstance,
  dependencies: RegisterGitLabIntegrationRoutesDependencies,
): Promise<void> {
  app.post(
    "/api/gitlab/action/v1/publisher",
    { bodyLimit: 64 * 1024 },
    async (request, reply) => {
      reply.header("Cache-Control", "no-store").header("Pragma", "no-cache");
      const { exchange, protectedDispatches, protectedPublisherCredentials } =
        dependencies;
      if (
        dependencies.controlPlaneEnabled === false ||
        !exchange ||
        !protectedDispatches ||
        !dependencies.protectedReviewAdmission ||
        !protectedPublisherCredentials
      )
        return sendGitLabErrorCode(
          reply,
          "gitlab_protected_publisher_unavailable",
          503,
        );
      try {
        const body = exchangeBodySchema.parse(request.body);
        if (
          !body.requestId ||
          !body.jobToken ||
          !body.targetBranch ||
          !body.targetSha ||
          !body.mergeBaseSha
        )
          return sendGitLabErrorCode(
            reply,
            "gitlab_protected_review_not_authorized",
            403,
          );
        const admissionInput: ProtectedGitLabReviewAdmissionInput = {
          idToken: body.idToken,
          jobToken: body.jobToken!,
          audience: dependencies.defaultAudience ?? defaultGitLabAudience,
          requestId: body.requestId!,
          mergeRequestIid: body.mergeRequestIid,
          headSha: body.headSha,
          targetBranch: body.targetBranch!,
          targetSha: body.targetSha!,
          mergeBaseSha: body.mergeBaseSha!,
        };
        const admission =
          await dependencies.protectedReviewAdmission.evaluate(admissionInput);
        if (admission.status !== "admitted")
          return sendGitLabErrorCode(reply, "gitlab_review_size_exceeded", 422);
        const admit = () =>
          exchangeProtectedGitLabCiIdToken(admissionInput, {
            ...exchange,
            dispatches: protectedDispatches,
            clock: dependencies.clock,
          });
        const before = await admit();
        const identity = {
          requestId: body.requestId,
          accountId: before.publisherAccountId,
        };
        const token = await protectedPublisherCredentials.read(identity);
        if (!token || token !== token.trim() || token.length > 16_384)
          throw new Error("gitlab_publisher_credential_invalid");
        const after = await admit();
        if (
          after.repository !== before.repository ||
          after.publisherAccountId !== before.publisherAccountId ||
          token !== (await protectedPublisherCredentials.read(identity))
        )
          throw new Error("gitlab_protected_review_changed");
        return reply.send({ protocolVersion: 1, publisherToken: token });
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        const denied =
          message.includes("not_authorized") ||
          message.includes("invalid") ||
          message.includes("mismatch") ||
          message.includes("changed");
        return sendGitLabErrorCode(
          reply,
          denied
            ? "gitlab_protected_review_not_authorized"
            : "gitlab_protected_publisher_unavailable",
          denied ? 403 : 503,
        );
      }
    },
  );
  app.get("/api/gitlab/install/v1/status", async (request, reply) => {
    if (dependencies.controlPlaneEnabled === false) {
      return sendGitLabErrorCode(reply, "gitlab_control_plane_disabled", 503);
    }
    if (!dependencies.installerAdminToken) {
      return sendGitLabErrorCode(reply, "gitlab_installation_unavailable", 503);
    }
    if (readBearerToken(request) !== dependencies.installerAdminToken) {
      return sendGitLabErrorCode(
        reply,
        "gitlab_installation_unauthorized",
        401,
      );
    }

    const environmentStatus = buildEnvironmentStatus(dependencies);
    return reply.send({
      protocolVersion: 1,
      controlPlaneEnabled: true,
      installation: {
        available: Boolean(dependencies.installation),
        missingEnv: missingInstallationEnv(environmentStatus),
      },
      exchange: {
        available: Boolean(dependencies.exchange),
        missingEnv: missingExchangeEnv(environmentStatus),
        registeredRepositoryCount: environmentStatus.registeredRepositoryCount,
      },
      defaults: {
        audience: dependencies.defaultAudience ?? defaultGitLabAudience,
        runtimeImage: dependencies.defaultRuntimeImage ?? null,
        oidcAudienceConfigured: environmentStatus.oidcAudienceConfigured,
        runtimeImageConfigured: environmentStatus.runtimeImageConfigured,
      },
    });
  });

  app.post(
    "/api/gitlab/action/v1/session/exchange",
    { bodyLimit: 64 * 1024 },
    async (request, reply) => {
      if (dependencies.controlPlaneEnabled === false) {
        return sendGitLabErrorCode(reply, "gitlab_control_plane_disabled", 503);
      }
      if (!dependencies.exchange) {
        return sendGitLabErrorCode(reply, "gitlab_exchange_unavailable", 503);
      }
      try {
        const body = exchangeBodySchema.parse(request.body);
        if (body.requestId) {
          if (!dependencies.protectedDispatches) {
            return sendGitLabErrorCode(
              reply,
              "gitlab_protected_review_unavailable",
              503,
            );
          }
          if (!dependencies.protectedReviewAdmission) {
            return sendGitLabErrorCode(
              reply,
              "gitlab_review_admission_unavailable",
              503,
            );
          }
          if (
            !body.jobToken ||
            !body.targetBranch ||
            !body.targetSha ||
            !body.mergeBaseSha
          ) {
            return sendGitLabErrorCode(reply, "gitlab_job_token_required", 403);
          }
          const admissionInput: ProtectedGitLabReviewAdmissionInput = {
            idToken: body.idToken,
            jobToken: body.jobToken,
            audience: dependencies.defaultAudience ?? defaultGitLabAudience,
            requestId: body.requestId,
            mergeRequestIid: body.mergeRequestIid,
            headSha: body.headSha,
            targetBranch: body.targetBranch,
            targetSha: body.targetSha,
            mergeBaseSha: body.mergeBaseSha,
          };
          const admission =
            await dependencies.protectedReviewAdmission.evaluate(
              admissionInput,
            );
          if (admission.status !== "admitted")
            return sendGitLabErrorCode(
              reply,
              "gitlab_review_size_exceeded",
              422,
            );
          const result = await exchangeProtectedGitLabCiIdToken(
            admissionInput,
            {
              ...dependencies.exchange,
              dispatches: dependencies.protectedDispatches,
              clock: dependencies.clock,
            },
          );
          return reply.send(result);
        }
        const result = await exchangeGitLabCiIdToken(
          {
            idToken: body.idToken,
            jobToken: body.jobToken,
            audience: dependencies.defaultAudience ?? defaultGitLabAudience,
            mergeRequestIid: body.mergeRequestIid,
            headSha: body.headSha,
          },
          { ...dependencies.exchange, clock: dependencies.clock },
        );
        return reply.send(result);
      } catch (error) {
        return sendGitLabSessionExchangeError(
          reply,
          error,
          dependencies.onSessionExchangeRejected,
        );
      }
    },
  );

  app.get("/api/gitlab/install/v1/group-projects", async (request, reply) => {
    if (dependencies.controlPlaneEnabled === false) {
      return sendGitLabErrorCode(reply, "gitlab_control_plane_disabled", 503);
    }
    if (!dependencies.installerAdminToken) {
      return sendGitLabErrorCode(reply, "gitlab_installation_unavailable", 503);
    }
    if (readBearerToken(request) !== dependencies.installerAdminToken) {
      return sendGitLabErrorCode(
        reply,
        "gitlab_installation_unauthorized",
        401,
      );
    }
    if (!dependencies.installation) {
      return sendGitLabErrorCode(reply, "gitlab_installation_unavailable", 503);
    }
    try {
      const query = discoverGroupProjectsQuerySchema.parse(request.query);
      const result = await discoverGitLabGroupProjects(
        {
          groupIdOrPath: query.groupId,
          ...(query.includeSubgroups !== undefined
            ? { includeSubgroups: query.includeSubgroups }
            : {}),
          ...(query.archived !== undefined ? { archived: query.archived } : {}),
          ...(query.withShared !== undefined
            ? { withShared: query.withShared }
            : {}),
          ...(query.page !== undefined ? { page: query.page } : {}),
          ...(query.perPage !== undefined ? { perPage: query.perPage } : {}),
          ...(query.search ? { search: query.search } : {}),
          ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}),
        },
        { installation: dependencies.installation },
      );
      return reply.send(result);
    } catch (error) {
      return sendGitLabError(reply, error);
    }
  });

  app.post(
    "/api/gitlab/install/v1/bulk-provision",
    { bodyLimit: 128 * 1024 },
    async (request, reply) => {
      if (dependencies.controlPlaneEnabled === false) {
        return sendGitLabErrorCode(reply, "gitlab_control_plane_disabled", 503);
      }
      if (!dependencies.installerAdminToken) {
        return sendGitLabErrorCode(
          reply,
          "gitlab_installation_unavailable",
          503,
        );
      }
      if (readBearerToken(request) !== dependencies.installerAdminToken) {
        return sendGitLabErrorCode(
          reply,
          "gitlab_installation_unauthorized",
          401,
        );
      }
      if (!dependencies.installation) {
        return sendGitLabErrorCode(
          reply,
          "gitlab_installation_unavailable",
          503,
        );
      }
      try {
        const body = bulkProvisionBodySchema.parse(request.body);
        const result = await provisionGitLabReviewRouterProjects(
          {
            projectIds: body.projectIds,
            controlProjectPath: body.controlProjectPath,
            ...(body.controlProjectConfigPath
              ? { controlProjectConfigPath: body.controlProjectConfigPath }
              : {}),
            ...(body.controlProjectRef
              ? { controlProjectRef: body.controlProjectRef }
              : {}),
            reviewRouterApiBaseUrl: body.reviewRouterApiBaseUrl,
            idTokenAudience:
              body.idTokenAudience ??
              dependencies.defaultAudience ??
              defaultGitLabAudience,
            ...(body.variableTarget
              ? { variableTarget: body.variableTarget }
              : {}),
            ...(body.reviewToken ? { reviewToken: body.reviewToken } : {}),
          },
          {
            installation: dependencies.installation,
            clock: dependencies.clock,
          },
        );
        return reply.send(result);
      } catch (error) {
        return sendGitLabError(reply, error);
      }
    },
  );

  app.post(
    "/api/gitlab/install/v1/projects/:projectId/provision",
    { bodyLimit: 32 * 1024 },
    async (request, reply) => {
      if (dependencies.controlPlaneEnabled === false) {
        return sendGitLabErrorCode(reply, "gitlab_control_plane_disabled", 503);
      }
      if (!dependencies.installerAdminToken) {
        return sendGitLabErrorCode(
          reply,
          "gitlab_installation_unavailable",
          503,
        );
      }
      if (readBearerToken(request) !== dependencies.installerAdminToken) {
        return sendGitLabErrorCode(
          reply,
          "gitlab_installation_unauthorized",
          401,
        );
      }
      if (!dependencies.installation) {
        return sendGitLabErrorCode(
          reply,
          "gitlab_installation_unavailable",
          503,
        );
      }
      try {
        const params = provisionParamsSchema.parse(request.params);
        const body = provisionBodySchema.parse(request.body);
        const result = await provisionGitLabReviewRouterProject(
          {
            projectId: params.projectId,
            controlProjectPath: body.controlProjectPath,
            ...(body.controlProjectConfigPath
              ? { controlProjectConfigPath: body.controlProjectConfigPath }
              : {}),
            ...(body.controlProjectRef
              ? { controlProjectRef: body.controlProjectRef }
              : {}),
            reviewRouterApiBaseUrl: body.reviewRouterApiBaseUrl,
            idTokenAudience:
              body.idTokenAudience ??
              dependencies.defaultAudience ??
              defaultGitLabAudience,
            ...(body.variableTarget
              ? { variableTarget: body.variableTarget }
              : {}),
            ...(body.reviewToken ? { reviewToken: body.reviewToken } : {}),
          },
          {
            installation: dependencies.installation,
            clock: dependencies.clock,
          },
        );
        return reply.send(result);
      } catch (error) {
        return sendGitLabError(reply, error);
      }
    },
  );

  app.get(
    "/api/gitlab/install/v1/control-ci-config",
    async (request, reply) => {
      if (dependencies.controlPlaneEnabled === false) {
        return sendGitLabErrorCode(reply, "gitlab_control_plane_disabled", 503);
      }
      if (!dependencies.installerAdminToken) {
        return sendGitLabErrorCode(
          reply,
          "gitlab_installation_unavailable",
          503,
        );
      }
      if (readBearerToken(request) !== dependencies.installerAdminToken) {
        return sendGitLabErrorCode(
          reply,
          "gitlab_installation_unauthorized",
          401,
        );
      }
      try {
        const query = controlCiConfigQuerySchema.parse(request.query);
        return reply.send({
          protocolVersion: 1,
          path: defaultReviewRouterControlProjectConfigPath,
          content: renderGitLabReviewRouterControlCiConfig({
            ...((query.runtimeImage ?? dependencies.defaultRuntimeImage)
              ? {
                  runtimeImage:
                    query.runtimeImage ?? dependencies.defaultRuntimeImage,
                }
              : {}),
          }),
        });
      } catch (error) {
        return sendGitLabError(reply, error);
      }
    },
  );
}

function readBearerToken(request: FastifyRequest): string | null {
  const authorization = request.headers.authorization;
  if (typeof authorization !== "string") {
    return null;
  }
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match?.[1] ?? null;
}

function sendGitLabError(reply: FastifyReply, error: unknown): unknown {
  const message = error instanceof Error ? error.message : "unknown_error";
  return sendGitLabErrorCode(
    reply,
    safeGitLabErrorCode(message),
    statusCodeForGitLabError(message),
  );
}

/** A concurrent write moved the state between two reads of one admission, or
 * GitLab did not answer. No session is issued; a retry repeats every check. */
const transientSessionExchangeErrorPattern =
  /^(?:gitlab_(?:review_admission|protected_review|review_run_binding|diff_facts)_changed|gitlab_api_error_(?:408|429|5[0-9]{2}))$/u;

function sendGitLabSessionExchangeError(
  reply: FastifyReply,
  error: unknown,
  onRejected: RegisterGitLabIntegrationRoutesDependencies["onSessionExchangeRejected"],
): unknown {
  const message = error instanceof Error ? error.message : "unknown_error";
  const code = safeGitLabErrorCode(message);
  const transient = transientSessionExchangeErrorPattern.test(code);
  const statusCode = transient ? 503 : statusCodeForGitLabError(message);
  const errorCode = (error as { readonly code?: unknown } | null)?.code;
  onRejected?.({
    code,
    statusCode,
    errorName: error instanceof Error ? error.name : "unknown",
    ...(typeof errorCode === "string" && /^[A-Z0-9_]{1,64}$/u.test(errorCode)
      ? { errorCode }
      : {}),
  });
  return sendGitLabErrorCode(
    reply,
    code,
    statusCode,
    transient || isRetryableGitLabError(code),
  );
}

function sendGitLabErrorCode(
  reply: FastifyReply,
  code: string,
  statusCode: number,
  retryable = isRetryableGitLabError(code),
): unknown {
  return reply.code(statusCode).send({
    error: {
      code,
      message: safeGitLabErrorMessage(code),
      retryable,
    },
  });
}

function statusCodeForGitLabError(message: string): number {
  if (
    message.includes("unauthorized") ||
    message.includes("invalid_gitlab_action_session") ||
    message.includes("gitlab_action_session_secret")
  ) {
    return 401;
  }
  if (
    message.includes("not_registered") ||
    message.includes("not_authorized") ||
    message.includes("not_selected") ||
    message.includes("not_active") ||
    message.includes("mismatch") ||
    message.includes("unsupported") ||
    message.includes("invalid")
  ) {
    return 403;
  }
  if (message.includes("unavailable") || message.includes("failed:5")) {
    return 503;
  }
  return 400;
}

function safeGitLabErrorCode(message: string): string {
  const code = message.split(":")[0] ?? "unknown_error";
  return /^[a-z0-9_]{1,96}$/.test(code) ? code : "unknown_error";
}

function safeGitLabErrorMessage(code: string): string {
  return code.replaceAll("_", " ");
}

function isRetryableGitLabError(code: string): boolean {
  return code.endsWith("_unavailable") || code.includes("_timeout");
}

function buildEnvironmentStatus(
  dependencies: RegisterGitLabIntegrationRoutesDependencies,
): GitLabIntegrationEnvironmentStatus {
  return (
    dependencies.environmentStatus ?? {
      actionSessionSecretConfigured: Boolean(dependencies.exchange),
      installerAdminTokenConfigured: Boolean(dependencies.installerAdminToken),
      installerTokenConfigured: Boolean(dependencies.installation),
      apiTokenConfigured: Boolean(dependencies.exchange),
      staticRepositoriesConfigured: Boolean(dependencies.exchange),
      registeredRepositoryCount: dependencies.exchange ? null : 0,
      oidcAudienceConfigured: Boolean(dependencies.defaultAudience),
      runtimeImageConfigured: Boolean(dependencies.defaultRuntimeImage),
    }
  );
}

function missingInstallationEnv(
  status: GitLabIntegrationEnvironmentStatus,
): readonly string[] {
  const missing: string[] = [];
  if (!status.installerAdminTokenConfigured) {
    missing.push("REVIEW_ROUTER_GITLAB_INSTALLER_ADMIN_TOKEN");
  }
  if (!status.installerTokenConfigured) {
    missing.push("REVIEW_ROUTER_GITLAB_INSTALLER_TOKEN");
  }
  return missing;
}

function missingExchangeEnv(
  status: GitLabIntegrationEnvironmentStatus,
): readonly string[] {
  const missing: string[] = [];
  if (!status.actionSessionSecretConfigured) {
    missing.push("REVIEW_ROUTER_ACTION_SESSION_SECRET");
  }
  if (!status.staticRepositoriesConfigured) {
    missing.push("REVIEW_ROUTER_GITLAB_STATIC_REPOSITORIES_JSON");
  }
  return missing;
}
