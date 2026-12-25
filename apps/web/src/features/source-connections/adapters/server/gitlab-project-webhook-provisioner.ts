import type { PrismaClient } from "@reviewrouter/platform-db";
import {
  deriveGitLabWebhookSecret,
  gitLabWebhookConfigurationDigest,
  gitLabWebhookPath,
} from "@reviewrouter/features-auth/gitlab-connection";
import {
  gitLabWebhookInstanceId,
  GitLabProjectReviewWebhook,
} from "@reviewrouter/features-gitlab-integration";

/** Serialize list/create/update for one project, including uncertain responses. */
export class PrismaGitLabProjectWebhookProvisioner {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly gateway: Pick<GitLabProjectReviewWebhook, "ensure">,
    private readonly env: Readonly<
      Record<string, string | undefined>
    > = process.env,
  ) {}

  async ensure(input: {
    projectId: string;
    sourceBaseUrl: string;
    apiBaseUrl: string;
    workspaceId: string;
    userId: string;
    authorizationId: string;
  }): Promise<void> {
    const api = new URL(input.apiBaseUrl);
    if (
      api.protocol !== "https:" ||
      api.username ||
      api.password ||
      api.search ||
      api.hash ||
      (api.pathname !== "" && api.pathname !== "/")
    )
      throw new Error("gitlab_webhook_setup_invalid");
    const instanceId = gitLabWebhookInstanceId(input.sourceBaseUrl);
    const url = new URL(
      gitLabWebhookPath(input.projectId, instanceId),
      api,
    ).toString();
    const secret = deriveGitLabWebhookSecret(
      input.projectId,
      this.env,
      instanceId,
    );
    const digest = gitLabWebhookConfigurationDigest(
      { ...input, instanceId },
      this.env,
    );
    await this.prisma.$transaction(
      async (tx) => {
        const scope = instanceId ? `${input.sourceBaseUrl}:` : "";
        const key = `reviewrouter:gitlab:webhook-install:v1:${scope}${input.projectId}`;
        const rows = await tx.$queryRaw<Array<{ locked: boolean }>>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) AS locked
      `;
        if (rows[0]?.locked !== true)
          throw new Error("gitlab_webhook_setup_busy");
        const cleared = await this.prisma.$executeRaw`
          UPDATE "GitLabProjectProvisioning" SET "webhookVerifiedAt" = NULL, "webhookConfigDigest" = NULL
          WHERE "sourceBaseUrl" = ${input.sourceBaseUrl} AND "projectId" = ${input.projectId} AND "workspaceId" = ${input.workspaceId}
            AND "userId" = ${input.userId} AND "authorizationId" = ${input.authorizationId} AND "phase" = 'completed'
        `;
        if (cleared !== 1) throw new Error("gitlab_webhook_setup_changed");
        await this.gateway.ensure({
          projectId: input.projectId,
          url,
          secret,
          signal: AbortSignal.timeout(55_000),
          beforeCreate: async () => {
            // Commit this on a separate connection before the provider POST. An
            // unknown result cannot be safely retried merely because list is empty.
            const changed = await this.prisma.$executeRaw`
            UPDATE "GitLabProjectProvisioning" SET "webhookCreatePending" = true
            WHERE "sourceBaseUrl" = ${input.sourceBaseUrl} AND "projectId" = ${input.projectId} AND "workspaceId" = ${input.workspaceId}
              AND "userId" = ${input.userId} AND "authorizationId" = ${input.authorizationId}
              AND "phase" = 'completed' AND NOT "webhookCreatePending"
          `;
            if (changed !== 1)
              throw new Error("gitlab_webhook_setup_repair_required");
          },
          afterEnsure: async () => {
            const changed = await this.prisma.$executeRaw`
            UPDATE "GitLabProjectProvisioning" SET "webhookCreatePending" = false,
              "webhookVerifiedAt" = clock_timestamp(), "webhookConfigDigest" = ${digest}
            WHERE "sourceBaseUrl" = ${input.sourceBaseUrl} AND "projectId" = ${input.projectId} AND "workspaceId" = ${input.workspaceId}
              AND "userId" = ${input.userId} AND "authorizationId" = ${input.authorizationId} AND "phase" = 'completed'
          `;
            if (changed !== 1) throw new Error("gitlab_webhook_setup_changed");
          },
        });
      },
      { timeout: 75_000, maxWait: 2_000 },
    );
  }
}
