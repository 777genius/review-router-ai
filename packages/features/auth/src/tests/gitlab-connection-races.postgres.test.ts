import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { beginGitLabConnection } from "../application/use-cases/gitlab-connection";
import { PrismaCentralSessionStore } from "../infrastructure/prisma/prisma-central-session-store";
import { consentDigest } from "../infrastructure/prisma/github-connection-records";
import { gitLabActorSnapshot } from "../infrastructure/prisma/gitlab-connection-records";
import {
  createGitLabConnectionTestDatabase,
  emptyGitLabResume,
  gitLabTestConfiguration,
  gitLabTestGrant,
  gitLabTestStart,
} from "./gitlab-connection-postgres-fixture";

const adminUrl = process.env.AUTH_TEST_POSTGRES_ADMIN_URL;
describe.skipIf(!adminUrl)("GitLab product consent races on PostgreSQL", () => {
  let database: Awaited<ReturnType<typeof createGitLabConnectionTestDatabase>>;
  beforeAll(async () => {
    assert.ok(adminUrl);
    database = await createGitLabConnectionTestDatabase(adminUrl);
  });
  beforeEach(async () => database.reset());
  afterAll(async () => database?.close());

  async function expiringInventory(
    actor: Awaited<ReturnType<typeof database.owner>>["actor"],
  ) {
    const accepted = await database.consent(actor);
    await database.sql.query(
      'UPDATE "GitLabUserAuthorization" SET "accessTokenExpiresAt"=clock_timestamp()+interval \'1 second\' WHERE id=$1',
      [accepted.row.id],
    );
    return accepted;
  }

  it("admits one claimant when the same callback arrives concurrently", async () => {
    const { actor } = await database.owner(),
      start = gitLabTestStart();
    await database.store.prepare({
      actor,
      purpose: "inventory",
      expectedRevision: null,
      resume: emptyGitLabResume,
      start,
    });
    const results = await Promise.allSettled([
      database.store.claim(actor, start.state),
      database.store.claim(actor, start.state),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(
      await database.prisma.gitHubConnectionIntent.findUniqueOrThrow({
        where: { stateDigest: consentDigest(start.state) },
      }),
    ).toMatchObject({
      status: "claimed",
      encryptedVerifier: null,
      encryptedGrant: null,
    });
  });

  it("serializes refresh before external rotation and rejects the old credential generation after commit", async () => {
    const { actor } = await database.owner();
    await expiringInventory(actor);
    const attempts = await Promise.allSettled([
      database.store.lease(actor, "inventory"),
      database.store.lease(actor, "inventory"),
    ]);
    const accepted = attempts.filter((r) => r.status === "fulfilled");
    expect(accepted).toHaveLength(1);
    expect(attempts.filter((r) => r.status === "rejected")).toHaveLength(1);
    const first = accepted[0];
    assert.ok(first?.status === "fulfilled" && "refreshToken" in first.value);
    const claim = first.value,
      replacement = gitLabTestGrant();
    await database.store.commitRefresh(actor, claim, replacement);
    const lease = await database.store.lease(actor, "inventory");
    assert.ok(!("refreshToken" in lease));
    expect(lease.revision).toBe(claim.revision + 1);
    expect(lease.accessToken).toBe(replacement.accessToken);
    await expect(
      database.store.commitRefresh(actor, claim, gitLabTestGrant()),
    ).rejects.toMatchObject({ code: "connection-changed" });
    await database.store.failRefresh(claim);
    await database.store.assertLease(actor, lease);
  });

  it("does not resurrect a disconnected inventory grant from a late refresh response", async () => {
    const { actor } = await database.owner();
    await expiringInventory(actor);
    const claim = await database.store.lease(actor, "inventory");
    assert.ok("refreshToken" in claim);
    await database.store.disconnect(actor, claim.revision);
    const disconnected =
      await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: { id: claim.authorizationId },
      });
    await expect(
      database.store.commitRefresh(actor, claim, gitLabTestGrant()),
    ).rejects.toMatchObject({ code: "connection-changed" });
    await database.store.failRefresh(claim);
    expect(
      await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: { id: claim.authorizationId },
      }),
    ).toEqual(disconnected);
    expect(disconnected).toMatchObject({
      status: "revoked",
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
    });
  });

  it("erases an ambiguous consumed refresh and cannot erase a later explicit reconnect", async () => {
    const { actor } = await database.owner();
    await expiringInventory(actor);
    const claim = await database.store.lease(actor, "inventory");
    assert.ok("refreshToken" in claim);
    await database.store.failRefresh(claim);
    const failed =
      await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: { id: claim.authorizationId },
      });
    expect(failed).toMatchObject({
      status: "reconnect-required",
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      revision: claim.revision + 1,
    });
    const renewed = await database.consent(actor);
    await database.store.failRefresh(claim);
    expect(
      await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: { id: renewed.row.id },
      }),
    ).toEqual(renewed.row);
  });

  it("fences a staged reconnect when disconnect advances the durable revision", async () => {
    const { actor } = await database.owner(),
      current = await database.consent(actor),
      start = gitLabTestStart();
    await database.store.prepare({
      actor,
      purpose: "inventory",
      expectedRevision: current.row.revision,
      resume: emptyGitLabResume,
      start,
    });
    await database.store.stage(
      await database.store.claim(actor, start.state),
      gitLabTestGrant(),
    );
    await database.store.disconnect(actor, current.row.revision);
    await expect(
      database.store.confirm(actor, start.state),
    ).rejects.toMatchObject({ code: "intent-unavailable" });
    expect(
      await database.prisma.gitLabUserAuthorization.findUniqueOrThrow({
        where: { id: current.row.id },
      }),
    ).toMatchObject({
      status: "revoked",
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      revision: current.row.revision + 1,
    });
  });

  it("denies a configured-consumer mismatch through the selected central session owner before preparing consent", async () => {
    const owner = await database.owner();
    const wrongConsumer = new PrismaCentralSessionStore(database.prisma, {
      consumerId: "TEST_wrong_consumer",
    });
    let begins = 0;
    await expect(
      beginGitLabConnection(
        {
          purpose: "inventory",
          expectedRevision: null,
          resume: emptyGitLabResume,
        },
        {
          configuration: gitLabTestConfiguration,
          store: database.store,
          principals: { read: () => owner.read(wrongConsumer) },
          authorizeResume: async () => undefined,
          oauth: {
            begin() {
              begins += 1;
              return gitLabTestStart();
            },
            async exchange() {
              throw new Error("TEST_unexpected_exchange");
            },
            async refresh() {
              throw new Error("TEST_unexpected_refresh");
            },
          },
        },
      ),
    ).rejects.toMatchObject({ reason: "consumer-scope-conflict" });
    expect(begins).toBe(0);
    expect(await database.prisma.gitHubConnectionIntent.count()).toBe(0);
    expect(await database.prisma.gitLabUserAuthorization.count()).toBe(0);
  });

  it("copies the actor, Date, issued generation and selected project IDs before a real User-row lock wait", async () => {
    const owner = await database.owner();
    const actor = {
      ...owner.actor,
      sessionExpiresAt: new Date(owner.actor.sessionExpiresAt.getTime()),
      centralBinding:
        owner.actor.centralBinding === null
          ? null
          : { ...owner.actor.centralBinding },
    };
    const originalSnapshot = gitLabActorSnapshot(actor),
      originalDeadline = actor.sessionExpiresAt.getTime();
    const resume = {
      workspaceId: owner.workspaceId,
      sourceUrl: gitLabTestConfiguration.providerInstance + "/group",
      projectIds: ["17", "19"],
    };
    const start = gitLabTestStart(),
      release = await database.holdUser(actor.userId);
    const pending = database.store.prepare({
      actor,
      purpose: "inventory",
      expectedRevision: null,
      resume,
      start,
    });
    const outcome = pending.then(
      () => ({ ok: true as const }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    try {
      await database.waitForUserLock();
      actor.sessionExpiresAt.setTime(originalDeadline + 3_600_000);
      actor.userId = "TEST_mutated_owner";
      actor.sessionId = randomUUID();
      if (actor.centralBinding !== null)
        actor.centralBinding.bindingRevision = "999";
      resume.workspaceId = "TEST_mutated_workspace";
      resume.sourceUrl = "https://another.gitlab.test/group";
      resume.projectIds.splice(0, resume.projectIds.length, "999");
    } finally {
      await release();
    }
    const result = await outcome;
    if (!result.ok) throw result.error;
    const intent =
      await database.prisma.gitHubConnectionIntent.findUniqueOrThrow({
        where: { stateDigest: consentDigest(start.state) },
      });
    expect(intent).toMatchObject({
      userId: owner.actor.userId,
      sessionDigest: consentDigest(owner.actor.sessionId),
      actorSnapshot: originalSnapshot,
      resumeContext: {
        workspaceId: owner.workspaceId,
        sourceUrl: gitLabTestConfiguration.providerInstance + "/group",
        projectIds: ["17", "19"],
      },
    });
    expect(intent.expiresAt.getTime()).toBeLessThanOrEqual(originalDeadline);
  });

  it("refuses an expired original live proof after a real lock wait even when a later principal read is fresh", async () => {
    const owner = await database.owner(),
      original = { ...owner.actor };
    const release = await database.holdUser(owner.actor.userId);
    let reads = 0;
    const pending = beginGitLabConnection(
      {
        purpose: "inventory",
        expectedRevision: null,
        resume: emptyGitLabResume,
      },
      {
        configuration: gitLabTestConfiguration,
        store: database.store,
        principals: {
          async read() {
            reads += 1;
            return reads === 1
              ? original
              : { ...owner.actor, valid: () => true };
          },
        },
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
    );
    const outcome = pending.then(
      () => ({ ok: true as const }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    try {
      await database.waitForUserLock();
      owner.proof.live = false;
      original.valid = () => true;
      original.sessionExpiresAt.setTime(Date.now() + 3_600_000);
    } finally {
      await release();
    }
    const result = await outcome;
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.error).toMatchObject({ code: "sign-in-required" });
    expect(await database.prisma.gitHubConnectionIntent.count()).toBe(0);
    expect(await database.prisma.gitLabUserAuthorization.count()).toBe(0);
  });

  it("uses the local lifecycle generation as an additional denial before a previously accepted inventory lease", async () => {
    const owner = await database.owner();
    await database.consent(owner.actor);
    await database.prisma.centralLifecycleFloor.updateMany({
      data: { accountRevision: 2n },
    });
    expect(owner.actor.valid()).toBe(true);
    await expect(
      database.store.lease(owner.actor, "inventory"),
    ).rejects.toMatchObject({ code: "sign-in-required" });
  });
});
