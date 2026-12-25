import { dotComInstances } from "./test-support/gitlab-instances";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  decryptGitLabPublisherCredential,
  encryptGitLabPublisherCredential,
  encryptServerToken,
} from "@reviewrouter/features-auth";
import { PrismaGitLabAutomationStore } from "@reviewrouter/features-auth/gitlab-connection";
import { createPrismaClient } from "@reviewrouter/platform-db";
import { GitLabAutomationCredentialLeases } from "./gitlab-automation-credential-leases";
import { GitLabPublisherRotationSweep } from "./gitlab-publisher-rotation";
import { PrismaGitLabPublisherRotationStore } from "./gitlab-publisher-rotation-store";
import { GitLabReviewIngressScopes } from "./gitlab-review-ingress-scope";

const workerUrl = process.env.GITLAB_ROTATION_TEST_WORKER_URL;
const adminUrl = process.env.GITLAB_ROTATION_TEST_ADMIN_URL;
if (workerUrl || adminUrl) {
  if (!workerUrl || !adminUrl || process.env.CI !== "true")
    throw new Error("disposable_gitlab_rotation_database_required");
  const worker = new URL(workerUrl),
    admin = new URL(adminUrl);
  if (
    worker.hostname !== "postgres" ||
    admin.hostname !== "postgres" ||
    worker.pathname !== "/review_router_dimy" ||
    admin.pathname !== worker.pathname ||
    worker.username !== "reviewrouter_worker" ||
    admin.username !== "postgres"
  )
    throw new Error("disposable_gitlab_rotation_database_required");
}
const env = {
  REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY:
    "synthetic-test-encryption-secret-at-least-32",
};
const provisioningId = "147f7ae7-4166-4244-9dcc-3306d1e77f76";

