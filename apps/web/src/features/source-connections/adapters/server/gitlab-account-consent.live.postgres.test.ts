import { generateKeyPairSync, privateDecrypt, constants } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  beginGitLabConnection,
  completeGitLabConnection,
  disconnectGitLabConnection,
  OpenIdGitLabConnectionOAuth,
  PrismaGitLabConnectionStore,
  withGitLabConnection,
} from "@reviewrouter/features-auth/gitlab-connection";
import {
  GitLabInstallationGateway,
  discoverGitLabAccountProjects,
} from "@reviewrouter/features-gitlab-integration";
import { createConnectionTestDatabase } from "../../../../../../../packages/features/auth/src/tests/github-connection-postgres-fixture";
import { connectionTestEnvironment } from "../../../../../../../packages/features/auth/src/tests/github-connection-oauth-fixture";
import { qualifyLiveGitLabRepositorySync } from "./gitlab-live-sync.fixture";
import { qualifyLiveGitLabInstallation } from "./gitlab-live-install.fixture";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const enabled = process.env.GITLAB_PRODUCT_CONSENT_LIVE === "1";
const adminUrl = process.env.AUTH_TEST_POSTGRES_ADMIN_URL;
const clientId = process.env.GITLAB_LIVE_CLIENT_ID;
const branch = process.env.CI_COMMIT_REF_NAME;
if (
  enabled &&
  (process.env.CI !== "true" ||
    process.env.CI_PROJECT_ID !== "90292267" ||
    !adminUrl ||
    !clientId ||
    !branch?.startsWith("gitlab-product-consent-"))
)
  throw new Error("disposable_gitlab_product_consent_required");

