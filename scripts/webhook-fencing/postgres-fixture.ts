import type { Pool, PoolConfig } from "pg";
export const webhookFenceDatabaseName = "rr_webhook_fence_test";
export function webhookFencePostgresConfig(
  environment: NodeJS.ProcessEnv = process.env,
): { enabled: boolean; connection: PoolConfig } {
  const value = environment.REVIEW_ROUTER_WEBHOOK_FENCE_TEST_DATABASE_URL;
  const socket = environment.REVIEW_ROUTER_WEBHOOK_FENCE_TEST_SOCKET;
  if (value) {
    const url = new URL(value);
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
      url.pathname !== `/${webhookFenceDatabaseName}` ||
      [...url.searchParams.keys()].some((key) => key !== "schema")
    )
      throw new Error("webhook_fence_disposable_database_url_required");
    return { enabled: true, connection: { connectionString: value } };
  }
  if (socket && !socket.startsWith("/"))
    throw new Error("webhook_fence_absolute_test_socket_required");
  return {
    enabled: Boolean(socket),
    connection: {
      host: socket ?? "127.0.0.1",
      user: "postgres",
      database: webhookFenceDatabaseName,
    },
  };
}
export const webhookFencePostgres = webhookFencePostgresConfig();
export async function assertWebhookFenceTestDatabase(pool: Pool) {
  if (
    !webhookFencePostgres.enabled ||
    (await pool.query("SELECT current_database() AS name")).rows[0]?.name !==
      webhookFenceDatabaseName
  )
    throw new Error("disposable_test_database_required");
}

/** The routine from migration 000135, bound to a suite's own schema. */
export async function createRepositoryLockRoutine(pool: Pool, schema: string) {
  await pool.query(`CREATE FUNCTION "${schema}".rr_review_run_checkout_repository_lock(
      p_workspace_id text, p_repository_connection_id text)
    RETURNS TABLE(id text) LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
      SELECT repository."id" FROM "${schema}"."RepositoryConnection" AS repository
      WHERE repository."workspaceId" = p_workspace_id
        AND repository."id" = p_repository_connection_id
      FOR SHARE OF repository $$`);
}
