import {
  webhookFencePostgres,
  assertWebhookFenceTestDatabase,
} from "../../../../scripts/webhook-fencing/postgres-fixture";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@prisma/client";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  beginFencedWebhookDelivery,
  reclaimWebhookFence,
  runWebhookFencedDatabaseEffect,
  type FencedDelivery,
} from "@reviewrouter/features-github-installations";
import { PrismaRepositoryWebhookHandler } from "./prisma-repository-webhook-handler";
import { acquireCurrentScopeGuards } from "@reviewrouter/platform-db";

const test = webhookFencePostgres.enabled ? describe : describe.skip;
test("fenced repository webhook on isolated PostgreSQL", () => {
  const schema = `webhook_repo_${randomBytes(8).toString("hex")}`;
  const pool = new Pool({
    ...webhookFencePostgres.connection,
    options: `-c search_path=${schema}`,
  });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool, { schema }) });
  const oldHandlerPool = new Pool({
    ...webhookFencePostgres.connection,
    options: `-c search_path=${schema}`,
    max: 1,
    idleTimeoutMillis: 0,
  });
  const oldHandlerPrisma = new PrismaClient({
    adapter: new PrismaPg(oldHandlerPool, { schema }),
  });
  const owner = "a".repeat(64);
  const envelope = (deliveryId: string) => ({
    deliveryId,
    eventName: "repository" as const,
    payloadHash: "hash",
    payload: {
      action: "deleted",
      installation: {
        id: 123,
        account: { login: "test", type: "Organization" as const },
        repository_selection: "all" as const,
      },
      repository: {
        id: 456,
        owner: { login: "test" },
        name: "repo",
        full_name: "test/repo",
        archived: false,
      },
    },
  });
  beforeAll(async () => {
    await assertWebhookFenceTestDatabase(pool);
    await pool.query(`CREATE SCHEMA "${schema}"`);
    await pool.query(
      "CREATE TYPE \"WebhookDeliveryStatus\" AS ENUM ('received','processing','processed','failed')",
    );
    await pool.query(
      `CREATE TABLE "GitHubWebhookDelivery" (id TEXT PRIMARY KEY DEFAULT 'synthetic-' || md5(random()::text), "deliveryId" TEXT UNIQUE NOT NULL, "eventName" TEXT NOT NULL, action TEXT, "installationId" BIGINT, "payloadHash" TEXT, "normalizedEvent" JSONB, status "WebhookDeliveryStatus" NOT NULL DEFAULT 'processing', "errorSummary" TEXT, "processedAt" TIMESTAMP(3), "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
    );
    await pool.query(
      await readFile(
        new URL(
          "../../../../packages/platform/db/prisma/migrations/000165_webhook_effect_fence/migration.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    await pool.query(
      'CREATE TABLE "GitHubInstallation" (id TEXT PRIMARY KEY, "workspaceId" TEXT NOT NULL, "githubInstallationId" BIGINT UNIQUE NOT NULL)',
    );
    await pool.query(
      `CREATE TYPE "RepositoryVisibility" AS ENUM ('public','private','internal')`,
    );
    await pool.query(
      'CREATE TABLE "RepositoryConnection" (id TEXT PRIMARY KEY,"workspaceId" TEXT NOT NULL,"installationId" TEXT,"githubRepositoryId" BIGINT UNIQUE NOT NULL,owner TEXT NOT NULL DEFAULT \'test\',name TEXT NOT NULL DEFAULT \'repo\',"defaultBranch" TEXT NOT NULL,"fullName" TEXT NOT NULL,visibility "RepositoryVisibility" NOT NULL DEFAULT \'public\',archived BOOLEAN NOT NULL DEFAULT false,"stargazersCount" INTEGER NOT NULL DEFAULT 0,"lastSyncedAt" TIMESTAMP(3),selected BOOLEAN NOT NULL,"scmRepositoryIdentityId" TEXT,"updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)',
    );
    await pool.query(
      "INSERT INTO \"GitHubInstallation\" VALUES ('inst','workspace',123)",
    );
    await pool.query(
      'INSERT INTO "RepositoryConnection" (id,"workspaceId","installationId","githubRepositoryId","defaultBranch","fullName",selected) VALUES (\'repo\',\'workspace\',\'inst\',456,\'main\',\'test/repo\',true)',
    );
    const authority = await readFile(
      new URL(
        "../../../../packages/platform/db/prisma/migrations/000171_repository_webhook_mutation_authority/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    // The same routine body runs against this suite's private schema. Owner/ACL
    // qualification is exercised by the full-schema restricted LOGIN HTTP test.
    await pool.query(
      authority
        .split("DO $owner_handoff$")[0]!
        .replaceAll("public.", `"${schema}".`) + "\nCOMMIT;",
    );
  });
  afterAll(async () => {
    const failures: unknown[] = [];
    try {
      const disconnected = await Promise.allSettled([
        prisma.$disconnect(),
        oldHandlerPrisma.$disconnect(),
      ]);
      for (const result of disconnected) {
        if (result.status === "rejected") failures.push(result.reason);
      }
      try {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } catch (error) {
        failures.push(error);
      }
    } finally {
      const closed = await Promise.allSettled([
        pool.end(),
        oldHandlerPool.end(),
      ]);
      for (const result of closed) {
        if (result.status === "rejected") failures.push(result.reason);
      }
    }
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1)
      throw new AggregateError(failures, "webhook_repository_cleanup_failed");
  });
  it("commits repository mutation and delivery completion together", async () => {
    const e = envelope("repo-success");
    const claim = await beginFencedWebhookDelivery(
      prisma,
      {
        deliveryId: e.deliveryId,
        eventName: e.eventName,
        action: e.payload.action,
        installationId: "123",
        payloadHash: e.payloadHash,
        normalizedEvent: { repositoryId: String(e.payload.repository.id) },
      },
      owner,
      10000,
      "d".repeat(64),
    );
    await new PrismaRepositoryWebhookHandler(
      prisma,
    ).handleFencedGitHubRepositoryWebhook(e, claim);
    expect(
      (await pool.query('SELECT selected FROM "RepositoryConnection"')).rows[0]
        .selected,
    ).toBe(false);
    expect(
      (
        await pool.query(
          'SELECT status::text FROM "GitHubWebhookDelivery" WHERE "deliveryId"=$1',
          [e.deliveryId],
        )
      ).rows[0].status,
    ).toBe("processed");
  });
  it("rolls back repository mutation when completion fails", async () => {
    await pool.query('UPDATE "RepositoryConnection" SET selected=true');
    const e = envelope("repo-rollback");
    const claim = await beginFencedWebhookDelivery(
      prisma,
      {
        deliveryId: e.deliveryId,
        eventName: e.eventName,
        action: e.payload.action,
        installationId: "123",
        payloadHash: e.payloadHash,
        normalizedEvent: { repositoryId: String(e.payload.repository.id) },
      },
      owner,
      10000,
      "d".repeat(64),
    );
    await pool.query(
      "ALTER TABLE \"GitHubWebhookDelivery\" ADD CONSTRAINT synthetic_repo_failure CHECK (\"deliveryId\" <> 'repo-rollback' OR status <> 'processed')",
    );
    await expect(
      new PrismaRepositoryWebhookHandler(
        prisma,
      ).handleFencedGitHubRepositoryWebhook(e, claim),
    ).rejects.toThrow("synthetic_repo_failure");
    expect(
      (await pool.query('SELECT selected FROM "RepositoryConnection"')).rows[0]
        .selected,
    ).toBe(true);
    expect(
      (
        await pool.query(
          'SELECT status::text FROM "GitHubWebhookDelivery" WHERE "deliveryId"=$1',
          [e.deliveryId],
        )
      ).rows[0].status,
    ).toBe("processing");
  });
  it("does not mutate repository with a stale generation", async () => {
    const e = envelope("repo-stale");
    const previous = await beginFencedWebhookDelivery(
      prisma,
      {
        deliveryId: e.deliveryId,
        eventName: e.eventName,
        action: e.payload.action,
        installationId: "123",
        payloadHash: e.payloadHash,
        normalizedEvent: {
          type: "github.repository",
          version: 1,
          installationId: String(e.payload.installation.id),
          repositoryId: String(e.payload.repository.id),
          repositoryFullName: e.payload.repository.full_name,
          action: e.payload.action,
          defaultBranch: null,
          visibility: "public",
          archived: e.payload.repository.archived,
        },
      },
      owner,
      10000,
      "d".repeat(64),
    );
    await pool.query(
      'UPDATE "GitHubWebhookFence" SET "leaseUntil"=clock_timestamp()-interval \'1 second\' WHERE "deliveryId"=$1',
      [e.deliveryId],
    );
    expect(
      await reclaimWebhookFence(prisma, previous, "b".repeat(64), 10000),
    ).not.toBeNull();
    await expect(
      new PrismaRepositoryWebhookHandler(
        prisma,
      ).handleFencedGitHubRepositoryWebhook(e, previous),
    ).rejects.toThrow("webhook_fence_stale");
    expect(
      (await pool.query('SELECT selected FROM "RepositoryConnection"')).rows[0]
        .selected,
    ).toBe(true);
  });
  it("does not use stale authority when a scope change and takeover race", async () => {
    // A single connection identifies this handler without instrumenting Prisma.
    const handlerBackend = await oldHandlerPool.query<{ pid: number }>(
      "SELECT pg_backend_pid() AS pid",
    );
    const handlerPid = handlerBackend.rows[0]?.pid;
    if (handlerPid === undefined)
      throw new Error("repository_handler_backend_missing");
    const e = envelope("repo-scope-race");
    const previous = await beginFencedWebhookDelivery(
      prisma,
      {
        deliveryId: e.deliveryId,
        eventName: e.eventName,
        action: e.payload.action,
        installationId: "123",
        payloadHash: e.payloadHash,
        normalizedEvent: {
          type: "github.repository",
          version: 1,
          installationId: String(e.payload.installation.id),
          repositoryId: String(e.payload.repository.id),
          repositoryFullName: e.payload.repository.full_name,
          action: e.payload.action,
          defaultBranch: null,
          visibility: "public",
          archived: e.payload.repository.archived,
        },
      },
      owner,
      10000,
      "d".repeat(64),
    );
    let entered!: (pid: number) => void;
    let release!: () => void;
    const enteredPromise = new Promise<number>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const authorityWriter = prisma.$transaction(
      async (tx) => {
        const [writerBackend] = await tx.$queryRaw<{ pid: number }[]>(
          Prisma.sql`SELECT pg_backend_pid() AS pid`,
        );
        if (!writerBackend)
          throw new Error("repository_writer_backend_missing");
        await acquireCurrentScopeGuards(tx, [
          { scope: "global", mode: "exclusive" },
        ]);
        await tx.$executeRaw(
          Prisma.sql`UPDATE "RepositoryConnection" SET "fullName" = 'test/new' WHERE id = 'repo'`,
        );
        entered(writerBackend.pid);
        await gate;
      },
      { isolationLevel: "ReadCommitted" },
    );
    let oldHandler: Promise<unknown> | undefined = undefined;
    try {
      const writerPid = await Promise.race([
        enteredPromise,
        authorityWriter.then(() => {
          throw new Error("repository_writer_ended_before_entry");
        }),
      ]);
      oldHandler = new PrismaRepositoryWebhookHandler(oldHandlerPrisma)
        .handleFencedGitHubRepositoryWebhook(e, previous)
        .then(
          () => null,
          (error: unknown) => error,
        );
      let waiting = false;
      for (let i = 0; i < 80 && !waiting; i++) {
        waiting =
          (
            await pool.query<{ waiting: boolean }>(
              `SELECT EXISTS (
                SELECT 1 FROM pg_locks
                WHERE pid = $1
                  AND locktype = 'advisory'
                  AND NOT granted
                  AND $2::int = ANY(pg_blocking_pids(pid))
              ) AS waiting`,
              [handlerPid, writerPid],
            )
          ).rows[0]?.waiting === true;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(waiting).toBe(true);
      await pool.query(
        'UPDATE "GitHubWebhookFence" SET "leaseUntil"=clock_timestamp()-interval \'1 second\' WHERE "deliveryId"=$1',
        [e.deliveryId],
      );
      expect(
        await reclaimWebhookFence(prisma, previous, "c".repeat(64), 10000),
      ).not.toBeNull();
    } finally {
      release();
      await Promise.allSettled([authorityWriter, oldHandler]);
    }
    await authorityWriter;
    const oldResult = await oldHandler;
    expect(oldResult).toBeInstanceOf(Error);
    expect(oldResult).toMatchObject({ message: "webhook_fence_stale" });
    expect(
      (
        await pool.query(
          'SELECT selected,"fullName" FROM "RepositoryConnection"',
        )
      ).rows[0],
    ).toEqual({ selected: true, fullName: "test/new" });
    expect(
      (
        await pool.query(
          'SELECT status::text FROM "GitHubWebhookDelivery" WHERE "deliveryId"=$1',
          [e.deliveryId],
        )
      ).rows[0].status,
    ).toBe("processing");
  });
  it("preserves ordinary repository removal", async () => {
    await new PrismaRepositoryWebhookHandler(
      prisma,
    ).handleGitHubRepositoryWebhook(envelope("ordinary-writer"));
    expect(
      (
        await pool.query(
          "SELECT selected FROM \"RepositoryConnection\" WHERE id='repo'",
        )
      ).rows[0].selected,
    ).toBe(false);
  });

  type MutationInput = {
    ownerHash: string;
    appIdentityHash: string;
    generation: bigint;
    payloadHash: string;
    repositoryId: string;
    workspaceId: string;
    installationId: string | null;
    identityId: string | null;
    syncedAt: string | null;
    selected: boolean;
    nextSyncedAt: string;
    mutation: unknown;
  };
  async function apply(
    tx: Prisma.TransactionClient,
    claim: FencedDelivery,
    overrides: Partial<MutationInput> = {},
  ) {
    const input: MutationInput = {
      ...claim,
      payloadHash: "hash",
      repositoryId: "repo",
      workspaceId: "workspace",
      installationId: "inst",
      identityId: null,
      syncedAt: null,
      selected: true,
      nextSyncedAt: "2026-11-28T00:00:00.123Z",
      mutation: { kind: "metadata", fields: { defaultBranch: "trunk" } },
      ...overrides,
    };
    return tx.$queryRaw`
      SELECT rr_repository_webhook_apply(
        ${claim.deliveryId}::text, ${input.ownerHash}::text, ${input.appIdentityHash}::text,
        ${input.generation}::bigint, ${input.payloadHash}::text,
        ${input.repositoryId}::text, ${input.workspaceId}::text, ${input.installationId}::text,
        ${input.identityId}::text, ${input.syncedAt}::timestamp without time zone,
        ${input.selected}::boolean, ${input.nextSyncedAt}::timestamp without time zone,
        ${JSON.stringify(input.mutation)}::jsonb
      ) AS affected
    `;
  }
  async function mutationClaim(repositoryId = "456") {
    await pool.query(
      'UPDATE "RepositoryConnection" SET selected=true,"lastSyncedAt"=NULL,"defaultBranch"=\'main\'',
    );
    return beginFencedWebhookDelivery(
      prisma,
      {
        deliveryId: "authority-" + randomBytes(8).toString("hex"),
        eventName: "repository",
        action: "edited",
        installationId: "123",
        payloadHash: "hash",
        normalizedEvent: { repositoryId },
      },
      owner,
      10000,
      "d".repeat(64),
    );
  }
  async function snapshot() {
    return (await pool.query('SELECT * FROM "RepositoryConnection"')).rows;
  }
  const invalidMutations: ReadonlyArray<
    readonly [string, Partial<MutationInput>]
  > = [
    ["owner", { ownerHash: "b".repeat(64) }],
    ["app", { appIdentityHash: "c".repeat(64) }],
    ["generation", { generation: 2n }],
    ["payload", { payloadHash: "different" }],
    ["repository", { repositoryId: "different" }],
    ["workspace", { workspaceId: "different" }],
    ["installation", { installationId: null }],
    ["identity", { identityId: "different" }],
    ["timestamp", { syncedAt: "2026-11-27T00:00:00Z" }],
    ["selection CAS", { selected: false }],
    [
      "selection promotion",
      { mutation: { kind: "metadata", fields: { selected: true } } },
    ],
    [
      "tenant reassignment",
      { mutation: { kind: "metadata", fields: { workspaceId: "different" } } },
    ],
    [
      "lifecycle authority",
      {
        mutation: {
          kind: "metadata",
          fields: { lifecycleResolutionMode: "managed" },
        },
      },
    ],
    [
      "extra operation key",
      { mutation: { kind: "unselect", selected: false } },
    ],
    ["unknown operation", { mutation: { kind: "delete" } }],
    ["empty metadata", { mutation: { kind: "metadata", fields: {} } }],
    [
      "null metadata value",
      { mutation: { kind: "metadata", fields: { defaultBranch: null } } },
    ],
    [
      "invalid visibility",
      { mutation: { kind: "metadata", fields: { visibility: "secret" } } },
    ],
  ];
  it.each(invalidMutations)(
    "rejects %s without any repository mutation",
    async (_name, overrides) => {
      const claim = await mutationClaim();
      const before = await snapshot();
      await expect(
        runWebhookFencedDatabaseEffect(
          prisma,
          claim,
          (tx) => apply(tx, claim, overrides),
          "processing",
          (tx) =>
            acquireCurrentScopeGuards(tx, [
              { scope: "global", mode: "exclusive" },
            ]),
        ),
      ).rejects.toThrow(
        /repository_webhook_(fence_invalid|binding_cas_failed|mutation_invalid)/u,
      );
      expect(await snapshot()).toEqual(before);
      expect(
        (
          await pool.query(
            'SELECT "effectTransactionId" FROM "GitHubWebhookFence" WHERE "deliveryId"=$1',
            [claim.deliveryId],
          )
        ).rows[0]?.effectTransactionId,
      ).toBeNull();
    },
  );
  it("rejects a valid claim outside its effect transaction", async () => {
    const claim = await mutationClaim();
    const before = await snapshot();
    await expect(prisma.$transaction((tx) => apply(tx, claim))).rejects.toThrow(
      "repository_webhook_fence_invalid",
    );
    expect(await snapshot()).toEqual(before);
  });
  it("rejects a receipt for another repository", async () => {
    const claim = await mutationClaim("457");
    const before = await snapshot();
    await expect(
      runWebhookFencedDatabaseEffect(prisma, claim, (tx) => apply(tx, claim)),
    ).rejects.toThrow("repository_webhook_identity_mismatch");
    expect(await snapshot()).toEqual(before);
  });
  it("rejects lease expiry after the outer claim check", async () => {
    const claim = await mutationClaim();
    const before = await snapshot();
    await expect(
      runWebhookFencedDatabaseEffect(prisma, claim, async (tx) => {
        await tx.$executeRaw`UPDATE "GitHubWebhookFence" SET "leaseUntil"=clock_timestamp()-interval '1 second' WHERE "deliveryId"=${claim.deliveryId}`;
        return apply(tx, claim);
      }),
    ).rejects.toThrow("repository_webhook_fence_invalid");
    expect(await snapshot()).toEqual(before);
  });
});
