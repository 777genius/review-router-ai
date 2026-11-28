import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { PrismaWebhookDeliveryRepository } from "@reviewrouter/features-github-installations";
import { createPrMonitorDatabase } from "./pr-monitor-test-database";

const identity = vi.hoisted(() => ({ actor: vi.fn(), prisma: vi.fn() }));
vi.mock("./dashboard-mutations", () => ({
  getDashboardSignedInActor: identity.actor,
  createGitHubAppInstallationOctokit: vi.fn(),
}));
vi.mock("./prisma", () => ({ getPrisma: identity.prisma }));
import {
  authorizePrMonitorRepository,
  authorizePrMonitorWorkspace,
  revalidatePrMonitorScope,
} from "./pr-monitor/adapters/access";
import { prMonitorHost } from "./pr-monitor-host";
import { readPrMonitorRevision } from "./pr-monitor/adapters/event-cursor";

const actor = {
  userId: "actor_a",
  sourceProvider: "github",
  externalUserId: "11",
  sourceLogin: "actor-a",
  githubUserId: "11",
  githubLogin: "actor-a",
  actor: "user:actor_a",
};
let fixture: Awaited<ReturnType<typeof createPrMonitorDatabase>>;

beforeAll(async () => {
  fixture = await createPrMonitorDatabase();
  identity.prisma.mockReturnValue(fixture.prisma);
}, 60_000);
afterAll(async () => {
  await fixture?.close();
});
beforeEach(async () => {
  identity.actor.mockReset().mockResolvedValue(actor);
  await fixture.database.exec(`
    DELETE FROM "GitHubWebhookDelivery";
    UPDATE "Workspace" SET "deletionState"='active' WHERE id='team_a';
    UPDATE "GitHubInstallation" SET status='active' WHERE id='installation_a';
    UPDATE "RepositoryConnection" SET selected=true, archived=false, owner='example', name='project' WHERE id='repository_a';
    INSERT INTO "WorkspaceMember" (id, "workspaceId", "userId", role, "updatedAt") VALUES
      ('member_a', 'team_a', 'actor_a', 'member', NOW()) ON CONFLICT DO NOTHING;
  `);
});