describe.skipIf(!enabled)(
  "GitLab product consent and repository catalogue",
  () => {
    it("uses the real one-use consent store, refreshes OAuth, lists projects and disconnects", async () => {
      const database = await createConnectionTestDatabase(adminUrl!);
      const configuration = {
        sourceBaseUrl: "https://gitlab.com" as const,
        clientId: clientId!,
        callbackUrl: "https://gitlab.com/api/connections/gitlab/callback",
      };
      const store = new PrismaGitLabConnectionStore(
        database.prisma,
        connectionTestEnvironment,
      );
      const keys = generateKeyPairSync("rsa", {
        modulusLength: 4096,
        publicKeyEncoding: { type: "spki", format: "der" },
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
      });
      let accessToken: string | undefined;
      let clientSecret: string | undefined;
      try {
        for (const name of [
          "000176_gitlab_account_connection",
          "000177_gitlab_setup_consent",
          "000178_gitlab_publisher_rotation",
        ])
          await database.sql.query(
            await readFile(
              `packages/platform/db/prisma/migrations/${name}/migration.sql`,
              "utf8",
            ),
          );
        // Issue a longer-lived fixture session; production session facts
        // remain immutable throughout the browser round trip.
        const actor = await database.owner({ sessionLifetimeMs: 10 * 60_000 });
        const principals = { read: async () => actor };
        const initial = {
          configuration,
          store,
          principals,
          oauth: new OpenIdGitLabConnectionOAuth(
            configuration,
            "temporary-placeholder",
          ),
        };
        const authorizationUrl = await beginGitLabConnection(
          null,
          initial,
          "api",
        );
        const state = new URL(authorizationUrl).searchParams.get("state");
        if (!state) throw new Error("gitlab_live_consent_state_missing");
        // Public material only. The browser encrypts the one-use code and app
        // secret to this job's ephemeral key before writing a temporary file.
        process.stdout.write(
          `GITLAB_PRODUCT_CONSENT_READY ${JSON.stringify({ authorizationUrl, publicKey: keys.publicKey.toString("base64") })}\n`,
        );
        const path = `https://gitlab.com/api/v4/projects/90292267/repository/files/${encodeURIComponent("rr-consent-cipher.txt")}/raw?ref=${encodeURIComponent(branch!)}`;
        let ciphertext: string | undefined;
        const deadline = Date.now() + 360_000;
        while (Date.now() < deadline) {
          const response = await fetch(path, {
            headers: { "JOB-TOKEN": process.env.CI_JOB_TOKEN! },
            redirect: "error",
            signal: AbortSignal.timeout(10_000),
          });
          if (response.ok) {
            ciphertext = (await response.text()).trim();
            break;
          }
          if (response.status !== 404)
            throw new Error("gitlab_live_consent_delivery_unavailable");
          await new Promise((resolve) => setTimeout(resolve, 2_000));
        }
        if (!ciphertext || ciphertext.length > 1024)
          throw new Error("gitlab_live_consent_delivery_timeout");
        const decoded: unknown = JSON.parse(
          privateDecrypt(
            {
              key: keys.privateKey,
              padding: constants.RSA_PKCS1_OAEP_PADDING,
              oaepHash: "sha256",
            },
            Buffer.from(ciphertext, "base64"),
          ).toString("utf8"),
        );
        if (
          !decoded ||
          typeof decoded !== "object" ||
          !("code" in decoded) ||
          typeof decoded.code !== "string" ||
          !("clientSecret" in decoded) ||
          typeof decoded.clientSecret !== "string"
        )
          throw new Error("gitlab_live_consent_delivery_invalid");
        clientSecret = decoded.clientSecret;
        const oauth = new OpenIdGitLabConnectionOAuth(
          configuration,
          clientSecret,
        );
        const dependencies = { configuration, store, principals, oauth };
        expect(
          await completeGitLabConnection(
            { state, result: { kind: "code", code: decoded.code } },
            dependencies,
          ),
        ).toEqual({ outcome: "connected" });
        await expect(
          completeGitLabConnection(
            { state, result: { kind: "code", code: decoded.code } },
            dependencies,
          ),
        ).rejects.toThrow("gitlab_connection_intent_unavailable");
        const status = await store.read(actor.userId, configuration);
        expect(status).toMatchObject({ state: "connected", scope: "api" });
        const discover = () =>
          withGitLabConnection(dependencies, async (lease) => {
            accessToken = lease.accessToken;
            const gateway = new GitLabInstallationGateway({
              token: lease.accessToken,
              tokenAuthMode: "bearer",
              instance: gitLabDotCom(),
            });
            const catalogue = await discoverGitLabAccountProjects(
              { search: "rr-custody-ci-1797247056162" },
              { accountProjects: gateway },
            );
            const selected = await gateway.resolveSelectedAccountProject({
              projectId: "90292267",
              externalUserId: lease.externalUserId,
            });
            expect(selected.projectId).toBe("90292267");
            return catalogue;
          });
        expect(
          (await discover()).repositories.some(
            (project) => project.externalRepositoryId === "90292267",
          ),
        ).toBe(true);
        const before =
          await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
            where: {
              userId_sourceBaseUrl: {
                userId: actor.userId,
                sourceBaseUrl: "https://gitlab.com",
              },
            },
          });
        expect(before.encryptedAccessToken).not.toContain(accessToken);
        await database.prisma.gitLabUserAuthorization.update({
          where: { id: before.id },
          data: { accessTokenExpiresAt: new Date(0) },
        });
        expect(
          (await discover()).repositories.some(
            (project) => project.externalRepositoryId === "90292267",
          ),
        ).toBe(true);
        const refreshed = await store.read(actor.userId, configuration);
        expect(refreshed.state).toBe("connected");
        expect(refreshed.revision).toBeGreaterThan(before.revision);
        if (
          process.env.GITLAB_LIVE_SYNC_WORKER_URL ||
          process.env.GITLAB_LIVE_SYNC_ADMIN_URL
        )
          await withGitLabConnection(
            dependencies,
            async (lease, assertCurrent) =>
              qualifyLiveGitLabRepositorySync({
                lease,
                assertCurrent,
                oauth,
                configuration,
                env: connectionTestEnvironment,
              }),
          );
        if (process.env.GITLAB_LIVE_INSTALL_PROJECT_ID)
          await withGitLabConnection(
            dependencies,
            async (lease, assertCurrent) =>
              qualifyLiveGitLabInstallation({
                lease,
                assertCurrent,
                clientId: configuration.clientId,
                env: connectionTestEnvironment,
              }),
          );
        await disconnectGitLabConnection(refreshed.revision, dependencies);
        const revoked =
          await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
            where: { id: before.id },
          });
        expect(revoked.encryptedAccessToken).toBeNull();
        expect(revoked.encryptedRefreshToken).toBeNull();
        await expect(discover()).rejects.toThrow(
          "gitlab_connection_reconnect_required",
        );
      } finally {
        if (accessToken && clientSecret)
          await fetch("https://gitlab.com/oauth/revoke", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_id: clientId!,
              client_secret: clientSecret,
              token: accessToken,
            }),
          }).catch(() => undefined);
        await database.close();
      }
    }, 420_000);
  },
);