describe.skipIf(!workerUrl || !adminUrl)(
  "automatic GitLab publisher rotation on PostgreSQL",
  () => {
    let admin: Client;
    let prisma: ReturnType<typeof createPrismaClient>;
    beforeAll(async () => {
      admin = new Client({ connectionString: adminUrl });
      prisma = createPrismaClient({ databaseUrl: workerUrl!, poolMax: 4 });
      await admin.connect();
    });
    afterAll(async () => {
      await prisma.$disconnect();
      await admin.end();
    });
    it("runs the real worker, OAuth lease, journal and encrypted custody under the worker role", async () => {
      const now = new Date();
      const oldExpiry = new Date(
        new Date(now.getTime() + 2 * 86_400_000).toISOString().slice(0, 10),
      );
      const newExpiryDate = new Date(now.getTime() + 30 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const oldIdentity = {
        provisioningId,
        projectId: "7654321",
        accountId: "57",
        tokenId: "88",
        expiresAt: oldExpiry,
      };
      const ciphertext = encryptGitLabPublisherCredential(
        oldIdentity,
        "old-bot-token",
        env,
      );
      await admin.query(
        `UPDATE "GitLabProjectPublisherCredential" SET ciphertext=$1, "expiresAt"=$2 WHERE "provisioningId"=$3`,
        [ciphertext, oldExpiry, provisioningId],
      );
      await admin.query(
        `UPDATE "GitLabUserAuthorization" SET "encryptedAccessToken"=$1, "encryptedRefreshToken"=$2, "accessTokenExpiresAt"=clock_timestamp()+interval '1 hour' WHERE id='scope-auth'`,
        [
          encryptServerToken("human-oauth", env),
          encryptServerToken("refresh-token", env),
        ],
      );
      const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
        const path = String(url);
        if (path.includes("/variables/REVIEWROUTER_GITLAB_"))
          return new Response(null, { status: 404 });
        if (path.includes("/variables/")) {
          const key = path.split("/").at(-1)!;
          return Response.json({
            key,
            value:
              key === "REVIEWROUTER_API_URL"
                ? "https://api.example"
                : "reviewrouter",
            environment_scope: "*",
            masked: false,
            protected: false,
            raw: true,
            variable_type: "env_var",
          });
        }
        if (path.endsWith("/members/all/57"))
          return Response.json({ id: 57, access_level: 30 });
        if (path.endsWith("/personal_access_tokens/self")) {
          const old =
            new Headers(init?.headers).get("private-token") === "old-bot-token";
          return Response.json({
            id: old ? 88 : 89,
            user_id: 57,
            active: true,
            revoked: false,
            scopes: ["api"],
            expires_at: old
              ? oldExpiry.toISOString().slice(0, 10)
              : newExpiryDate,
          });
        }
        if (
          path.endsWith("/service_accounts/57/personal_access_tokens") &&
          init?.method === "POST"
        )
          return Response.json({
            id: 89,
            user_id: 57,
            token: "new-bot-token",
            active: true,
            revoked: false,
            scopes: ["api"],
            expires_at: newExpiryDate,
          });
        if (
          path.endsWith("/service_accounts/57/personal_access_tokens/88") &&
          init?.method === "DELETE"
        )
          return new Response(null, { status: 204 });
        throw new Error("unexpected provider request");
      });
      try {
        const leases = new GitLabAutomationCredentialLeases(
          new PrismaGitLabAutomationStore(prisma, env),
          dotComInstances({
            configuration: {
              sourceBaseUrl: "https://gitlab.com",
              clientId: "client",
              callbackUrl:
                "https://example.com/api/connections/gitlab/callback",
            },
            oauth: { refresh: vi.fn() },
            fetch: fetchImpl,
          }),
        );
        const sweep = new GitLabPublisherRotationSweep({
          store: new PrismaGitLabPublisherRotationStore(
            prisma,
            dotComInstances(),
            env,
          ),
          scopes: new GitLabReviewIngressScopes(prisma, "client"),
          leases,
          apiBaseUrl: "https://api.example",
          audience: "reviewrouter",
          env,
          now: () => now,
        });
        await expect(sweep.run(10)).resolves.toEqual({
          scanned: 1,
          rotated: 1,
          failed: 0,
        });
        const result = await admin.query(
          `SELECT p.phase, p."tokenId", c.ciphertext, c."expiresAt" FROM "GitLabProjectProvisioning" p JOIN "GitLabProjectPublisherCredential" c ON c."provisioningId"=p.id WHERE p.id=$1`,
          [provisioningId],
        );
        expect(result.rows[0]).toMatchObject({
          phase: "completed",
          tokenId: "89",
        });
        expect(
          decryptGitLabPublisherCredential(
            {
              ...oldIdentity,
              tokenId: "89",
              expiresAt: result.rows[0].expiresAt,
            },
            result.rows[0].ciphertext,
            env,
          ),
        ).toBe("new-bot-token");
        expect(
          fetchImpl.mock.calls.some(
            ([url, init]) =>
              String(url).endsWith("/personal_access_tokens/88") &&
              init?.method === "DELETE",
          ),
        ).toBe(true);
      } finally {
        await admin.query(
          `UPDATE "GitLabProjectProvisioning" SET phase='completed', "tokenId"='88', "rotationAttemptId"=NULL, "replacementTokenId"=NULL WHERE id=$1`,
          [provisioningId],
        );
        await admin.query(
          `UPDATE "GitLabProjectPublisherCredential" SET "tokenId"='88', ciphertext='synthetic-fixture-ciphertext', "expiresAt"=clock_timestamp()+interval '1 hour' WHERE "provisioningId"=$1`,
          [provisioningId],
        );
        await admin.query(
          `UPDATE "GitLabUserAuthorization" SET "encryptedAccessToken"='fixture', "encryptedRefreshToken"='fixture', "accessTokenExpiresAt"=clock_timestamp()+interval '1 hour' WHERE id='scope-auth'`,
        );
      }
    });
  },
);
