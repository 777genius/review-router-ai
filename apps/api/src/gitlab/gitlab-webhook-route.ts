import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { verifyGitLabWebhookSecret } from "@reviewrouter/features-auth/gitlab-connection";
import {
  gitLabReviewRequestHint,
  gitLabReviewRequestIngressEventType,
  gitLabReviewRequestIngressEventVersion,
  gitLabWebhookInstanceId,
  type GitLabReviewRequestIngressPayload,
} from "@reviewrouter/features-gitlab-integration";
import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";

export type GitLabWebhookInbox = {
  /** Atomically bind the project to its active inventory and enqueue the hint. */
  enqueue(input: {
    projectId: string;
    sourceBaseUrl: string;
    payload: Omit<GitLabReviewRequestIngressPayload, "scmRepositoryIdentityId">;
    occurredAt: Date;
  }): Promise<void>;
};

export async function registerGitLabWebhookRoute(
  app: FastifyInstance,
  dependencies: {
    inbox: GitLabWebhookInbox;
    /** Instances that are connected and enabled, GitLab.com included. */
    instanceBaseUrls(): Promise<readonly string[]>;
    env: Readonly<Record<string, string | undefined>>;
    now(): Date;
  },
) {
  for (const path of [
    "/webhooks/gitlab/:projectId",
    "/webhooks/gitlab/i/:instanceId/:projectId",
  ])
    app.post<{ Params: { projectId: string; instanceId?: string } }>(
      path,
      {
        bodyLimit: 1024 * 1024,
        errorHandler(error, _request, reply) {
          return reply
            .code(
              error.statusCode && error.statusCode < 500
                ? error.statusCode
                : 500,
            )
            .send({ error: "gitlab_webhook_invalid" });
        },
      },
      async (request, reply) => {
        const { projectId, instanceId } = request.params;
        if (instanceId !== undefined && !/^[a-f0-9]{32}$/u.test(instanceId))
          return reply.code(400).send({ error: "gitlab_webhook_invalid" });
        if (
          !/^[1-9][0-9]{0,15}$/u.test(projectId) ||
          !Number.isSafeInteger(Number(projectId))
        )
          return reply.code(400).send({ error: "gitlab_webhook_invalid" });
        if (
          !verifyGitLabWebhookSecret({
            projectId,
            instanceId,
            provided: request.headers["x-gitlab-token"],
            env: dependencies.env,
          })
        )
          return reply.code(401).send({ error: "gitlab_webhook_unauthorized" });
        if (request.headers["x-gitlab-event"] !== "Merge Request Hook")
          return reply.code(202).send({ accepted: true });
        const deliveryId = request.headers["idempotency-key"];
        if (
          typeof deliveryId !== "string" ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu.test(
            deliveryId,
          )
        )
          return reply.code(400).send({ error: "gitlab_webhook_invalid" });
        const raw = request.body;
        const project =
          raw && typeof raw === "object" && !Array.isArray(raw)
            ? (raw as Record<string, unknown>).project
            : null;
        if (
          !project ||
          typeof project !== "object" ||
          Array.isArray(project) ||
          String((project as Record<string, unknown>).id) !== projectId
        )
          return reply.code(400).send({ error: "gitlab_webhook_invalid" });
        let hint: ReturnType<typeof gitLabReviewRequestHint>;
        try {
          hint = gitLabReviewRequestHint(request.body);
        } catch {
          return reply.code(400).send({ error: "gitlab_webhook_invalid" });
        }
        if (!hint) return reply.code(202).send({ accepted: true });
        if (hint.projectId !== projectId)
          return reply.code(400).send({ error: "gitlab_webhook_invalid" });
        try {
          // The secret already binds the instance; the registry says whether it
          // is still enabled.
          const sourceBaseUrl =
            instanceId === undefined
              ? gitLabDotComBaseUrl
              : (await dependencies.instanceBaseUrls()).find(
                  (url) => gitLabWebhookInstanceId(url) === instanceId,
                );
          if (!sourceBaseUrl)
            return reply.code(404).send({ error: "gitlab_webhook_invalid" });
          const deliveryScope =
            instanceId === undefined
              ? projectId
              : `${sourceBaseUrl}:${projectId}`;
          const deliveryIdentityHash = createHash("sha256")
            .update(
              `reviewrouter:gitlab:delivery:v1:${deliveryScope}:${deliveryId.toLowerCase()}`,
              "utf8",
            )
            .digest("hex");
          await dependencies.inbox.enqueue({
            projectId,
            sourceBaseUrl,
            payload: { protocolVersion: 1, deliveryIdentityHash, hint },
            occurredAt: dependencies.now(),
          });
          return reply.code(202).send({ accepted: true });
        } catch {
          return reply.code(503).send({ error: "gitlab_webhook_unavailable" });
        }
      },
    );
}

export {
  gitLabReviewRequestIngressEventType,
  gitLabReviewRequestIngressEventVersion,
};
