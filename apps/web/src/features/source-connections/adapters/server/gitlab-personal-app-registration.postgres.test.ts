import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createPrismaClient,
  type PrismaClient,
} from "@reviewrouter/platform-db";
import { gitLabInstanceId } from "@reviewrouter/features-gitlab-integration";
import { createCentralSessionTestDatabase } from "../../../../../../../packages/features/auth/src/tests/central-session-postgres-fixture";
import { createGitLabAppRegistrationStore } from "./gitlab-personal-app-registration-store";
import { PrismaGitLabInstanceRegistry } from "./gitlab-instance-registry";
import { registerGitLabPersonalApp } from "../../application/register-gitlab-personal-app";

const adminUrl = process.env.AUTH_TEST_POSTGRES_ADMIN_URL;
describe.skipIf(!adminUrl)(
  "personal GitLab registration across PostgreSQL replicas",
  () => {
    let database: Awaited<ReturnType<typeof createCentralSessionTestDatabase>>;
    let replica: PrismaClient;
    const ownerUserId = `TEST-registration-${randomUUID()}`;
    beforeAll(async () => {
      vi.stubEnv("REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY", "k".repeat(32));
      database = await createCentralSessionTestDatabase(adminUrl!);
      const replicaUrl = new URL(adminUrl!);
      replicaUrl.pathname = `/${database.name}`;
      replica = createPrismaClient({
        databaseUrl: replicaUrl.href,
        poolMax: 2,
      });
      await database.sql.query(
        `CREATE TABLE "GitLabUserAuthorization" ("id" TEXT PRIMARY KEY, "sourceBaseUrl" TEXT NOT NULL); CREATE TABLE "GitLabConnectionIntent" ("id" TEXT PRIMARY KEY, "sourceBaseUrl" TEXT NOT NULL);`,
      );
      for (const name of [
        "000200_gitlab_instance_registry",
        "000204_gitlab_automatic_app_registration",
      ]) {
        await database.sql.query(
          await readFile(
            new URL(
              `../../../../../../../packages/platform/db/prisma/migrations/${name}/migration.sql`,
              import.meta.url,
            ),
            "utf8",
          ),
        );
      }
      await database.prisma.user.create({ data: { id: ownerUserId } });
    });
    afterAll(async () => {
      await replica?.$disconnect();
      await database?.close();
      vi.unstubAllEnvs();
    });
    const target = (suffix: string) => {
      const baseUrl = `https://${suffix}.example.test`;
      return { baseUrl, instanceId: gitLabInstanceId(baseUrl), ownerUserId };
    };
    it("only one of two independent replicas reserves and sends the external POST", async () => {
      const input = target("race");
      const stores = [database.prisma, replica].map((client) =>
        createGitLabAppRegistrationStore(client, input),
      );
      let posts = 0;
      const fetch: typeof globalThis.fetch = async (_url, init) => {
        const url = String(_url);
        if (url.endsWith("/version"))
          return Response.json({ version: "19.7.0-ee" });
        if (url.endsWith("/user")) return Response.json({ id: 42, bot: false });
        if (url.endsWith("/personal_access_tokens/self"))
          return Response.json({
            user_id: 42,
            active: true,
            revoked: false,
            scopes: ["api"],
            expires_at: "2099-01-01",
          });
        posts++;
        const form = init!.body as URLSearchParams;
        return Response.json(
          {
            application_id: "TEST-race-client",
            secret: "TEST-race-secret",
            application_name: form.get("name"),
            callback_url: form.get("redirect_uri"),
            confidential: true,
          },
          { status: 201 },
        );
      };
      const results = await Promise.all(
        stores.map((store) =>
          registerGitLabPersonalApp(
            {
              baseUrl: input.baseUrl,
              callbackUrl: "https://reviewrouter.example.test/callback",
              token: "TEST-temporary-pat",
              action: "create",
            },
            { store, fetch, assertEnabled: () => {} },
          ),
        ),
      );
      expect(posts).toBe(1);
      expect(results).toContain("saved");
      const saved = await database.prisma.gitLabInstanceApp.findMany({
        where: { instanceId: input.instanceId },
      });
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({
        autoRegistered: true,
        expectedExternalUserId: "42",
        isInstanceDefault: false,
      });
      expect(saved[0]!.encryptedClientSecret).not.toContain("TEST-race-secret");
      expect(await stores[1]!.reserve("42")).toEqual({ kind: "existing" });
    });
    it("a lost response survives replica restart and manual registration cannot replace it until exact reconciliation", async () => {
      const input = target("lost-response");
      const first = createGitLabAppRegistrationStore(database.prisma, input);
      const reservation = await first.reserve("42");
      if (reservation.kind !== "winner")
        throw new Error("test_reservation_expected");
      await first.mark(reservation.attemptId, "unknown");
      const restarted = createGitLabAppRegistrationStore(replica, input);
      expect(await restarted.reserve("42")).toEqual({ kind: "uncertain" });
      const registry = new PrismaGitLabInstanceRegistry(replica);
      const app = {
        ...input,
        clientId: "TEST-recovered-client",
        clientSecret: "TEST-recovered-secret",
      };
      await expect(registry.saveApp(app)).rejects.toThrow(
        "gitlab_instance_app_registration_unknown",
      );
      await restarted.recover(reservation.attemptId, app.clientId);
      await first.mark(reservation.attemptId, "failed");
      await expect(
        first.finish(reservation.attemptId, {
          clientId: "TEST-late-original",
          clientSecret: "TEST-original-secret",
        }),
      ).rejects.toThrow("registration_attempt_changed");
      expect(await restarted.reserve("42")).toEqual({ kind: "uncertain" });
      await expect(
        registry.saveApp({ ...app, clientId: "TEST-wrong-client" }),
      ).rejects.toThrow("gitlab_instance_app_registration_unknown");
      await registry.saveApp(app);
      expect(await restarted.readAttempt()).toMatchObject({
        status: "completed",
      });
      expect(
        await database.prisma.gitLabInstanceApp.findFirstOrThrow({
          where: { instanceId: input.instanceId },
        }),
      ).toMatchObject({
        clientId: app.clientId,
        autoRegistered: true,
        expectedExternalUserId: "42",
      });
      await expect(
        registry.saveApp({ ...app, clientId: "TEST-other-client" }),
      ).rejects.toThrow(
        "gitlab_instance_app_replacement_requires_confirmation",
      );
    });
  },
);
