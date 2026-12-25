import { dotComInstances } from "./test-support/gitlab-instances";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  decryptGitLabPublisherCredential,
  encryptGitLabPublisherCredential,
  encryptServerToken,
} from "@reviewrouter/features-auth";
import {
  OpenIdGitLabConnectionOAuth,
  PrismaGitLabAutomationStore,
} from "@reviewrouter/features-auth/gitlab-connection";
import { GitLabProjectServiceAccounts } from "@reviewrouter/features-gitlab-integration";
import { createPrismaClient } from "@reviewrouter/platform-db";
import { GitLabAutomationCredentialLeases } from "./gitlab-automation-credential-leases";
import { GitLabPublisherRotationSweep } from "./gitlab-publisher-rotation";
import { PrismaGitLabPublisherRotationStore } from "./gitlab-publisher-rotation-store";
import { GitLabReviewIngressScopes } from "./gitlab-review-ingress-scope";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const bundleText = process.env.GITLAB_ROTATION_LIVE_OAUTH_BUNDLE;
const workerUrl = process.env.GITLAB_ROTATION_TEST_WORKER_URL;
const adminUrl = process.env.GITLAB_ROTATION_TEST_ADMIN_URL;
if (bundleText) {
  if (!workerUrl || !adminUrl || process.env.CI !== "true")
    throw new Error("disposable_gitlab_live_rotation_required");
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
    throw new Error("disposable_gitlab_live_rotation_required");
}
const env = {
  REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY:
    "synthetic-test-encryption-secret-at-least-32",
};
const projectId = "90292267";
const projectPath = "quantjumppro/rr-custody-ci-1797247056162";
const provisioningId = "147f7ae7-4166-4244-9dcc-3306d1e77f76";

