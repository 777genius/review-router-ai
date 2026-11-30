import { createHash } from "node:crypto";
import type {
  FastifyError,
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
} from "fastify";
import rawBody from "fastify-raw-body";
import {
  githubAppAuthorizationWebhookPayloadSchema,
  githubInstallationWebhookPayloadSchema,
  githubPullRequestWebhookPayloadSchema,
  githubPushWebhookPayloadSchema,
  githubRepositoryWebhookPayloadSchema,
  type GitHubAppAuthorizationWebhookHandlerPort,
  isSupportedGitHubInstallationWebhookEvent,
  type GitHubPullRequestWebhookHandlerPort,
  type GitHubPushWebhookHandlerPort,
  type GitHubRepositoryWebhookHandlerPort,
  type VerifiedGitHubWebhookEventHandlerPort,
} from "../../domain/github-webhook";
import { hashGitHubWebhookPayload } from "../../domain/github-webhook-normalization";
import { handleGitHubInstallationWebhook } from "../../application/use-cases/handle-github-installation-webhook";
import type { GitHubInstallationRepositoryPort } from "../../application/ports/github-installation-repository-port";
import type { WebhookDeliveryRepositoryPort } from "../../application/ports/webhook-delivery-repository-port";
import type { InstallationWorkspaceOwnerGrantPort } from "../../application/ports/installation-workspace-owner-grant-port";
import type { InstallationSyncRequestPort } from "../../application/ports/installation-sync-request-port";
import { verifyGitHubWebhookSignature } from "../../infrastructure/crypto/github-webhook-signature";
import { bestEffortDiagnostic, type Clock } from "@reviewrouter/shared";
import { safeGitHubWebhookFailureSummary } from "../../domain/github-webhook-failure";
import {
  parseGitHubWebhook,
  type GitHubWebhookProcessor,
} from "./github-webhook-processor";

type LegacyWebhookDependencies = {
  readonly webhookSecret: string;
  readonly installations: GitHubInstallationRepositoryPort;
  readonly deliveries: WebhookDeliveryRepositoryPort;
  readonly ownerGrants?: InstallationWorkspaceOwnerGrantPort;
  readonly syncRequests?: InstallationSyncRequestPort;
  readonly appAuthorizations?: GitHubAppAuthorizationWebhookHandlerPort;
  readonly preAdmissionPullRequests?: GitHubPullRequestWebhookHandlerPort;
  readonly pullRequests?: GitHubPullRequestWebhookHandlerPort;
  readonly pushes?: GitHubPushWebhookHandlerPort;
  readonly repositories?: GitHubRepositoryWebhookHandlerPort;
  readonly additionalEvents?: VerifiedGitHubWebhookEventHandlerPort;
  readonly clock: Clock;
  readonly processor?: undefined;
};

export type GitHubWebhookProcessingDiagnosticContext = Readonly<{
  phase: "unknown" | "verify" | "parse" | "process";
  deliveryHash?: string;
  eventName?: string;
  action?: string;
}>;

export type RegisterGitHubWebhookRoutesDependencies = (
  | LegacyWebhookDependencies
  | { readonly processor: GitHubWebhookProcessor }
) & {
  /** Operational logging is supplied by the API composition, never raw webhook data. */
  readonly onProcessingError?: () => void;
  /** Internal composition port: project the cause before writing to any log sink. */
  readonly onProcessingDiagnostic?: (
    error: unknown,
    context: GitHubWebhookProcessingDiagnosticContext,
  ) => void;
};

type RawBodyRequest = FastifyRequest & { readonly rawBody?: Buffer };

// GitHub caps webhook payloads at 25 MB. Keep the larger limit on this signed
// route only; every other API route retains its own smaller parser limit.
const githubWebhookBodyLimitBytes = 25 * 1024 * 1024;

