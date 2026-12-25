import { dotComInstances } from "./test-support/gitlab-instances";
import { spawn } from "node:child_process";
import {
  constants,
  createHash,
  generateKeyPairSync,
  privateDecrypt,
  randomUUID,
} from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import Fastify from "fastify";
import { Client } from "pg";
import { describe, expect, it } from "vitest";
import { encryptServerToken } from "@reviewrouter/features-auth";
import { PrismaGitLabAutomationStore } from "@reviewrouter/features-auth/gitlab-connection";
import {
  DispatchDueReviewRequestedIntents,
  ReviewRequestedIntentService,
} from "@reviewrouter/features-review-executions";
import {
  GitLabInstallationGateway,
  renderGitLabProtectedReviewCiConfig,
} from "@reviewrouter/features-gitlab-integration";
import { PrismaReviewRequestedIntentStore } from "@reviewrouter/features-review-executions/composition";
import { createPrismaClient } from "@reviewrouter/platform-db";
import { PrismaGitLabWebhookInbox } from "../../api/src/gitlab/prisma-gitlab-webhook-inbox";
import { registerGitLabWebhookRoute } from "../../api/src/gitlab/gitlab-webhook-route";
import { GitLabAutomationCredentialLeases } from "./gitlab-automation-credential-leases";
import { GitLabReviewIngressScopes } from "./gitlab-review-ingress-scope";
import { GitLabReviewIngressAuthorityAdapter } from "./gitlab-review-ingress-authority";
import { GitLabReviewRequestIngress } from "./gitlab-review-request-ingress";
import { createGitLabReviewRequestIngressHandler } from "./gitlab-review-request-ingress-handler";
import { GitLabProtectedReviewConfigStore } from "./gitlab-protected-review-config-store";
import { GitLabReviewDispatchScope } from "./gitlab-review-dispatch-scope";
import { GitLabReviewDispatchAuthorityAdapter } from "./gitlab-review-dispatch-authority";
import { GitLabReviewRequestedDispatchGateway } from "./gitlab-review-requested-dispatch-gateway";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const enabled = process.env.GITLAB_INGRESS_LIVE === "1";
if (
  enabled &&
  (process.env.CI !== "true" ||
    process.env.CI_PROJECT_ID !== "90292267" ||
    !process.env.CI_COMMIT_REF_NAME?.startsWith("gitlab-live-ingress-"))
)
  throw new Error("disposable_gitlab_ingress_required");

