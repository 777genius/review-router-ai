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
import { createPrMonitorDatabase } from "./monitor/pr-monitor.test-database.ts";

const identity = vi.hoisted(() => ({
  actor: vi.fn(),
  prisma: vi.fn(),
  octokit: vi.fn(),
}));
vi.mock(
  import("../../../workspace-access/server"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    getDashboardSignedInActor: identity.actor,
    createGitHubAppInstallationOctokit: identity.octokit,
  }),
);
vi.mock(
  import("../../../../platform/database/prisma"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    getPrisma: identity.prisma,
  }),
);
import {
  authorizePrMonitorRepository,
  authorizePrMonitorWorkspace,
  revalidatePrMonitorScope,
} from "./monitor/access";
import { prMonitorHost } from "./pr-monitor-host";
import { readPrMonitorRevision } from "./monitor/event-cursor";
import { loadPrMonitorBootstrap, loadPrMonitorSnapshot } from "./monitor/root";

const actor = {
  userId: "actor_a",
  sourceProvider: "github",
  externalUserId: "11",
  sourceLogin: "actor-a",
  githubUserId: "11",
  githubLogin: "actor-a",
  actor: "user:actor_a",
};
const centralActor = {
  ...actor,
  sourceProvider: null,
  externalUserId: null,
  sourceLogin: null,
  localPrincipal: {
    userId: actor.userId,
    sessionId: "session_a",
    nativeIdentity: null,
    centralBinding: {
      bindingId: "binding_a",
      bindingRevision: "1",
      accountRevision: "1",
      securityEpoch: "1",
      attachmentGeneration: "1",
    },
  },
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
  identity.octokit.mockReset().mockResolvedValue({
    request: vi.fn().mockResolvedValue({ status: 200, headers: {}, data: [] }),
  });
  await fixture.database.exec(`
    DELETE FROM "GitHubWebhookDelivery";
    DELETE FROM "RepositoryConnection" WHERE id LIKE 'bootstrap_%';
    DELETE FROM "GitHubInstallation" WHERE id='bootstrap_installation';
    UPDATE "Workspace" SET "deletionState"='active' WHERE id='team_a';
    UPDATE "GitHubInstallation" SET status='active' WHERE id='installation_a';
    UPDATE "RepositoryConnection" SET selected=true, archived=false, owner='example', name='project' WHERE id='repository_a';
    INSERT INTO "WorkspaceMember" (id, "workspaceId", "userId", role, "updatedAt") VALUES
      ('member_a', 'team_a', 'actor_a', 'member', NOW()) ON CONFLICT DO NOTHING;
  `);
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("PR Monitor live workspace and repository authority on PostgreSQL", () => {
  it("matches the existing active-team/personal-owner read policy and ignores unrelated memberships", async () => {
    const team = await authorizePrMonitorWorkspace(prMonitorHost, "team_a");
    const personal = await authorizePrMonitorWorkspace(
      prMonitorHost,
      "personal_a",
    );
    expect(team.workspaceId).toBe("team_a");
    expect(personal.workspaceId).toBe("personal_a");
    for (const workspaceId of [
      "team_b",
      "personal_b",
      "deleted_team",
      "missing",
    ])
      await expect(
        authorizePrMonitorWorkspace(prMonitorHost, workspaceId),
      ).rejects.toMatchObject({ status: 403 });
    for (const [options] of identity.actor.mock.calls) {
      expect(options.readOnly).toBe(true);
      expect(options.prisma).toBe(fixture.prisma);
    }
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

  it("accepts a central actor and rejects a changed session or binding for the same local user", async () => {
    identity.actor.mockResolvedValue(centralActor);
    const scope = await authorizePrMonitorRepository(
      prMonitorHost,
      "team_a",
      "repository_a",
    );
    await expect(revalidatePrMonitorScope(prMonitorHost, scope)).resolves.toBe(
      undefined,
    );
    identity.actor.mockResolvedValue({
      ...centralActor,
      localPrincipal: {
        ...centralActor.localPrincipal,
        sessionId: "session_b",
      },
    });
    await expect(
      revalidatePrMonitorScope(prMonitorHost, scope),
    ).rejects.toMatchObject({ status: 403 });
    identity.actor.mockResolvedValue({
      ...centralActor,
      localPrincipal: {
        ...centralActor.localPrincipal,
        centralBinding: {
          ...centralActor.localPrincipal.centralBinding,
          securityEpoch: "2",
        },
      },
    });
    await expect(
      revalidatePrMonitorScope(prMonitorHost, scope),
    ).rejects.toMatchObject({ status: 403 });
  });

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

describe("PR Monitor missing pull authority on PostgreSQL", () => {
  it.each([200, 403, 404, 503])(
    "distinguishes a missing pull with list probe status %i",
    async (status) => {
      const request = vi.fn().mockImplementation(async (route: string) => ({
        status: route.includes("/pulls/999") ? 404 : status,
        headers: {},
        data: [],
      }));
      identity.octokit.mockResolvedValue({ request });
      const read = loadPrMonitorSnapshot(
        prMonitorHost,
        "team_a",
        "repository_a",
        999,
      );
      if (status === 403 || status === 404) {
        await expect(read).rejects.toMatchObject({ status: 403 });
      } else if (status === 200) {
        await expect(read).resolves.toMatchObject({
          result: { ok: false, error: { kind: "not_found" } },
        });
      } else {
        const { result } = await read;
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.kind).not.toBe("not_found");
      }
      expect(request).toHaveBeenCalledTimes(2);
    },
  );
});

describe("PR Monitor bounded bootstrap authority on PostgreSQL", () => {
  it("includes and reads an explicitly authorized 101st repository", async () => {
    await fixture.database.exec(`
      INSERT INTO "RepositoryConnection" (id, "workspaceId", "externalRepositoryId", "installationId", "githubRepositoryId", owner, name, "fullName", "defaultBranch", visibility, "updatedAt")
      SELECT 'bootstrap_' || lpad(sequence::text, 3, '0'), 'team_a', (1000 + sequence)::text,
        'installation_a', 1000 + sequence, 'example', 'zz-' || lpad(sequence::text, 3, '0'),
        'example/zz-' || lpad(sequence::text, 3, '0'), 'main', 'private', NOW()
      FROM generate_series(1, 100) AS sequence;
    `);
    const result = await loadPrMonitorBootstrap(
      prMonitorHost,
      "team_a",
      "bootstrap_100",
    );
    expect(result.initialRepositoryId).toBe("bootstrap_100");
    expect(result.initialPage).toMatchObject({
      ok: true,
      value: { items: [] },
    });
    expect(result.repositories).toHaveLength(101);
    expect(result.repositories.at(-1)).toMatchObject({ id: "bootstrap_100" });
    expect(identity.octokit).toHaveBeenCalledWith("7", {
      repositoryId: "1100",
      signal: expect.any(AbortSignal),
    });
  });

  it("refreshes other chooser rows when an installation moves during the provider read", async () => {
    await fixture.database.exec(`
      INSERT INTO "GitHubInstallation" (id, "workspaceId", "githubInstallationId", "accountLogin", "accountType", "repositorySelection", "updatedAt") VALUES
        ('bootstrap_installation', 'team_a', 9, 'example', 'Organization', 'selected', NOW());
      INSERT INTO "RepositoryConnection" (id, "workspaceId", "externalRepositoryId", "installationId", "githubRepositoryId", owner, name, "fullName", "defaultBranch", visibility, "updatedAt") VALUES
        ('bootstrap_other', 'team_a', '29', 'bootstrap_installation', 29, 'example', 'other', 'example/other', 'main', 'private', NOW());
    `);
    const started = deferred();
    const release = deferred();
    identity.octokit.mockResolvedValue({
      request: vi.fn(async () => {
        started.resolve();
        await release.promise;
        return { status: 200, headers: {}, data: [] };
      }),
    });
    const pending = loadPrMonitorBootstrap(
      prMonitorHost,
      "team_a",
      "repository_a",
    );
    await Promise.race([
      started.promise,
      pending.then(() => {
        throw new Error("Bootstrap settled before the fixture provider call");
      }),
    ]);
    try {
      await fixture.database.exec(
        `UPDATE "GitHubInstallation" SET "workspaceId"='team_b' WHERE id='bootstrap_installation'`,
      );
    } finally {
      release.resolve();
    }
    const result = await pending;
    expect(result.repositories.map((repository) => repository.id)).toEqual([
      "repository_a",
    ]);
    expect(result.initialRepositoryId).toBe("repository_a");
  });

  it("denies a selected repository revoked while its first page is in flight", async () => {
    const started = deferred();
    const release = deferred();
    identity.octokit.mockResolvedValue({
      request: vi.fn(async () => {
        started.resolve();
        await release.promise;
        return { status: 200, headers: {}, data: [] };
      }),
    });
    const pending = loadPrMonitorBootstrap(
      prMonitorHost,
      "team_a",
      "repository_a",
    );
    await Promise.race([
      started.promise,
      pending.then(() => {
        throw new Error("Bootstrap settled before the fixture provider call");
      }),
    ]);
    const denied = expect(pending).rejects.toMatchObject({ status: 403 });
    try {
      await fixture.database.exec(
        `UPDATE "RepositoryConnection" SET selected=false WHERE id='repository_a'`,
      );
    } finally {
      release.resolve();
    }
    await denied;
  });

  it("denies bootstrap before provider reads if the central session changes", async () => {
    identity.actor.mockResolvedValueOnce(centralActor).mockResolvedValueOnce({
      ...centralActor,
      localPrincipal: {
        ...centralActor.localPrincipal,
        sessionId: "session_b",
      },
    });
    await expect(
      loadPrMonitorBootstrap(prMonitorHost, "team_a", "repository_a"),
    ).rejects.toMatchObject({ status: 403 });
    expect(identity.octokit).not.toHaveBeenCalled();
  });

  it("checks the full signed-in identity again after refreshing the chooser", async () => {
    identity.actor
      .mockResolvedValueOnce(actor)
      .mockResolvedValueOnce(actor)
      .mockResolvedValueOnce(actor)
      .mockResolvedValueOnce({ ...actor, externalUserId: "changed-session" });
    await expect(
      loadPrMonitorBootstrap(prMonitorHost, "team_a", "repository_a"),
    ).rejects.toMatchObject({ status: 403 });
    expect(identity.actor).toHaveBeenCalledTimes(4);
  });
});

describe("PR Monitor committed signed delivery cursor on PostgreSQL", () => {
  it("installs the ordered delivery lookup index in the maintained migration closure", async () => {
    const result = await fixture.database.query<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'GitHubWebhookDelivery_installation_revision_idx'",
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.indexdef).toContain(
      '("installationId", status, "updatedAt" DESC, id DESC)',
    );
  });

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
