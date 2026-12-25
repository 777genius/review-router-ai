"use client";

import { useMemo, useState, type ReactNode } from "react";
import { QueryClient } from "@tanstack/react-query";
import type {
  PersonalAccountsApi,
  PersonalAccountsBootstrap,
} from "../../application/personal-accounts";
import {
  AccountGatewayControls,
  type AccountGatewayManagementApi,
  type AddConnectionToWorkspace,
} from "./account-gateway-account-controls";
import {
  PersonalAccountControls,
  type PersonalWorkspaceList,
} from "./personal-account-controls";
import { personalAccountAccessReads } from "../../adapters/outbound-http/personal-account-access-api";
import { useCurrentGatewayModelAccountsCache } from "./gateway-model-account-options";
import type { AccountsBootstrap } from "../../application/account-views";

export function PersonalAccountsPanel({
  bootstrap,
  api,
  management,
  managementApi,
  workspaceId,
  accessReadContext,
  addToWorkspace,
  connectEntry,
  workspaceList,
}: {
  bootstrap: PersonalAccountsBootstrap;
  api: PersonalAccountsApi;
  management: AccountsBootstrap;
  managementApi: AccountGatewayManagementApi;
  workspaceId?: string;
  accessReadContext?: string;
  addToWorkspace?: AddConnectionToWorkspace | undefined;
  connectEntry?: ReactNode;
  workspaceList?: PersonalWorkspaceList | undefined;
}) {
  const readApi = useMemo(
    () =>
      accessReadContext
        ? { ...api, ...personalAccountAccessReads(accessReadContext) }
        : api,
    [accessReadContext, api],
  );
  const options = useCurrentGatewayModelAccountsCache();
  const [fallback] = useState(() => new QueryClient());
  const client = options?.client ?? fallback;
  return (
    <section
      id="your-accounts"
      className="space-y-4"
      aria-label={workspaceList ? undefined : "Personal connection management"}
    >
      <AccountGatewayControls
        key={management.context}
        bootstrap={management}
        managementScope="personal"
        workspaceId={workspaceId}
        addToWorkspace={addToWorkspace}
        connectEntry={connectEntry}
        api={managementApi}
        queryClient={client}
        renderAccounts={(accounts, actions, operationStatus) => (
          <PersonalAccountControls
            bootstrap={bootstrap}
            api={readApi}
            queryClient={client}
            currentWorkspaceId={workspaceId}
            managementRows={accounts}
            managementActions={actions}
            managementStatus={operationStatus}
            workspaceList={workspaceList}
          />
        )}
      />
    </section>
  );
}