export async function registerGitHubWebhookRoutes(
  app: FastifyInstance,
  dependencies: RegisterGitHubWebhookRoutesDependencies,
): Promise<void> {
  const notifyProcessingError = (
    error: unknown,
    context: GitHubWebhookProcessingDiagnosticContext,
  ) => {
    bestEffortDiagnostic(() =>
      dependencies.onProcessingDiagnostic?.(error, context),
    );
    // Preserve the original zero-argument callback even if the diagnostic sink fails.
    bestEffortDiagnostic(() => dependencies.onProcessingError?.());
  };

  await app.register(rawBody, {
    field: "rawBody",
    global: false,
    encoding: false,
    runFirst: true,
    routes: ["/webhooks/github"],
  });

  const routeOptions = {
    bodyLimit: githubWebhookBodyLimitBytes,
    // JSON parsing precedes this handler. Never echo payload-bearing parse
    // diagnostics to clients, including for signed malformed requests.
    errorHandler: (
      error: FastifyError,
      _request: FastifyRequest,
      reply: FastifyReply,
    ) => {
      const status =
        typeof error.statusCode === "number" &&
        error.statusCode >= 400 &&
        error.statusCode < 500
          ? error.statusCode
          : 500;
      // Framework errors may also come from response hooks after processing.
      if (status === 500) notifyProcessingError(error, { phase: "unknown" });
      return reply.code(status).send({
        error:
          status < 500
            ? "invalid_webhook_payload"
            : "github_webhook_processing_failed",
      });
    },
  };
  app.post("/webhooks/github", routeOptions, async (request, reply) => {
    let diagnosticContext: GitHubWebhookProcessingDiagnosticContext = {
      phase: "verify",
    };
    try {
      const rawPayload = (request as RawBodyRequest).rawBody;
      const deliveryId = request.headers["x-github-delivery"];
      const eventName = request.headers["x-github-event"];
      const signature = request.headers["x-hub-signature-256"];

      if (!rawPayload || Buffer.isBuffer(rawPayload) === false) {
        return reply.code(400).send({ error: "missing_raw_body" });
      }
      if (typeof deliveryId !== "string" || typeof eventName !== "string") {
        return reply.code(400).send({ error: "missing_github_headers" });
      }
      const verification = dependencies.processor?.verify({
        rawPayload,
        ...(typeof signature === "string"
          ? { signatureHeader: signature }
          : {}),
      });
      const signatureValid = dependencies.processor
        ? verification !== null
        : verifyGitHubWebhookSignature({
            payload: rawPayload,
            signatureHeader:
              typeof signature === "string" ? signature : undefined,
            secret: dependencies.webhookSecret,
          });
      if (!signatureValid) {
        return reply.code(401).send({ error: "invalid_signature" });
      }
      if (!isSupportedGitHubInstallationWebhookEvent(eventName)) {
        let additional:
          | Awaited<
              ReturnType<
                VerifiedGitHubWebhookEventHandlerPort["handleVerifiedEvent"]
              >
            >
          | undefined;
        if (dependencies.processor) {
          if (!verification) throw new Error("github_app_webhook_unverified");
          additional = await dependencies.processor.processAdditional?.(
            {
              deliveryId,
              eventName,
              payloadHash: verification.payloadHash,
              payload: request.body,
            },
            verification,
          );
        } else {
          additional = await dependencies.additionalEvents?.handleVerifiedEvent(
            {
              deliveryId,
              eventName,
              payloadHash: hashGitHubWebhookPayload(rawPayload),
              payload: request.body,
            },
          );
        }
        if (additional?.status === "invalid")
          return reply.code(400).send({ error: "invalid_webhook_payload" });
        if (additional?.status === "processed")
          return reply.send({ processed: additional.processed });
        return reply
          .code(202)
          .send({ processed: false, ignored: true, eventName });
      }

      diagnosticContext = { phase: "parse" };
      if (dependencies.processor) {
        if (!verification) throw new Error("github_app_webhook_unverified");
        const envelope = parseGitHubWebhook(eventName, request.body, {
          deliveryId,
          payloadHash: verification.payloadHash,
        });
        if (!envelope)
          return reply.code(400).send({ error: "invalid_webhook_payload" });
        diagnosticContext = processingDiagnosticContext(
          deliveryId,
          envelope.eventName,
          envelope.eventName === "push" ? "push" : envelope.payload.action,
        );
        return reply.send(
          await dependencies.processor.process(envelope, verification),
        );
      }

      if (eventName === "github_app_authorization") {
        const parsedAppAuthorizationPayload =
          githubAppAuthorizationWebhookPayloadSchema.safeParse(request.body);
        if (!parsedAppAuthorizationPayload.success) {
          return reply.code(400).send({ error: "invalid_webhook_payload" });
        }
        diagnosticContext = processingDiagnosticContext(
          deliveryId,
          eventName,
          parsedAppAuthorizationPayload.data.action,
        );
        if (!dependencies.appAuthorizations) {
          return reply
            .code(202)
            .send({ processed: false, ignored: true, eventName });
        }

        const started = await dependencies.deliveries.tryStartProcessing({
          deliveryId,
          eventName,
          action: parsedAppAuthorizationPayload.data.action,
          ...(rawPayload
            ? { payloadHash: hashGitHubWebhookPayload(rawPayload) }
            : {}),
          normalizedEvent: {
            type: "github.app_authorization",
            version: 1,
            action: parsedAppAuthorizationPayload.data.action,
            senderId: String(parsedAppAuthorizationPayload.data.sender.id),
            senderLogin: parsedAppAuthorizationPayload.data.sender.login,
          },
        });
        if (!started) {
          return reply.send({ processed: false });
        }

        try {
          const result =
            await dependencies.appAuthorizations.handleGitHubAppAuthorizationWebhook(
              {
                deliveryId,
                eventName,
                payloadHash: hashGitHubWebhookPayload(rawPayload),
                payload: parsedAppAuthorizationPayload.data,
              },
            );
          await dependencies.deliveries.markProcessed(deliveryId);
          return reply.send(result);
        } catch (error) {
          await dependencies.deliveries.markFailed({
            deliveryId,
            errorSummary: safeGitHubWebhookFailureSummary(error),
          });
          throw error;
        }
      }

      if (eventName === "pull_request") {
        const parsedPullRequestPayload =
          githubPullRequestWebhookPayloadSchema.safeParse(request.body);
        if (!parsedPullRequestPayload.success) {
          return reply.code(400).send({ error: "invalid_webhook_payload" });
        }
        diagnosticContext = processingDiagnosticContext(
          deliveryId,
          eventName,
          parsedPullRequestPayload.data.action,
        );
        if (
          !dependencies.preAdmissionPullRequests &&
          !dependencies.pullRequests
        ) {
          return reply
            .code(202)
            .send({ processed: false, ignored: true, eventName });
        }

        const envelope = {
          deliveryId,
          eventName,
          payloadHash: hashGitHubWebhookPayload(rawPayload),
          payload: parsedPullRequestPayload.data,
        } as const;
        const preAdmissionResult = dependencies.preAdmissionPullRequests
          ? await dependencies.preAdmissionPullRequests.handleGitHubPullRequestWebhook(
              envelope,
            )
          : null;
        if (!dependencies.pullRequests) {
          return reply.send(preAdmissionResult);
        }

        const started = await dependencies.deliveries.tryStartProcessing({
          deliveryId,
          eventName,
          action: parsedPullRequestPayload.data.action,
          installationId: String(parsedPullRequestPayload.data.installation.id),
          ...(rawPayload
            ? { payloadHash: hashGitHubWebhookPayload(rawPayload) }
            : {}),
          normalizedEvent: {
            type: "github.pull_request",
            version: 1,
            action: parsedPullRequestPayload.data.action,
            installationId: String(
              parsedPullRequestPayload.data.installation.id,
            ),
            repositoryId: String(parsedPullRequestPayload.data.repository.id),
            repositoryFullName:
              parsedPullRequestPayload.data.repository.full_name,
            pullRequestNumber:
              parsedPullRequestPayload.data.pull_request.number,
            merged: parsedPullRequestPayload.data.pull_request.merged,
          },
        });
        if (!started) {
          return reply.send({ processed: false });
        }

        try {
          const result =
            await dependencies.pullRequests.handleGitHubPullRequestWebhook({
              ...envelope,
            });
          await dependencies.deliveries.markProcessed(deliveryId);
          return reply.send(result);
        } catch (error) {
          await dependencies.deliveries.markFailed({
            deliveryId,
            errorSummary: safeGitHubWebhookFailureSummary(error),
          });
          throw error;
        }
      }

      if (eventName === "push") {
        const parsedPushPayload = githubPushWebhookPayloadSchema.safeParse(
          request.body,
        );
        if (!parsedPushPayload.success) {
          return reply.code(400).send({ error: "invalid_webhook_payload" });
        }
        diagnosticContext = processingDiagnosticContext(
          deliveryId,
          eventName,
          "push",
        );
        if (!dependencies.pushes) {
          return reply
            .code(202)
            .send({ processed: false, ignored: true, eventName });
        }

        const started = await dependencies.deliveries.tryStartProcessing({
          deliveryId,
          eventName,
          action: "push",
          installationId: String(parsedPushPayload.data.installation.id),
          ...(rawPayload
            ? { payloadHash: hashGitHubWebhookPayload(rawPayload) }
            : {}),
          normalizedEvent: {
            type: "github.push",
            version: 1,
            installationId: String(parsedPushPayload.data.installation.id),
            repositoryId: String(parsedPushPayload.data.repository.id),
            repositoryFullName: parsedPushPayload.data.repository.full_name,
            ref: parsedPushPayload.data.ref,
            deleted: parsedPushPayload.data.deleted,
          },
        });
        if (!started) {
          return reply.send({ processed: false });
        }

        try {
          const result = await dependencies.pushes.handleGitHubPushWebhook({
            deliveryId,
            eventName,
            payloadHash: hashGitHubWebhookPayload(rawPayload),
            payload: parsedPushPayload.data,
          });
          await dependencies.deliveries.markProcessed(deliveryId);
          return reply.send(result);
        } catch (error) {
          await dependencies.deliveries.markFailed({
            deliveryId,
            errorSummary: safeGitHubWebhookFailureSummary(error),
          });
          throw error;
        }
      }

      if (eventName === "repository") {
        const parsedRepositoryPayload =
          githubRepositoryWebhookPayloadSchema.safeParse(request.body);
        if (!parsedRepositoryPayload.success) {
          return reply.code(400).send({ error: "invalid_webhook_payload" });
        }
        diagnosticContext = processingDiagnosticContext(
          deliveryId,
          eventName,
          parsedRepositoryPayload.data.action,
        );
        if (!dependencies.repositories) {
          return reply
            .code(202)
            .send({ processed: false, ignored: true, eventName });
        }

        const started = await dependencies.deliveries.tryStartProcessing({
          deliveryId,
          eventName,
          action: parsedRepositoryPayload.data.action,
          installationId: String(parsedRepositoryPayload.data.installation.id),
          ...(rawPayload
            ? { payloadHash: hashGitHubWebhookPayload(rawPayload) }
            : {}),
          normalizedEvent: {
            type: "github.repository",
            version: 1,
            action: parsedRepositoryPayload.data.action,
            installationId: String(
              parsedRepositoryPayload.data.installation.id,
            ),
            repositoryId: String(parsedRepositoryPayload.data.repository.id),
            repositoryFullName:
              parsedRepositoryPayload.data.repository.full_name,
            defaultBranch:
              parsedRepositoryPayload.data.repository.default_branch ?? null,
            visibility: normalizeRepositoryWebhookVisibility(
              parsedRepositoryPayload.data.repository,
            ),
            archived: parsedRepositoryPayload.data.repository.archived,
          },
        });
        if (!started) {
          return reply.send({ processed: false });
        }

        try {
          const result =
            await dependencies.repositories.handleGitHubRepositoryWebhook({
              deliveryId,
              eventName,
              payloadHash: hashGitHubWebhookPayload(rawPayload),
              payload: parsedRepositoryPayload.data,
            });
          await dependencies.deliveries.markProcessed(deliveryId);
          return reply.send(result);
        } catch (error) {
          await dependencies.deliveries.markFailed({
            deliveryId,
            errorSummary: safeGitHubWebhookFailureSummary(error),
          });
          throw error;
        }
      }

      const parsedPayload = githubInstallationWebhookPayloadSchema.safeParse(
        request.body,
      );
      if (!parsedPayload.success) {
        return reply.code(400).send({ error: "invalid_webhook_payload" });
      }
      diagnosticContext = processingDiagnosticContext(
        deliveryId,
        eventName,
        parsedPayload.data.action,
      );

      const result = await handleGitHubInstallationWebhook(
        {
          deliveryId,
          eventName,
          payloadHash: hashGitHubWebhookPayload(rawPayload),
          payload: parsedPayload.data,
        },
        dependencies,
      );

      return reply.send(result);
    } catch (error) {
      // A caught error will no longer reach Fastify's onError hook. Record only
      // a bounded opaque failure event, never raw provider/tenant error text.
      notifyProcessingError(error, diagnosticContext);
      return reply
        .code(500)
        .send({ error: "github_webhook_processing_failed" });
    }
  });
}

function processingDiagnosticContext(
  deliveryId: string,
  eventName: string,
  action: string,
): GitHubWebhookProcessingDiagnosticContext {
  let context: GitHubWebhookProcessingDiagnosticContext = { phase: "process" };
  bestEffortDiagnostic(() => {
    context = Object.freeze({
      phase: "process",
      // Delivery headers are outside the signed body and can contain arbitrary text.
      deliveryHash: createHash("sha256").update(deliveryId).digest("hex"),
      eventName,
      action,
    });
  });
  return context;
}

function normalizeRepositoryWebhookVisibility(repository: {
  readonly visibility?: string | undefined;
  readonly private?: boolean | undefined;
}): "public" | "private" | "internal" {
  if (repository.visibility === "internal") return "internal";
  if (repository.private) return "private";
  return "public";
}
