import { removeAccountLimitsForConnection } from "../../../limits/public";
import type { QueryClient } from "@tanstack/react-query";

function accountQueries(client: QueryClient, viewerScope: string) {
  return client
    .getQueryCache()
    .getAll()
    .filter((query) => {
      const [kind, scope] = query.queryKey;
      if (kind === "personal-accounts") return scope === viewerScope;
      if (
        ["account-options", "account-option", "accounts-overview"].includes(
          String(kind),
        )
      )
        return (
          typeof scope === "string" &&
          scope.startsWith(`${viewerScope}:workspace:`)
        );
      // This QueryClient is owned by the authenticated viewer and cleared on identity change.
      return kind === "gateway-accounts";
    });
}

export async function refreshScopes(
  client: QueryClient,
  viewerScope: string,
  connectionId: string,
  mode: "pending" | "refresh" | "deleted",
) {
  await removeAccountLimitsForConnection(client, connectionId);
  const queries = accountQueries(client, viewerScope);
  await Promise.all(
    queries.map((query) =>
      client.cancelQueries({ queryKey: query.queryKey, exact: true }),
    ),
  );
  if (mode !== "refresh")
    for (const query of queries)
      client.setQueryData(query.queryKey, (data: unknown) => {
        const transform = (value: unknown): unknown => {
          if (!value || typeof value !== "object") return value;
          if (Array.isArray(value)) return value.map(transform);
          const record = value as Record<string, unknown>;
          const detail = record.value as
            | { account?: { connectionId?: string } }
            | undefined;
          if (
            mode === "deleted" &&
            record.status === "ok" &&
            detail?.account?.connectionId === connectionId
          )
            return { status: "denied" };
          const copy = { ...record };
          for (const field of ["accounts", "sources"])
            if (Array.isArray(record[field]))
              copy[field] = record[field].flatMap(
                (raw: Record<string, unknown>) => {
                  if (
                    raw.connectionId !== connectionId &&
                    raw.sourceId !== connectionId
                  )
                    return [raw];
                  if (mode === "deleted") return [];
                  return [
                    {
                      ...raw,
                      readiness: "pending",
                      sourceOperationPending: true,
                    },
                  ];
                },
              );
          if (
            record.account &&
            typeof record.account === "object" &&
            (record.account as Record<string, unknown>).connectionId ===
              connectionId
          )
            copy.account = {
              ...record.account,
              readiness: mode === "deleted" ? "unavailable" : "pending",
              canManage: false,
            };
          for (const field of ["pages", "value"])
            if (record[field]) copy[field] = transform(record[field]);
          return copy;
        };
        return transform(data);
      });
  if (mode !== "pending")
    await Promise.all(
      queries.map((query) =>
        client.invalidateQueries({ queryKey: query.queryKey, exact: true }),
      ),
    );
}