describe("PR Monitor live workspace and repository authority on PostgreSQL", () => {
  it("matches the existing active-team/personal-owner read policy and ignores unrelated memberships", async () => {
    await expect(
      authorizePrMonitorWorkspace(prMonitorHost, "team_a"),
    ).resolves.toMatchObject({
      workspaceId: "team_a",
    });
    await expect(
      authorizePrMonitorWorkspace(prMonitorHost, "personal_a"),
    ).resolves.toMatchObject({ workspaceId: "personal_a" });
    for (const workspaceId of [
      "team_b",
      "personal_b",
      "deleted_team",
      "missing",
    ])
      await expect(
        authorizePrMonitorWorkspace(prMonitorHost, workspaceId),
      ).rejects.toMatchObject({ status: 403 });
    expect(identity.actor).toHaveBeenCalledWith({
      readOnly: true,
      prisma: fixture.prisma,
    });
  });

  it("rejects unauthenticated reads, invalid IDs, a different repository, and a foreign installation", async () => {
    identity.actor.mockResolvedValueOnce(null);
    await expect(
      authorizePrMonitorWorkspace(prMonitorHost, "team_a"),
    ).rejects.toMatchObject({
      status: 401,
    });
    await expect(
      authorizePrMonitorWorkspace(prMonitorHost, "../team_a"),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      authorizePrMonitorRepository(prMonitorHost, "team_a", "repository_b"),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      authorizePrMonitorRepository(
        prMonitorHost,
        "team_a",
        "foreign_installation",
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      authorizePrMonitorRepository(prMonitorHost, "team_a", "repository_a"),
    ).resolves.toMatchObject({ repository: { githubRepositoryId: 19n } });
  });

  it.each([
    "UPDATE \"RepositoryConnection\" SET selected=false WHERE id='repository_a'",
    "UPDATE \"RepositoryConnection\" SET archived=true WHERE id='repository_a'",
    "UPDATE \"GitHubInstallation\" SET status='removed' WHERE id='installation_a'",
    "UPDATE \"Workspace\" SET \"deletionState\"='delete_pending' WHERE id='team_a'",
    "DELETE FROM \"WorkspaceMember\" WHERE id='member_a'",
  ])(
    "fresh revalidation denies authority revoked during an in-flight read: %s",
    async (change) => {
      const scope = await authorizePrMonitorRepository(
        prMonitorHost,
        "team_a",
        "repository_a",
      );
      await fixture.database.exec(change);
      await expect(
        revalidatePrMonitorScope(prMonitorHost, scope),
      ).rejects.toMatchObject({
        status: 403,
      });
    },
  );

  it("rejects a changed repository identity or signed-in identity after a read", async () => {
    const scope = await authorizePrMonitorRepository(
      prMonitorHost,
      "team_a",
      "repository_a",
    );
    await fixture.database.exec(
      "UPDATE \"RepositoryConnection\" SET owner='renamed' WHERE id='repository_a'",
    );
    await expect(
      revalidatePrMonitorScope(prMonitorHost, scope),
    ).rejects.toMatchObject({
      status: 403,
    });
    await fixture.database.exec(
      "UPDATE \"RepositoryConnection\" SET owner='example' WHERE id='repository_a'",
    );
    identity.actor.mockResolvedValue({
      ...actor,
      externalUserId: "changed-session",
    });
    await expect(
      revalidatePrMonitorScope(prMonitorHost, scope),
    ).rejects.toMatchObject({
      status: 403,
    });
  });
});

describe("PR Monitor committed signed delivery cursor on PostgreSQL", () => {
  it("excludes other installations/repositories and unverified, pending, failed, or unsupported events", async () => {
    const scope = await authorizePrMonitorRepository(
      prMonitorHost,
      "team_a",
      "repository_a",
    );
    const owner = new PrismaWebhookDeliveryRepository(fixture.prisma);
    for (const [
      deliveryId,
      installationId,
      repositoryId,
      status,
      eventName,
      payloadHash,
    ] of [
      ["other-installation", "8", "19", "processed", "status", "verified"],
      ["other-repository", "7", "20", "processed", "status", "verified"],
      ["pending", "7", "19", "processing", "status", "verified"],
      ["failed", "7", "19", "failed", "status", "verified"],
      ["unsigned", "7", "19", "processed", "status", null],
      ["unsupported", "7", "19", "processed", "issues", "verified"],
    ] as const) {
      await owner.tryStartProcessing({
        deliveryId,
        installationId,
        eventName,
        payloadHash,
        normalizedEvent: { repositoryId },
      });
      if (status === "processed") await owner.markProcessed(deliveryId);
      if (status === "failed")
        await owner.markFailed({ deliveryId, errorSummary: "fixture" });
    }
    expect(await readPrMonitorRevision(scope)).toBeNull();
    await owner.tryStartProcessing({
      deliveryId: "matching",
      installationId: "7",
      eventName: "check_run",
      payloadHash: "verified",
      normalizedEvent: { repositoryId: "19" },
    });
    await owner.markProcessed("matching");
    const row = await fixture.prisma.gitHubWebhookDelivery.findUniqueOrThrow({
      where: { deliveryId: "matching" },
    });
    expect(await readPrMonitorRevision(scope)).toBe(
      `${row.updatedAt.toISOString()}:${row.id}`,
    );
  });

  it("uses the existing delivery owner for duplicate identity, retry and uncertain-state fencing", async () => {
    const owner = new PrismaWebhookDeliveryRepository(fixture.prisma);
    const event = {
      deliveryId: "delivery-1",
      eventName: "status",
      installationId: "7",
      payloadHash: "verified",
      normalizedEvent: { repositoryId: "19" },
    };
    expect(await owner.tryStartProcessing(event)).toBe(true);
    await expect(owner.tryStartProcessing(event)).rejects.toThrow(
      "github_webhook_delivery_unconfirmed",
    );
    await owner.markFailed({
      deliveryId: event.deliveryId,
      errorSummary: "retryable",
    });
    expect(await owner.tryStartProcessing(event)).toBe(true);
    await owner.markProcessed(event.deliveryId);
    expect(await owner.tryStartProcessing(event)).toBe(false);
    await expect(
      owner.tryStartProcessing({
        ...event,
        payloadHash: "different-signed-payload",
      }),
    ).rejects.toThrow("github_webhook_delivery_unconfirmed");
    expect(await fixture.prisma.gitHubWebhookDelivery.count()).toBe(1);
  });
});
