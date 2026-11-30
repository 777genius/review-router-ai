import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { expect } from "vitest";
import { generators } from "openid-client";
import type {
  GitLabConnectionActor,
  GitLabConnectionGrant,
  GitLabConnectionPurpose,
  GitLabResumeContext,
} from "../domain/gitlab-connection";
import type { CentralSessionFacts } from "../domain/central-session";
import { PrismaCentralSessionStore } from "../infrastructure/prisma/prisma-central-session-store";
import { PrismaGitLabConnectionStore } from "../infrastructure/prisma/prisma-gitlab-connection-store";
import { createConnectionTestDatabase } from "./github-connection-postgres-fixture";
import {
  centralAdmission,
  centralTestConsumerId,
} from "./central-session-postgres-fixture";
import { connectionTestEnvironment } from "./github-connection-oauth-fixture";

export const gitLabTestConfiguration = {
  providerInstance: "https://gitlab.example.test",
  clientId: "TEST_gitlab_product",
  callbackUrl: "http://127.0.0.1:18184/api/connections/gitlab/callback",
};
export const emptyGitLabResume: GitLabResumeContext = {
  workspaceId: null,
  sourceUrl: null,
  projectIds: [],
};

export function gitLabTestStart() {
  return {
    state: generators.state(),
    verifier: generators.codeVerifier(),
    authorizationUrl:
      gitLabTestConfiguration.providerInstance + "/oauth/authorize",
  };
}

export function gitLabTestGrant(
  purpose: GitLabConnectionPurpose = "inventory",
  nativeUserId = "123",
): GitLabConnectionGrant {
  return {
    nativeUserId,
    login: "gitlab-owner",
    scopes: [purpose === "inventory" ? "read_api" : "api"],
    accessToken: "TEST_access_" + randomBytes(16).toString("hex"),
    refreshToken: "TEST_refresh_" + randomBytes(16).toString("hex"),
    accessTokenExpiresAt: new Date(Date.now() + 60_000),
  };
}

/** Real owning migrations and Prisma; provider/live-proof facts are explicit TEST boundaries. */
export async function createGitLabConnectionTestDatabase(adminUrl: string) {
  const database = await createConnectionTestDatabase(adminUrl);
  const central = new PrismaCentralSessionStore(database.prisma, {
    consumerId: centralTestConsumerId,
  });
  const store = new PrismaGitLabConnectionStore(
    database.prisma,
    gitLabTestConfiguration,
    connectionTestEnvironment,
  );
  return {
    ...database,
    store,
    central,
    github: database.store,
    async reset() {
      await database.reset();
      await database.sql.query(
        'TRUNCATE "CentralLifecycleInbox", "CentralLifecycleFloor"',
      );
    },
    async owner() {
      const now = Date.now();
      const admission = await centralAdmission(database.sql, {
        admissionExpiresAt: new Date(now + 180_000),
        sessionDeadline: new Date(now + 120_000),
      });
      const issued: { session?: CentralSessionFacts } = {};
      assert.equal(
        await central.withLogin(
          admission,
          "explicit-new",
          async (transaction) => {
            const user = await transaction.createNewUser();
            issued.session = await transaction.issueSession({
              userId: user.userId,
              tokenDigest: randomBytes(32).toString("hex"),
              requestedExpiresAt: admission.sessionDeadline,
            });
            return true;
          },
        ),
        true,
      );
      const session = issued.session;
      assert.ok(session);
      const proof = { live: true };
      const originalDeadline = Math.min(
        session.expiresAt.getTime(),
        session.sessionDeadline.getTime(),
      );
      const actor: GitLabConnectionActor = {
        userId: session.userId,
        sessionId: session.sessionId,
        sessionExpiresAt: new Date(originalDeadline),
        valid: () => proof.live && Date.now() < originalDeadline,
        centralBinding: {
          bindingId: session.bindingId,
          bindingRevision: session.bindingRevision.toString(),
          accountRevision: session.accountRevision.toString(),
          securityEpoch: session.securityEpoch.toString(),
          attachmentGeneration: session.attachmentGeneration.toString(),
        },
        nativeIdentity: null,
      };
      const workspace = await database.prisma.workspace.findFirstOrThrow({
        where: { personalOwnerUserId: session.userId },
      });
      return {
        actor,
        session,
        proof,
        workspaceId: workspace.id,
        async relogin(): Promise<GitLabConnectionActor> {
          const next: { session?: CentralSessionFacts } = {};
          assert.equal(
            await central.withLogin(
              admission,
              "existing-bound",
              async (transaction) => {
                next.session = await transaction.issueSession({
                  userId: actor.userId,
                  tokenDigest: randomBytes(32).toString("hex"),
                  requestedExpiresAt: admission.sessionDeadline,
                });
                return true;
              },
            ),
            true,
          );
          assert.ok(next.session);
          return {
            ...actor,
            sessionId: next.session.sessionId,
            sessionExpiresAt: new Date(
              Math.min(
                next.session.expiresAt.getTime(),
                next.session.sessionDeadline.getTime(),
              ),
            ),
          };
        },
        async read(selected = central): Promise<GitLabConnectionActor | null> {
          let found = false;
          const committed = await selected.withSession(async (transaction) => {
            found =
              (await transaction.findSession(session.tokenDigest)) !== null;
            return true;
          });
          return committed && found && actor.valid() ? actor : null;
        },
      };
    },
    async consent(
      actor: GitLabConnectionActor,
      purpose: GitLabConnectionPurpose = "inventory",
      resume = emptyGitLabResume,
      grant = gitLabTestGrant(purpose),
    ) {
      const start = gitLabTestStart();
      const status = await store.read(actor, purpose);
      await store.prepare({
        actor,
        purpose,
        expectedRevision: status.revision,
        resume,
        start,
      });
      const claim = await store.claim(actor, start.state);
      await store.stage(claim, grant);
      await store.confirm(actor, start.state);
      return {
        start,
        grant,
        row: await database.prisma.gitLabUserAuthorization.findFirstOrThrow({
          where: { userId: actor.userId, purpose },
        }),
      };
    },
    async holdUser(userId: string) {
      const client = await database.sql.connect();
      await client.query("BEGIN");
      try {
        await client.query('SELECT id FROM "User" WHERE id=$1 FOR UPDATE', [
          userId,
        ]);
      } catch (error) {
        await client.query("ROLLBACK");
        client.release();
        throw error;
      }
      let released = false;
      return async () => {
        if (released) return;
        released = true;
        try {
          await client.query("ROLLBACK");
        } finally {
          client.release();
        }
      };
    },
    async waitForUserLock() {
      await expect
        .poll(
          async () => {
            const result = await database.sql.query<{ waiting: boolean }>(
              "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE '%FROM \"User\"%FOR UPDATE%') AS waiting",
              [database.name],
            );
            return result.rows[0]?.waiting;
          },
          { timeout: 2_000, interval: 10 },
        )
        .toBe(true);
    },
  };
}