describe.skipIf(!enabled)("real GitLab ingress through durable worker", () => {
  it("persists a real webhook and registers the current GitLab revision", async () => {
    const projectId = process.env.GITLAB_LIVE_INGRESS_PROJECT_ID;
    const binary = process.env.GITLAB_WEBHOOK_TUNNEL_BINARY;
    const adminUrl = process.env.GITLAB_LIVE_INGRESS_ADMIN_URL;
    const apiUrl = process.env.GITLAB_LIVE_INGRESS_API_URL;
    const workerUrl = process.env.GITLAB_LIVE_INGRESS_WORKER_URL;
    const branch = process.env.CI_COMMIT_REF_NAME;
    const jobToken = process.env.CI_JOB_TOKEN;
    const dispatchEnabled = process.env.GITLAB_INGRESS_DISPATCH_LIVE === "1";
    const runtimeImage =
      "ghcr.io/777genius/review-router-gitlab-runtime@sha256:5e34b61b2e6a995e17919f8cbd0229c4c9b46424bb13f48ac6c006ee9ea34b5b";
    if (
      !projectId ||
      !/^[1-9][0-9]*$/.test(projectId) ||
      !binary ||
      !adminUrl ||
      !apiUrl ||
      !workerUrl ||
      !branch ||
      !jobToken
    )
      throw new Error("disposable_gitlab_ingress_required");
    for (const [url, user] of [
      [adminUrl, "postgres"],
      [apiUrl, "reviewrouter_api"],
      [workerUrl, "reviewrouter_worker"],
    ] as const) {
      const parsed = new URL(url);
      if (
        parsed.hostname !== "postgres" ||
        parsed.pathname !== "/review_router_dimy" ||
        parsed.username !== user
      )
        throw new Error("disposable_gitlab_ingress_required");
    }
    const keys = generateKeyPairSync("rsa", {
      modulusLength: 4096,
      publicKeyEncoding: { type: "spki", format: "der" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    process.stdout.write(
      `GITLAB_INGRESS_TOKEN_READY ${JSON.stringify({ publicKey: keys.publicKey.toString("base64"), projectId, ...(dispatchEnabled ? { config: renderGitLabProtectedReviewCiConfig({ runtimeImage }) } : {}) })}\n`,
    );
    const file = `https://gitlab.com/api/v4/projects/90292267/repository/files/${encodeURIComponent("rr-ingress-token.enc")}/raw?ref=${encodeURIComponent(branch)}`;
    let ciphertext: string | undefined;
    const tokenDeadline = Date.now() + 360_000;
    while (Date.now() < tokenDeadline) {
      const response = await fetch(file, {
        headers: { "JOB-TOKEN": jobToken },
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) {
        ciphertext = await response.text();
        break;
      }
      if (response.status !== 404)
        throw new Error("disposable_gitlab_ingress_delivery_failed");
      await delay(1500);
    }
    if (!ciphertext) throw new Error("disposable_gitlab_ingress_token_missing");
    const credential = JSON.parse(
      privateDecrypt(
        {
          key: keys.privateKey,
          padding: constants.RSA_PKCS1_OAEP_PADDING,
          oaepHash: "sha256",
        },
        Buffer.from(ciphertext.trim(), "base64"),
      ).toString("utf8"),
    ) as { token: string; userId: string };
    if (
      typeof credential.token !== "string" ||
      !credential.token ||
      credential.token !== credential.token.trim() ||
      /[\r\n]/.test(credential.token) ||
      !/^[1-9][0-9]*$/.test(credential.userId)
    )
      throw new Error("disposable_gitlab_ingress_token_invalid");
    const provider = await fetch(
      `https://gitlab.com/api/v4/projects/${projectId}`,
      {
        headers: { Authorization: `Bearer ${credential.token}` },
        redirect: "error",
      },
    );
    const project = (await provider.json()) as {
      path_with_namespace?: string;
      visibility?: string;
      default_branch?: string;
    };
    if (
      !provider.ok ||
      !/^quantjumppro\/rr-live-ingress-[0-9]+$/.test(
        project.path_with_namespace ?? "",
      ) ||
      project.visibility !== "private" ||
      project.default_branch !== "main"
    )
      throw new Error("disposable_gitlab_ingress_project_invalid");
    if (dispatchEnabled) {
      const setup = await new GitLabInstallationGateway({
        token: credential.token,
        tokenAuthMode: "bearer",
        instance: gitLabDotCom(),
      }).prepareProtectedReviewSetup({
        projectId,
        fullName: project.path_with_namespace!,
        runtimeImage,
      });
      if (setup.changed)
        throw new Error("disposable_gitlab_ingress_setup_unmerged");
    }
    const secretEnv = {
      REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "synthetic-webhook-key-".repeat(3),
    };
    const admin = new Client({ connectionString: adminUrl });
    const apiPrisma = createPrismaClient({ databaseUrl: apiUrl, poolMax: 2 });
    const worker = createPrismaClient({ databaseUrl: workerUrl, poolMax: 4 });
    await admin.connect();
    const app = Fastify();
    let tunnel: ReturnType<typeof spawn> | undefined;
    try {
      await admin.query("BEGIN");
      await admin.query(
        `UPDATE "WorkspaceMember" SET role='admin' WHERE id='scope-member'`,
      );
      await admin.query(
        `UPDATE "GitLabInstallation" SET "namespacePath"=$1, status='active' WHERE id='scope-installation'`,
        [project.path_with_namespace],
      );
      await admin.query(
        `UPDATE "ScmRepositoryIdentity" SET "externalRepositoryId"=$1 WHERE "scmRepositoryIdentityId"='scope-identity'`,
        [projectId],
      );
      await admin.query(
        `UPDATE "RepositoryConnection" SET "externalRepositoryId"=$1, "fullName"=$2, selected=true, archived=false WHERE id='scope-repository'`,
        [projectId, project.path_with_namespace],
      );
      await admin.query(
        `UPDATE "GitLabProjectProvisioning" SET "projectId"=$1, phase='completed', "authorizationRevision"=1 WHERE "authorizationId"='scope-auth'`,
        [projectId],
      );
      await admin.query(
        `UPDATE "GitLabUserAuthorization" SET status='active', scope='api', revision=1, "clientId"='client', "externalUserId"=$1, "encryptedAccessToken"=$2, "encryptedRefreshToken"=$3, "accessTokenExpiresAt"=clock_timestamp()+interval '1 hour', "refreshAttemptId"=NULL, "refreshDeadline"=NULL WHERE id='scope-auth'`,
        [
          credential.userId,
          encryptServerToken(credential.token, secretEnv),
          encryptServerToken("unused-disposable-refresh", secretEnv),
        ],
      );
      await admin.query(
        `INSERT INTO "ReviewSchedulingPause" ("workspaceId","scopeKey",paused) VALUES ('scope-workspace','workspace',false) ON CONFLICT ("workspaceId","scopeKey") DO UPDATE SET paused=false`,
      );
      await admin.query(
        `INSERT INTO "ReviewMutationAuthority" ("scmRepositoryIdentityId","laneKind",mode,"initializedAt") VALUES ('scope-identity','hosted_reviewrouter_app','v2_active',clock_timestamp()) ON CONFLICT ("scmRepositoryIdentityId","laneKind") DO UPDATE SET mode='v2_active'`,
      );
      await admin.query(
        `DELETE FROM "ReviewRequestedIntent" WHERE "workspaceId"='scope-workspace'`,
      );
      await admin.query("COMMIT");
      await registerGitLabWebhookRoute(app, {
        instanceBaseUrls: async () => [],
        inbox: new PrismaGitLabWebhookInbox(apiPrisma),
        env: secretEnv,
        now: () => new Date(),
      });
      await app.listen({ host: "127.0.0.1", port: 0 });
      const address = app.server.address();
      if (!address || typeof address === "string")
        throw new Error("webhook_listener_unavailable");
      tunnel = spawn(
        binary,
        ["tunnel", "--url", `http://127.0.0.1:${address.port}`],
        { stdio: ["ignore", "ignore", "pipe"], env: { PATH: "/usr/bin:/bin" } },
      );
      let logs = "";
      tunnel.stderr?.on("data", (chunk: Buffer) => {
        logs = (logs + chunk.toString("utf8")).slice(-20_000);
      });
      let origin: string | undefined;
      const startup = Date.now() + 90_000;
      while (Date.now() < startup && !origin) {
        if (tunnel.exitCode !== null) throw new Error("webhook_tunnel_failed");
        origin = logs.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
        if (!origin) await delay(500);
      }
      if (!origin) throw new Error("webhook_tunnel_timeout");
      process.stdout.write(
        `GITLAB_INGRESS_WEBHOOK_READY ${JSON.stringify({ origin, projectId })}\n`,
      );
      const deadline = Date.now() + 300_000;
      let event = await worker.outboxEvent.findFirst({
        where: {
          type: "gitlab.merge_request.review_request_ingress",
          aggregateId: `gitlab-project:${projectId}`,
        },
      });
      while (Date.now() < deadline && !event) {
        await delay(500);
        event = await worker.outboxEvent.findFirst({
          where: {
            type: "gitlab.merge_request.review_request_ingress",
            aggregateId: `gitlab-project:${projectId}`,
          },
        });
      }
      if (!event) throw new Error("gitlab_ingress_webhook_missing");
      const store = new PrismaReviewRequestedIntentStore(worker);
      const leases = new GitLabAutomationCredentialLeases(
        new PrismaGitLabAutomationStore(worker, secretEnv),
        dotComInstances({
          configuration: {
            sourceBaseUrl: "https://gitlab.com",
            clientId: "client",
            callbackUrl: "https://gitlab.com/api/connections/gitlab/callback",
          },
          oauth: {
            refresh: async () => {
              throw new Error("unexpected_disposable_refresh");
            },
          },
        }),
      );
      const ingress = new GitLabReviewRequestIngress({
        authority: new GitLabReviewIngressAuthorityAdapter(
          new GitLabReviewIngressScopes(worker, "client"),
          leases,
        ),
        intents: new ReviewRequestedIntentService(store, store),
        reviewDrafts: async () => false,
        digestUtf8: async (value) =>
          createHash("sha256").update(value).digest("hex"),
        now: () => new Date(),
        readyQuietPeriodMs: 15_000,
        draftQuietPeriodMs: 45_000,
        retentionMs: 86_400_000,
      });
      await createGitLabReviewRequestIngressHandler(ingress).handle(event);
      const intent = await worker.reviewRequestedIntent.findFirst({
        where: {
          workspaceId: "scope-workspace",
          repositoryConnectionId: "scope-repository",
          state: "pending_dispatch",
        },
      });
      const hint = (
        event.payload as {
          hint: { expectedHeadSha: string; mergeRequestIid: number };
        }
      ).hint;
      expect(intent).toMatchObject({
        headSha: hint.expectedHeadSha,
        pullRequestNumber: hint.mergeRequestIid,
        scmRepositoryIdentityId: "scope-identity",
      });
      expect(intent?.baseSha).toMatch(/^[a-f0-9]{40}$/);
      expect(intent?.mergeBaseSha).toMatch(/^[a-f0-9]{40}$/);
      if (dispatchEnabled) {
        if (!intent)
          throw new Error("disposable_gitlab_dispatch_intent_missing");
        await delay(
          Math.max(0, intent.notBefore.getTime() - Date.now()) + 1000,
        );
        const gateway = new GitLabReviewRequestedDispatchGateway(
          new GitLabReviewDispatchAuthorityAdapter(
            new GitLabReviewDispatchScope(worker, "client"),
            leases,
          ),
          new GitLabProtectedReviewConfigStore(worker),
          {
            current: runtimeImage,
            supported: new Set([runtimeImage]),
            selfManaged: new Set<string>(),
          },
        );
        const digest = {
          digestUtf8: async (value: string) =>
            createHash("sha256").update(value).digest("hex"),
        };
        const dispatcher = new DispatchDueReviewRequestedIntents(
          store,
          store,
          gateway,
          { now: () => new Date() },
          {
            nextClaimId: () => `review-request-dispatch-${randomUUID()}`,
            nextRequestId: () => `review-request-${randomUUID()}`,
          },
          digest,
          undefined,
          (current, signal) =>
            gateway.canDispatchNonDraft({ intent: current, signal }),
        );
        const result = await dispatcher.execute({
          ownerIdHash: "a".repeat(64),
          limit: 1,
        });
        if (result.dispatched !== 1) {
          const current = await store.findByRequestId(intent.requestId);
          if (
            current?.state === "dispatching" &&
            current.claim &&
            current.submissionStartedAt === null
          )
            await gateway.prepare({ intent: current });
          throw new Error(
            `disposable_gitlab_dispatch_failed:${JSON.stringify(result)}`,
          );
        }
        const dispatched = await worker.reviewRequestedIntent.findUniqueOrThrow(
          { where: { requestId: intent.requestId } },
        );
        expect(dispatched.sourceRunId).toMatch(/^[1-9][0-9]*$/);
        expect(dispatched.sourceRunAttempt).toMatch(/^[1-9][0-9]*$/);
      }
    } finally {
      tunnel?.kill("SIGTERM");
      await app.close();
      await apiPrisma.$disconnect();
      await worker.$disconnect();
      await admin.end();
    }
  }, 840_000);
});
