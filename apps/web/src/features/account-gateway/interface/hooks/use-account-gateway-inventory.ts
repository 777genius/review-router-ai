"use client";

import { useCallback, useEffect, useRef } from "react";
import {
  useInfiniteQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import {
  accountLimitsScope,
  extractAccountLimits,
  releaseAccountLimits,
  removeAccountLimitsForConnection,
  removeAccountLimits,
} from "../../features/limits/public";
import type {
  AccountOperationView,
  AccountsBootstrap,
  AccountsPage,
  AccountsResult,
} from "../../application/account-views";
import { readAccountResult } from "../../application/account-read-result";
import { useCurrentGatewayModelAccountsCache } from "../components/gateway-model-account-options";
import { refreshPersonalAccountViews } from "../state/personal-account-state";
import {
  operationKey,
  pageKey,
} from "../state/account-gateway-operation-state";
import type { AccountGatewayManagementApi } from "../state/account-gateway-management-api";

/** Owns the authorized account inventory and its limits/readback fence. */
export function useAccountGatewayInventory({
  bootstrap,
  bootstrapReadScope,
  replacingBootstrap,
  acknowledgeBootstrap,
  api,
  personal,
  scope,
  connectOnly,
  workspaceId,
}: {
  bootstrap: AccountsBootstrap;
  bootstrapReadScope: string;
  replacingBootstrap: boolean;
  acknowledgeBootstrap(page: AccountsBootstrap["page"], scope: string): void;
  api: AccountGatewayManagementApi;
  personal: boolean;
  scope: string;
  connectOnly: boolean;
  workspaceId: string | undefined;
}) {
  const { context } = bootstrap;
  const client = useQueryClient();
  const limitsScope = accountLimitsScope(
    context,
    personal ? undefined : workspaceId,
  );
  useEffect(
    () => () => {
      releaseAccountLimits(client, limitsScope);
    },
    [client, limitsScope],
  );
  const hydratedBootstrap = useRef(bootstrap.page);
  // Initial SSR data is already authorized and installed by useInfiniteQuery.
  // Only a replacement needs asynchronous eviction/publication; resetting the
  // accepted first page on mount can discard pagination started immediately.
  const hydratedScope = useRef<string | null>(
    replacingBootstrap ? null : bootstrapReadScope,
  );
  const removedByBootstrap = new Set(
    hydratedBootstrap.current.status === "ok" && bootstrap.page.status === "ok"
      ? hydratedBootstrap.current.value.accounts
          .filter(
            (old) =>
              bootstrap.page.status === "ok" &&
              !bootstrap.page.value.accounts.some(
                (row) => row.connectionId === old.connectionId,
              ),
          )
          .map((row) => row.connectionId)
      : [],
  );
  useEffect(() => {
    if (
      hydratedBootstrap.current === bootstrap.page &&
      hydratedScope.current === bootstrapReadScope
    )
      return;
    let current = true;
    void (async () => {
      await client.cancelQueries({
        queryKey: pageKey(scope, null),
        exact: true,
      });
      if (!current) return;
      // A connect-only view draws no rows. Dropping limits here would discard a
      // fresher observation that a list beside it already shows.
      if (!connectOnly) await removeAccountLimits(client, limitsScope);
      if (!current) return;
      const first = extractAccountLimits(client, limitsScope, bootstrap.page);
      hydratedBootstrap.current = bootstrap.page;
      hydratedScope.current = bootstrapReadScope;
      client.setQueryData<
        InfiniteData<AccountsResult<AccountsPage>, string | null>
      >(pageKey(scope, null), { pages: [first], pageParams: [null] });
      // Publish the authorized inventory before clearing the replacement fence.
      acknowledgeBootstrap(bootstrap.page, bootstrapReadScope);
    })();
    return () => {
      current = false;
    };
  }, [
    client,
    limitsScope,
    bootstrap.page,
    bootstrapReadScope,
    acknowledgeBootstrap,
    scope,
    connectOnly,
  ]);
  useEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        const key = event.query.queryKey;
        // A terminal receipt alone does not prove the displayed inventory has
        // crossed the reconnect fence. Unblock only after its authorized reread.
        if (
          key[0] !== "gateway-accounts" ||
          key[1] !== scope ||
          key[2] !== "page" ||
          event.type !== "updated" ||
          event.action.type !== "success"
        )
          return;
        for (const activity of client
          .getQueryCache()
          .findAll({ queryKey: ["account-lifecycle-activity", context] })) {
          const pending = activity.state.data as
            | { limitsReconnectNonce?: string }
            | undefined;
          if (!pending?.limitsReconnectNonce) continue;
          const result = client.getQueryData<
            AccountsResult<AccountOperationView>
          >(operationKey(scope, pending.limitsReconnectNonce));
          if (
            result &&
            (result.status !== "ok" ||
              ["applied", "rejected"].includes(result.value.state))
          )
            client.removeQueries({ queryKey: activity.queryKey, exact: true });
        }
      }),
    [client, context, scope],
  );
  async function fenceReconnect(nonce: string, connectionId: string) {
    client.setQueryData(["account-lifecycle-activity", context, connectionId], {
      pending: true,
      limitsReconnectNonce: nonce,
    });
    await removeAccountLimitsForConnection(client, connectionId);
  }
  const optionsCache = useCurrentGatewayModelAccountsCache();
  const page = useInfiniteQuery({
    queryKey: pageKey(scope, null),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      readAccountResult(api.listGatewayAccounts(context, pageParam)).then(
        (result) => {
          if (signal.aborted)
            throw new Error("Account inventory read canceled");
          return extractAccountLimits(client, limitsScope, result);
        },
      ),
    initialData: () => ({
      pages: [extractAccountLimits(client, limitsScope, bootstrap.page)],
      pageParams: [null],
    }),
    getNextPageParam: (result) =>
      result.status === "ok" ? result.value.nextCursor : null,
    enabled: Boolean(context),
    staleTime: 15000,
    retry: false,
  });
  const refresh = useCallback(async () => {
    // A personal connection, including one made in the Add dialog, also changes
    // the owner's sources, access summaries, the workspace overview and the
    // workspace's own list in the same view; that refresh covers this list and
    // the viewer's model options too.
    if (personal) return refreshPersonalAccountViews(client, context);
    // Refresh every already displayed page with exact keys; no unrelated dashboard cache.
    await Promise.all(
      client
        .getQueryCache()
        .findAll({ queryKey: ["gateway-accounts", scope, "page"] })
        .map((query) =>
          client.invalidateQueries({ queryKey: query.queryKey, exact: true }),
        ),
    );
    await optionsCache?.refresh();
  }, [client, scope, personal, context, optionsCache]);
  const visiblePages =
    hydratedBootstrap.current !== bootstrap.page
      ? [bootstrap.page]
      : page.data.pages;
  const loaded = visiblePages.filter((result) => result.status === "ok");
  const failure = visiblePages.find((result) => result.status !== "ok");
  const data = failure
    ? failure
    : loaded.length
      ? {
          status: "ok" as const,
          value: {
            ...loaded[0]!.value,
            accounts: [
              ...new Map(
                loaded
                  .flatMap((result) => result.value.accounts)
                  .map((account) => [account.connectionId, account]),
              ).values(),
            ],
            profiles: [
              ...new Map(
                loaded
                  .flatMap((result) => result.value.profiles)
                  .map((profile) => [profile.id, profile]),
              ).values(),
            ],
          },
        }
      : failure;

  return {
    client,
    limitsScope,
    removedByBootstrap,
    page,
    failure,
    data,
    refresh,
    fenceReconnect,
  };
}

export type AccountGatewayInventory = ReturnType<
  typeof useAccountGatewayInventory
>;
