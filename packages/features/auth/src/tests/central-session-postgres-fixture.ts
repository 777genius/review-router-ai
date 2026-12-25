import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaCentralSessionStore } from "../infrastructure/prisma/prisma-central-session-store";
import type { CentralAdmissionFacts } from "../domain/central-session";

export const centralTestConsumerId = "TEST_central_auth_consumer";

export interface CentralSessionTestDatabase {
  readonly name: string;
  readonly sql: Pool;
  readonly prisma: PrismaClient;
  readonly store: PrismaCentralSessionStore;
  close(): Promise<void>;
}

export async function createCentralSessionTestDatabase(
  adminUrl: string,
  beforeMigration?: (sql: Pool) => Promise<void>,
): Promise<CentralSessionTestDatabase> {
  const url = new URL(adminUrl);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new Error("disposable_loopback_database_required");
  }
  const name = "TEST_central_auth_" + randomUUID().replaceAll("-", "");
  const admin = new Pool({ connectionString: url.toString(), max: 1 });
  let created = false;
  let sql: Pool | undefined;
  let prisma: PrismaClient | undefined;
  const close = async (): Promise<void> => {
    const results = await Promise.allSettled([
      sql?.end(),
      prisma?.$disconnect(),
    ]);
    try {
      if (created) {
        await admin.query('DROP DATABASE "' + name + '"');
        created = false;
      }
    } finally {
      await admin.end();
    }
    if (results.some((result) => result.status === "rejected")) {
      throw new Error("central_auth_fixture_cleanup_incomplete");
    }
  };
  try {
    await admin.query('CREATE DATABASE "' + name + '"');
    created = true;
    url.pathname = "/" + name;
    sql = new Pool({
      connectionString: url.toString(),
      max: 3,
      connectionTimeoutMillis: 2_000,
      query_timeout: 5_000,
    });
    prisma = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: url.toString(),
        max: 12,
        connectionTimeoutMillis: 2_000,
        options: "-c timezone=UTC",
      }),
    });
    await sql.query(
      await readFile(
        new URL("./fixtures/central-session-base.sql", import.meta.url),
        "utf8",
      ),
    );
    await beforeMigration?.(sql);
    await sql.query(
      await readFile(
        new URL(
          "../../../../platform/db/prisma/migrations/000169_central_identity_sessions/migration.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    await sql.query(
      await readFile(
        new URL(
          "../../../../platform/db/prisma/migrations/000172_central_identity_lifecycle_inbox/migration.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    await sql.query(
      await readFile(
        new URL(
          "../../../../platform/db/prisma/migrations/000174_central_owner_adoption/migration.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    await sql.query(
      await readFile(
        new URL(
          "../../../../platform/db/prisma/migrations/000196_auth_session_renewal/migration.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    return {
      name,
      sql,
      prisma,
      store: new PrismaCentralSessionStore(prisma, {
        consumerId: centralTestConsumerId,
      }),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Already-verified-boundary TEST facts, not a production admission policy. */
export async function centralAdmission(
  sql: Pool,
  override: Partial<CentralAdmissionFacts> = {},
): Promise<CentralAdmissionFacts> {
  const result = await sql.query<{ now: Date }>(
    "SELECT clock_timestamp() AS now",
  );
  const now = result.rows[0]?.now;
  if (!(now instanceof Date)) throw new Error("database_time_required");
  return {
    authorityId: "identity-test",
    authorityIncarnation: "TEST_central_auth",
    accountId: randomUUID(),
    accountRevision: 1n,
    securityEpoch: 1n,
    attachmentGeneration: 1n,
    authoritySessionId: randomUUID(),
    authenticatedAt: new Date(now.getTime() - 1_000),
    admissionExpiresAt: new Date(now.getTime() + 60_000),
    sessionDeadline: new Date(now.getTime() + 30_000),
    ...override,
  };
}
