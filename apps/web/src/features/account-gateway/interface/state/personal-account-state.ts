import type { QueryClient } from "@tanstack/react-query";
import { rereadQueries } from "../../../dashboard-mutations/public";

export const keys = {
  sources: (scope: string) => ["personal-accounts", scope, "sources"] as const,
  grants: (scope: string, sourceId: string) =>
    ["personal-accounts", scope, "grants", sourceId] as const,
  accessSummaries: (scope: string, sourceIds: readonly string[]) =>
    ["personal-accounts", scope, "access-summaries", ...sourceIds] as const,
  organizations: (scope: string, sourceIds: readonly string[]) =>
    ["personal-accounts", scope, "organizations", ...sourceIds] as const,
  operation: (scope: string, nonce: string) =>
    ["personal-accounts", scope, "operation", nonce] as const,
};

export const noncePattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export type PairContext = { sourceId: string; workspaceId: string } & (
  | { kind: "attach" }
  | { kind: "revoke"; bindingId: string }
);
export function savedPairs(
  key: string,
  nonces: readonly string[],
): Record<string, PairContext> {
  const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? "{}");
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  const result: Record<string, PairContext> = {};
  for (const nonce of nonces) {
    const pair = (saved as Record<string, unknown>)[nonce];
    if (!pair || typeof pair !== "object") continue;
    const value = pair as Record<string, unknown>;
    if (
      typeof value.sourceId !== "string" ||
      typeof value.workspaceId !== "string" ||
      value.sourceId.length > 256 ||
      value.workspaceId.length > 256
    )
      continue;
    if (value.kind === "attach")
      result[nonce] = {
        kind: "attach",
        sourceId: value.sourceId,
        workspaceId: value.workspaceId,
      };
    if (
      value.kind === "revoke" &&
      typeof value.bindingId === "string" &&
      value.bindingId.length <= 256
    )
      result[nonce] = {
        kind: "revoke",
        sourceId: value.sourceId,
        workspaceId: value.workspaceId,
        bindingId: value.bindingId,
      };
  }
  return result;
}
export function workspaceKey(): string {
  return typeof window === "undefined"
    ? ""
    : (new URL(window.location.href).searchParams.get("workspace") ?? "");
}

export async function refreshPersonalAccountViews(
  client: QueryClient,
  scope: string,
) {
  await rereadQueries(
    client,
    (key) =>
      (key[0] === "personal-accounts" &&
        key[1] === scope &&
        ["sources", "grants", "organizations", "access-summaries"].includes(
          String(key[2]),
        )) ||
      (["accounts-overview", "account-options", "account-option"].includes(
        String(key[0]),
      ) &&
        typeof key[1] === "string" &&
        key[1].startsWith(`${scope}:workspace:`)) ||
      // Connection management pages of the owner and of the workspace in the
      // same list: a detach or attach changes the actions their rows offer.
      (key[0] === "gateway-accounts" && key[2] === "page"),
  );
}
