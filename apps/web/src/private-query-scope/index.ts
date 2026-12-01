"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";

type Identity = {
  namespace: "review-statistics" | "provider-usage" | "pr-monitor";
  actorId: string;
  workspaceId: string;
  seedId: string;
  effectiveAccess?: "admin" | "member" | undefined;
};
export const privateScopeKey = (scope: Omit<Identity, "seedId">) =>
  [
    scope.namespace,
    scope.actorId,
    scope.workspaceId,
    ...(scope.effectiveAccess ? [scope.effectiveAccess] : []),
  ] as const;
export const privateSeedKey = (scope: Identity) =>
  [...privateScopeKey(scope), scope.seedId] as const;
const deniedKey = (scope: Identity) =>
  ["private-query-denied-seed", ...privateSeedKey(scope)] as const;
const consumedKey = (scope: Identity) =>
  ["private-query-consumed-seed", ...privateSeedKey(scope)] as const;
const hadDenialKey = (scope: Identity) =>
  [
    "private-query-had-denial",
    scope.namespace,
    scope.actorId,
    scope.workspaceId,
  ] as const;
const recoveryKey = (
  scope: Pick<Identity, "namespace" | "actorId" | "workspaceId">,
) =>
  [
    "private-query-recovery",
    scope.namespace,
    scope.actorId,
    scope.workspaceId,
  ] as const;

const markerGcTimeMs = 5 * 60_000;
const activeSeedLeases = new WeakMap<QueryClient, Map<string, number>>();

function seedLeaseId(scope: Identity): string {
  return JSON.stringify(privateSeedKey(scope));
}

function isSeedActive(client: QueryClient, scope: Identity): boolean {
  return (activeSeedLeases.get(client)?.get(seedLeaseId(scope)) ?? 0) > 0;
}

function retainSeed(client: QueryClient, scope: Identity): void {
  let leases = activeSeedLeases.get(client);
  if (!leases) {
    leases = new Map();
    activeSeedLeases.set(client, leases);
  }
  const key = seedLeaseId(scope);
  leases.set(key, (leases.get(key) ?? 0) + 1);
}

function releaseSeed(client: QueryClient, scope: Identity): number {
  const leases = activeSeedLeases.get(client);
  if (!leases) return 0;
  const key = seedLeaseId(scope);
  const remaining = (leases.get(key) ?? 0) - 1;
  if (remaining > 0) leases.set(key, remaining);
  else leases.delete(key);
  if (leases.size === 0) activeSeedLeases.delete(client);
  return Math.max(0, remaining);
}

function configureMarkerDefaults(client: QueryClient): void {
  // Prefix defaults avoid one QueryClient defaults entry per server-render UUID.
  client.setQueryDefaults(["private-query-consumed-seed"], {
    gcTime: markerGcTimeMs,
  });
  client.setQueryDefaults(["private-query-denied-seed"], {
    gcTime: markerGcTimeMs,
  });
  client.setQueryDefaults(["private-query-had-denial"], { gcTime: Infinity });
  client.setQueryDefaults(["private-query-recovery"], {
    gcTime: markerGcTimeMs,
  });
}

/** Only trust markers and request lifetime; feature adapters own HTTP and query policy. */
export function usePrivateQueryScope(
  identity: Identity,
  isAccessFailure: (error: unknown) => boolean,
  isScopeMismatch: (error: unknown) => boolean,
) {
  const client = useQueryClient();
  const { namespace, actorId, workspaceId, seedId, effectiveAccess } = identity;
  const [denied, setDenied] = useState(
    () => client.getQueryData(deniedKey(identity)) === true,
  );
  const [seedTrusted, setSeedTrusted] = useState(
    () =>
      client.getQueryData(hadDenialKey(identity)) !== true &&
      client.getQueryData(consumedKey(identity)) !== true &&
      !isSeedActive(client, identity),
  );
  const active = useRef(true);
  const rejected = useRef(denied);
  const isActive = useCallback(() => active.current && !rejected.current, []);
  useLayoutEffect(() => {
    active.current = true;
    const scope = { namespace, actorId, workspaceId, seedId, effectiveAccess };
    configureMarkerDefaults(client);
    // Each mounted view owns a lease. Strict Mode replay and a same-tick remount
    // acquire the next lease before the previous cleanup is allowed to retire
    // this seed's data and one-shot markers.
    retainSeed(client, scope);
    client.setQueryData(consumedKey(scope), true);
    return () => {
      active.current = false;
      queueMicrotask(() => {
        if (releaseSeed(client, scope) > 0) return;
        const queryKey = privateSeedKey(scope);
        void client.cancelQueries({ queryKey, type: "inactive" });
        client.removeQueries({ queryKey, type: "inactive" });
        client.removeQueries({ queryKey: consumedKey(scope), exact: true });
        client.removeQueries({ queryKey: deniedKey(scope), exact: true });
      });
    };
  }, [namespace, actorId, workspaceId, seedId, effectiveAccess, client]);
  useEffect(() => {
    if (!denied) return;
    // Observers may rebuild empty entries while denial unmounts their children.
    // The synchronous rejection already cancelled reads and removed private data.
    client.removeQueries({
      queryKey: privateSeedKey({
        namespace,
        actorId,
        workspaceId,
        seedId,
        effectiveAccess,
      }),
      type: "inactive",
    });
  }, [
    denied,
    namespace,
    actorId,
    workspaceId,
    seedId,
    effectiveAccess,
    client,
  ]);
  const rejectAccess = useCallback(() => {
    if (!active.current || rejected.current) return false;
    rejected.current = true;
    setDenied(true);
    const scope = { namespace, actorId, workspaceId, seedId, effectiveAccess };
    for (const key of [deniedKey(scope), hadDenialKey(scope)])
      client.setQueryData(key, true);
    const queryKey = privateScopeKey(scope);
    void client.cancelQueries({ queryKey });
    client.removeQueries({ queryKey });
    return true;
  }, [namespace, actorId, workspaceId, seedId, effectiveAccess, client]);
  const request = useCallback(
    async <T>(
      read: () => Promise<T>,
      onRejected?: (error: unknown) => void,
    ): Promise<T> => {
      try {
        const data = await read();
        if (!active.current || rejected.current)
          throw new DOMException("Request cancelled", "AbortError");
        setSeedTrusted(true);
        client.removeQueries({
          queryKey: recoveryKey({ namespace, actorId, workspaceId }),
          exact: true,
        });
        return data;
      } catch (error) {
        if (
          isAccessFailure(error) &&
          rejectAccess() &&
          isScopeMismatch(error) &&
          onRejected
        ) {
          const key = recoveryKey({ namespace, actorId, workspaceId });
          if (client.getQueryData(key) !== true) {
            client.setQueryData(key, true);
            onRejected(error);
          }
        }
        throw error;
      }
    },
    [
      isAccessFailure,
      isScopeMismatch,
      rejectAccess,
      client,
      namespace,
      actorId,
      workspaceId,
    ],
  );
  return { denied, seedTrusted, rejectAccess, request, isActive };
}