describe.skipIf(!bundleText)("real GitLab publisher rotation", () => {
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
  it("renews an expired real project service-account token under the restricted worker role", async () => {
    const bundle = JSON.parse(
      Buffer.from(bundleText!, "base64").toString("utf8"),
    ) as {
      clientId: string;
      clientSecret: string;
      callbackUrl: string;
      code: string;
      state: string;
      verifier: string;
    };
    const configuration = {
      sourceBaseUrl: "https://gitlab.com" as const,
      clientId: bundle.clientId,
      callbackUrl: bundle.callbackUrl,
    };
    const oauth = new OpenIdGitLabConnectionOAuth(
      configuration,
      bundle.clientSecret,
    );
    const grant = await oauth.exchange({
      code: bundle.code,
      state: bundle.state,
      claim: {
        scope: "api",
        configuration,
        state: bundle.state,
        verifier: bundle.verifier,
      },
    });
    const api = `https://gitlab.com/api/v4/projects/${projectId}`;
    const headers = {
      Authorization: `Bearer ${grant.accessToken}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    };
    const accounts = new GitLabProjectServiceAccounts(
      grant.accessToken,
      gitLabDotCom(),
    );
    const names = ["REVIEWROUTER_API_URL", "REVIEWROUTER_ID_TOKEN_AUDIENCE"];
    const created: string[] = [];
    let accountId: string | undefined;
    try {
      for (const key of names) {
        const existing = await fetch(`${api}/variables/${key}`, {
          headers,
          redirect: "error",
        });
        if (existing.status !== 404)
          throw new Error("disposable_gitlab_variable_conflict");
      }
      const account = await accounts.createAccount({
        projectId,
        username: `reviewrouter_${randomUUID().replaceAll("-", "")}`,
      });
      accountId = account.accountId;
      await accounts.addDeveloper({ projectId, accountId });
      for (const [key, value] of [
        [names[0]!, "https://api.example"],
        [names[1]!, "reviewrouter"],
      ] as const) {
        const response = await fetch(`${api}/variables`, {
          method: "POST",
          headers,
          redirect: "error",
          body: JSON.stringify({
            key,
            value,
            raw: true,
            masked: false,
            protected: false,
            variable_type: "env_var",
            environment_scope: "*",
          }),
        });
        if (response.status !== 201)
          throw new Error("disposable_gitlab_variable_create_failed");
        created.push(key);
      }
      // GitLab accepts today's UTC date and immediately treats the token as expired.
      const expiryDate = new Date().toISOString().slice(0, 10);
      const expiredResponse = await fetch(
        `${api}/service_accounts/${accountId}/personal_access_tokens`,
        {
          method: "POST",
          headers,
          redirect: "error",
          body: JSON.stringify({
            name: "ReviewRouter live expiry fixture",
            scopes: ["api"],
            expires_at: expiryDate,
          }),
        },
      );
      if (expiredResponse.status !== 201)
        throw new Error("disposable_gitlab_expired_token_create_failed");
      const expired = (await expiredResponse.json()) as {
        id: number;
        token: string;
        user_id: number;
        active: boolean;
        revoked: boolean;
        expires_at: string;
      };
      if (
        !Number.isSafeInteger(expired.id) ||
        !expired.token ||
        String(expired.user_id) !== accountId ||
        expired.active ||
        expired.revoked ||
        expired.expires_at !== expiryDate
      )
        throw new Error("disposable_gitlab_expired_token_invalid");
      const identity = {
        provisioningId,
        projectId,
        accountId,
        tokenId: String(expired.id),
        expiresAt: new Date(`${expiryDate}T00:00:00Z`),
      };
      await admin.query("BEGIN");
      try {
        await admin.query(
          `UPDATE "ScmRepositoryIdentity" SET "externalRepositoryId"=$1 WHERE "scmRepositoryIdentityId"='scope-identity'`,
          [projectId],
        );
        await admin.query(
          `UPDATE "RepositoryConnection" SET "externalRepositoryId"=$1, "fullName"=$2 WHERE id='scope-repository'`,
          [projectId, projectPath],
        );
        await admin.query(
          `UPDATE "GitLabProjectProvisioning" SET "projectId"=$1, "accountId"=$2, "tokenId"=$3 WHERE id=$4`,
          [projectId, accountId, identity.tokenId, provisioningId],
        );
        await admin.query(
          `UPDATE "GitLabProjectPublisherCredential" SET "accountId"=$1, "tokenId"=$2, ciphertext=$3, "expiresAt"=$4 WHERE "provisioningId"=$5`,
          [
            accountId,
            identity.tokenId,
            encryptGitLabPublisherCredential(identity, expired.token, env),
            identity.expiresAt,
            provisioningId,
          ],
        );
        await admin.query(
          `UPDATE "GitLabUserAuthorization" SET "clientId"=$1, "externalUserId"=$2, "encryptedAccessToken"=$3, "encryptedRefreshToken"=$4, "accessTokenExpiresAt"=$5 WHERE id='scope-auth'`,
          [
            bundle.clientId,
            grant.externalUserId,
            encryptServerToken(grant.accessToken, env),
            encryptServerToken(grant.refreshToken, env),
            grant.accessTokenExpiresAt,
          ],
        );
        await admin.query("COMMIT");
      } catch (error) {
        await admin.query("ROLLBACK");
        throw error;
      }
      const leases = new GitLabAutomationCredentialLeases(
        new PrismaGitLabAutomationStore(prisma, env),
        dotComInstances({ configuration: configuration, oauth: oauth }),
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
        now: () => new Date(),
      });
      expect(await sweep.run(10)).toEqual({
        scanned: 1,
        rotated: 1,
        failed: 0,
      });
      const result = await admin.query(
        `SELECT p.phase, p."tokenId", c.ciphertext, c."expiresAt" FROM "GitLabProjectProvisioning" p JOIN "GitLabProjectPublisherCredential" c ON c."provisioningId"=p.id WHERE p.id=$1`,
        [provisioningId],
      );
      if (
        result.rows.length !== 1 ||
        result.rows[0].phase !== "completed" ||
        result.rows[0].tokenId === identity.tokenId
      )
        throw new Error("disposable_gitlab_rotation_not_completed");
      const newToken = decryptGitLabPublisherCredential(
        {
          ...identity,
          tokenId: result.rows[0].tokenId,
          expiresAt: result.rows[0].expiresAt,
        },
        result.rows[0].ciphertext,
        env,
      );
      const self = await fetch(
        "https://gitlab.com/api/v4/personal_access_tokens/self",
        { headers: { "PRIVATE-TOKEN": newToken }, redirect: "error" },
      );
      const selfData = (await self.json()) as {
        id: number;
        user_id: number;
        active: boolean;
        revoked: boolean;
      };
      if (
        !self.ok ||
        String(selfData.id) !== result.rows[0].tokenId ||
        String(selfData.user_id) !== accountId ||
        !selfData.active ||
        selfData.revoked
      )
        throw new Error("disposable_gitlab_replacement_not_active");
      const oldList = await fetch(
        `${api}/service_accounts/${accountId}/personal_access_tokens?state=inactive&per_page=100&page=1`,
        { headers, redirect: "error" },
      );
      const oldRows = (await oldList.json()) as Array<{
        id: number;
        revoked: boolean;
      }>;
      if (
        !oldList.ok ||
        !Array.isArray(oldRows) ||
        !oldRows.some((row) => row.id === expired.id && row.revoked)
      )
        throw new Error("disposable_gitlab_old_token_not_revoked");
    } finally {
      for (const key of created)
        await fetch(`${api}/variables/${key}`, {
          method: "DELETE",
          headers,
          redirect: "error",
        }).catch(() => undefined);
      if (accountId)
        await fetch(`${api}/service_accounts/${accountId}`, {
          method: "DELETE",
          headers,
          redirect: "error",
        }).catch(() => undefined);
      const restoreFixtureRows = async (): Promise<void> => {
        await admin.query("BEGIN");
        try {
          await admin.query(
            `UPDATE "GitLabProjectProvisioning" SET phase='completed', "projectId"='7654321', "accountId"='57', "tokenId"='88', "rotationAttemptId"=NULL, "replacementTokenId"=NULL WHERE id=$1`,
            [provisioningId],
          );
          await admin.query(
            `UPDATE "GitLabProjectPublisherCredential" SET "accountId"='57', "tokenId"='88', ciphertext='synthetic-fixture-ciphertext', "expiresAt"=clock_timestamp()+interval '1 hour' WHERE "provisioningId"=$1`,
            [provisioningId],
          );
          await admin.query(
            `UPDATE "RepositoryConnection" SET "externalRepositoryId"='7654321', "fullName"='scope/project' WHERE id='scope-repository'`,
          );
          await admin.query(
            `UPDATE "ScmRepositoryIdentity" SET "externalRepositoryId"='7654321' WHERE "scmRepositoryIdentityId"='scope-identity'`,
          );
          await admin.query(
            `UPDATE "GitLabUserAuthorization" SET "clientId"='client', "externalUserId"='987654', "encryptedAccessToken"='fixture', "encryptedRefreshToken"='fixture', "accessTokenExpiresAt"=clock_timestamp()+interval '1 hour' WHERE id='scope-auth'`,
          );
          await admin.query("COMMIT");
        } catch (error) {
          await admin.query("ROLLBACK");
          throw error;
        }
      };
      await restoreFixtureRows();
      await fetch("https://gitlab.com/oauth/revoke", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: bundle.clientId,
          client_secret: bundle.clientSecret,
          token: grant.accessToken,
        }),
      }).catch(() => undefined);
    }
  }, 120_000);
});
