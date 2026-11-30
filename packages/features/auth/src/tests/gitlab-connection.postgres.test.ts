import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  completeGitLabConnection,
  withGitLabConnection,
} from "../application/use-cases/gitlab-connection";
import { consentDigest } from "../infrastructure/prisma/github-connection-records";
import { pruneGitLabConsent } from "../infrastructure/prisma/prune-gitlab-consent";
import { PrismaUserRepository } from "../infrastructure/prisma/prisma-user-repository";
import {
  createGitLabConnectionTestDatabase,
  emptyGitLabResume,
  gitLabTestConfiguration,
  gitLabTestGrant,
  gitLabTestStart,
} from "./gitlab-connection-postgres-fixture";

const adminUrl = process.env.AUTH_TEST_POSTGRES_ADMIN_URL;
describe.skipIf(!adminUrl)("GitLab product consent on PostgreSQL", () => {
  let database: Awaited<ReturnType<typeof createGitLabConnectionTestDatabase>>;
  beforeAll(async () => {
    assert.ok(adminUrl);
    database = await createGitLabConnectionTestDatabase(adminUrl);
  });
  beforeEach(async () => database.reset());
  afterAll(async () => database?.close());

  it("stages encrypted consent before explicit confirmation without changing identity or workspace history", async () => {
    const { actor } = await database.owner(),
      start = gitLabTestStart(),
      grant = gitLabTestGrant();
    const before = await database.identitySnapshot();
    await database.store.prepare({
      actor,
      purpose: "inventory",
      expectedRevision: null,
      resume: emptyGitLabResume,
      start,
    });
    const claim = await database.store.claim(actor, start.state);
    await database.store.stage(claim, grant);
    expect(await database.prisma.gitLabUserAuthorization.count()).toBe(0);
    const intent =
      await database.prisma.gitHubConnectionIntent.findUniqueOrThrow({
        where: { stateDigest: consentDigest(start.state) },
      });
    expect(intent).toMatchObject({
      provider: "gitlab",
      status: "confirming",
      encryptedVerifier: null,
    });
    expect(intent.encryptedGrant).toBeTruthy();
    expect(intent.encryptedGrant).not.toContain(grant.accessToken);
    await expect(
      database.store.confirmation(actor, start.state),
    ).resolves.toMatchObject({
      nativeUserId: "123",
      login: "gitlab-owner",
      scopes: ["read_api"],
    });
    await database.store.confirm(actor, start.state);
    const row =
      await database.prisma.gitLabUserAuthorization.findFirstOrThrow();
    expect(row).toMatchObject({
      userId: actor.userId,
      revision: 0,
      purpose: "inventory",
      status: "active",
      sessionDigest: null,
    });
    expect(row.encryptedAccessToken).not.toBe(grant.accessToken);
    expect(row.encryptedRefreshToken).not.toBe(grant.refreshToken);
    expect(await database.identitySnapshot()).toBe(before);
    await expect(
      database.store.confirm(actor, start.state),
    ).rejects.toMatchObject({ code: "intent-unavailable" });
  });

  it("cancels a staged reconnect without changing the established inventory grant or sign-in", async () => {
    const owner = await database.owner();
    const existing = await database.consent(owner.actor);
    const before = await database.identitySnapshot(),
      start = gitLabTestStart();
    await database.store.prepare({
      actor: owner.actor,
      purpose: "inventory",
      expectedRevision: existing.row.revision,
      resume: emptyGitLabResume,
      start,
    });
    await database.store.stage(
      await database.store.claim(owner.actor, start.state),
      gitLabTestGrant(),
    );
    await database.store.cancel(owner.actor, start.state);
    expect(
      await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: { id: existing.row.id },
      }),
    ).toEqual(existing.row);
    expect(
      await database.prisma.gitHubConnectionIntent.findUniqueOrThrow({
        where: { stateDigest: consentDigest(start.state) },
      }),
    ).toMatchObject({
      status: "cancelled",
      encryptedVerifier: null,
      encryptedGrant: null,
    });
    expect(await owner.read()).not.toBeNull();
    expect(await database.identitySnapshot()).toBe(before);
  });

  it.each(["unscoped", "other-instance", "other-user"] as const)(
    "refuses a concurrently established %s native association without reassigning a User",
    async (kind) => {
      const { actor } = await database.owner(),
        start = gitLabTestStart();
      await database.store.prepare({
        actor,
        purpose: "inventory",
        expectedRevision: null,
        resume: emptyGitLabResume,
        start,
      });
      const claim = await database.store.claim(actor, start.state);
      const userId =
        kind === "other-user"
          ? (await database.prisma.user.create({ data: {} })).id
          : actor.userId;
      await database.prisma.userExternalIdentity.create({
        data: {
          userId,
          provider: "gitlab",
          externalUserId: "123",
          providerInstance:
            kind === "unscoped"
              ? null
              : kind === "other-instance"
                ? "https://another.gitlab.test"
                : gitLabTestConfiguration.providerInstance,
          login: "existing-owner",
        },
      });
      const before = await database.identitySnapshot();
      await expect(
        database.store.stage(claim, gitLabTestGrant()),
      ).rejects.toMatchObject({ code: "owner-conflict" });
      expect(await database.prisma.gitLabUserAuthorization.count()).toBe(0);
      expect(await database.identitySnapshot()).toBe(before);
    },
  );

  it("reserves an existing product owner against a later native sign-in instead of creating or merging a User", async () => {
    const { actor } = await database.owner();
    await database.consent(actor);
    const before = await database.identitySnapshot();
    await expect(
      new PrismaUserRepository(database.prisma).upsertExternalIdentity({
        provider: "gitlab",
        providerInstance: gitLabTestConfiguration.providerInstance,
        externalUserId: "123",
        login: "gitlab-owner",
      }),
    ).rejects.toThrow("external_identity_owner_conflict");
    expect(await database.identitySnapshot()).toBe(before);
  });

  it("claims the one-use state before exchange and never retries an ambiguous consumed code", async () => {
    const owner = await database.owner(),
      start = gitLabTestStart();
    await database.store.prepare({
      actor: owner.actor,
      purpose: "inventory",
      expectedRevision: null,
      resume: emptyGitLabResume,
      start,
    });
    let exchanges = 0;
    const dependencies = {
      configuration: gitLabTestConfiguration,
      store: database.store,
      principals: { read: () => owner.read() },
      authorizeResume: async () => undefined,
      oauth: {
        begin: gitLabTestStart,
        async exchange() {
          exchanges += 1;
          throw new Error("TEST_consumed_response_lost");
        },
        async refresh() {
          throw new Error("TEST_unexpected_refresh");
        },
      },
    };
    const callback = () =>
      completeGitLabConnection(
        { state: start.state, code: "TEST_code", declined: false },
        dependencies,
      );
    await expect(callback()).rejects.toThrow("TEST_consumed_response_lost");
    await expect(callback()).rejects.toMatchObject({
      code: "intent-unavailable",
    });
    expect(exchanges).toBe(1);
    expect(
      await database.prisma.gitHubConnectionIntent.findUniqueOrThrow({
        where: { stateDigest: consentDigest(start.state) },
      }),
    ).toMatchObject({
      status: "cancelled",
      encryptedVerifier: null,
      encryptedGrant: null,
    });
  });

  it("binds setup to the selected session, workspace, projects and inventory revision, then erases it after one attempt", async () => {
    const owner = await database.owner();
    const inventory = await database.consent(owner.actor);
    const resume = {
      workspaceId: owner.workspaceId,
      sourceUrl: gitLabTestConfiguration.providerInstance + "/group",
      projectIds: ["17"],
    };
    const setup = await database.consent(owner.actor, "setup", resume);
    expect(setup.row).toMatchObject({
      grantedScopes: ["api"],
      encryptedRefreshToken: null,
      inventoryRevision: inventory.row.revision,
      sessionDigest: consentDigest(owner.actor.sessionId),
    });
    assert.ok(setup.row.setupExpiresAt);
    expect(
      setup.row.setupExpiresAt.getTime() - setup.row.consentedAt.getTime(),
    ).toBeLessThanOrEqual(600_000);
    await expect(
      database.store.lease(owner.actor, "setup", {
        ...resume,
        projectIds: ["18"],
      }),
    ).rejects.toMatchObject({ code: "setup-expired" });
    const lease = await database.store.lease(owner.actor, "setup", resume);
    assert.ok(!("refreshToken" in lease));
    await expect(
      database.store.lease(owner.actor, "setup", resume),
    ).rejects.toMatchObject({ code: "connection-busy" });
    await database.store.assertLease(owner.actor, lease);
    await database.store.finishSetup(owner.actor, lease);
    expect(
      await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: { id: setup.row.id },
      }),
    ).toMatchObject({
      status: "revoked",
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      revision: 1,
    });
    expect(
      await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: { id: inventory.row.id },
      }),
    ).toEqual(inventory.row);
  });

  it("preserves inventory across local logout and a fresh login while erasing session-bound setup", async () => {
    const owner = await database.owner(),
      inventory = await database.consent(owner.actor);
    const resume = {
      workspaceId: owner.workspaceId,
      sourceUrl: gitLabTestConfiguration.providerInstance + "/group",
      projectIds: ["17"],
    };
    const setup = await database.consent(owner.actor, "setup", resume);
    await database.github.cancelSession(owner.actor.sessionId);
    await expect(
      database.store.lease(owner.actor, "inventory"),
    ).rejects.toMatchObject({ code: "sign-in-required" });
    const fresh = await owner.relogin();
    const lease = await database.store.lease(fresh, "inventory");
    assert.ok(!("refreshToken" in lease));
    expect(lease.authorizationId).toBe(inventory.row.id);
    expect(lease.revision).toBe(inventory.row.revision);
    expect(
      await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: { id: inventory.row.id },
      }),
    ).toEqual(inventory.row);
    expect(
      await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: { id: setup.row.id },
      }),
    ).toMatchObject({
      status: "revoked",
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
    });
  });

  it("erases expired setup and staged secrets through the bounded retained worker owner", async () => {
    const owner = await database.owner();
    await database.consent(owner.actor);
    const resume = {
      workspaceId: owner.workspaceId,
      sourceUrl: gitLabTestConfiguration.providerInstance + "/group",
      projectIds: ["17"],
    };
    const setup = await database.consent(owner.actor, "setup", resume),
      start = gitLabTestStart();
    await database.store.prepare({
      actor: owner.actor,
      purpose: "inventory",
      expectedRevision: 0,
      resume: emptyGitLabResume,
      start,
    });
    await database.store.stage(
      await database.store.claim(owner.actor, start.state),
      gitLabTestGrant(),
    );
    await database.sql.query(
      'UPDATE "GitHubConnectionIntent" SET "createdAt"=clock_timestamp()-interval \'2 minutes\', "expiresAt"=clock_timestamp()-interval \'1 minute\' WHERE "stateDigest"=$1',
      [consentDigest(start.state)],
    );
    await database.sql.query(
      'UPDATE "GitLabUserAuthorization" SET "consentedAt"=clock_timestamp()-interval \'2 minutes\', "setupExpiresAt"=clock_timestamp()-interval \'1 minute\' WHERE id=$1',
      [setup.row.id],
    );
    await expect(
      database.store.lease(owner.actor, "setup", resume),
    ).rejects.toMatchObject({ code: "setup-expired" });
    const pruned = await pruneGitLabConsent(database.prisma);
    expect(pruned).toMatchObject({ intents: 1, grants: 1 });
    expect(
      await database.prisma.gitHubConnectionIntent.findUnique({
        where: { stateDigest: consentDigest(start.state) },
      }),
    ).toBeNull();
    expect(
      await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: { id: setup.row.id },
      }),
    ).toMatchObject({
      status: "revoked",
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
    });
  });

  it("rejects broad or renewable setup/inventory credentials at the SQL boundary", async () => {
    const owner = await database.owner(),
      inventory = await database.consent(owner.actor);
    await expect(
      database.sql.query(
        'UPDATE "GitLabUserAuthorization" SET "grantedScopes"=ARRAY[\'api\'] WHERE id=$1',
        [inventory.row.id],
      ),
    ).rejects.toMatchObject({ code: "23514" });
    const resume = {
      workspaceId: owner.workspaceId,
      sourceUrl: gitLabTestConfiguration.providerInstance + "/group",
      projectIds: ["17"],
    };
    const setup = await database.consent(owner.actor, "setup", resume);
    await expect(
      database.sql.query(
        'UPDATE "GitLabUserAuthorization" SET "encryptedRefreshToken"=\'TEST_forbidden\' WHERE id=$1',
        [setup.row.id],
      ),
    ).rejects.toMatchObject({ code: "23514" });
    expect(
      await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: { id: inventory.row.id },
      }),
    ).toEqual(inventory.row);
  });

  it("abandons only the current session-bound setup revision and retains read-only inventory", async () => {
    const owner = await database.owner(),
      inventory = await database.consent(owner.actor);
    const resume = {
      workspaceId: owner.workspaceId,
      sourceUrl: gitLabTestConfiguration.providerInstance + "/group",
      projectIds: ["17"],
    };
    const setup = await database.consent(owner.actor, "setup", resume);
    await expect(
      database.store.abandonSetup(owner.actor, setup.row.revision + 1),
    ).rejects.toMatchObject({ code: "connection-changed" });
    await database.store.abandonSetup(owner.actor, setup.row.revision);
    expect(
      await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: { id: setup.row.id },
      }),
    ).toMatchObject({
      status: "revoked",
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
    });
    expect(
      await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: { id: inventory.row.id },
      }),
    ).toEqual(inventory.row);
  });
  it("erases consumed setup after an ambiguous external failure even if the original session proof has expired", async () => {
    const owner = await database.owner(),
      inventory = await database.consent(owner.actor);
    const resume = {
      workspaceId: owner.workspaceId,
      sourceUrl: gitLabTestConfiguration.providerInstance + "/group",
      projectIds: ["17"],
    };
    const setup = await database.consent(owner.actor, "setup", resume);
    await expect(
      withGitLabConnection(
        "setup",
        resume,
        {
          configuration: gitLabTestConfiguration,
          store: database.store,
          principals: { read: () => owner.read() },
          authorizeResume: async () => undefined,
          oauth: {
            begin: gitLabTestStart,
            async exchange() {
              throw new Error("TEST_unexpected_exchange");
            },
            async refresh() {
              throw new Error("TEST_unexpected_refresh");
            },
          },
        },
        async () => {
          owner.proof.live = false;
          throw new Error("TEST_provider_write_outcome_unknown");
        },
      ),
    ).rejects.toThrow("TEST_provider_write_outcome_unknown");
    expect(
      await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: { id: setup.row.id },
      }),
    ).toMatchObject({
      status: "revoked",
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
    });
    expect(
      await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: { id: inventory.row.id },
      }),
    ).toEqual(inventory.row);
  });
});
