import type {
  AccountLifecycleRequest,
  AccountLifecycleView,
} from "../../application/account-lifecycle-request";

export type Journal = {
  connectionId: string;
  workspaceId: string;
  request?: AccountLifecycleRequest;
  operationId?: string;
  receipt?: AccountLifecycleView;
};

export const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function restore(key: string, connectionId: string): Journal | null {
  const raw = sessionStorage.getItem(key);
  if (!raw) return null;
  if (raw.length > 4096) throw new Error("invalid_saved_operation");
  const value = JSON.parse(raw) as Journal;
  if (
    value.connectionId !== connectionId ||
    typeof value.workspaceId !== "string" ||
    value.workspaceId.length > 256 ||
    (!value.operationId && !value.request)
  )
    throw new Error("invalid_saved_operation");
  if (
    value.request &&
    (!uuid.test(value.request.nonce) ||
      value.request.connectionId !== connectionId ||
      !["suspend", "resume", "delete"].includes(value.request.action) ||
      ![
        value.request.mirrorRevision,
        value.request.gatewayRevision,
        value.request.authorizationEpoch,
      ].every((n) => Number.isSafeInteger(n) && n > 0))
  )
    throw new Error("invalid_saved_operation");
  if (
    value.operationId &&
    (typeof value.operationId !== "string" || value.operationId.length > 256)
  )
    throw new Error("invalid_saved_operation");
  // Persisted UI data cannot prove completion. Re-read the original operation.
  return {
    connectionId,
    workspaceId: value.workspaceId,
    ...(value.request ? { request: value.request } : {}),
    ...(value.operationId ? { operationId: value.operationId } : {}),
  };
}
