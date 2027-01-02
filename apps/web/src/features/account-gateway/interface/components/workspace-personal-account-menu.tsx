"use client";

import { accountLifecycleApi } from "../../adapters/outbound-http/account-lifecycle-api";
import {
  AccountLifecycleControls,
  AccountActionsMenu,
  AccountIconActions,
  AccountMenuItem,
  accountMenuItemClass,
  useAccountMenuReturnFocus,
} from "../../features/lifecycle/ui";
import type { QueryClient } from "@tanstack/react-query";
import { Button } from "@reviewrouter/ui";
import { connectionOwnerKind } from "./account-owner";
import {
  accountsCopy,
  type ConnectionOwnerKind,
} from "../../application/accounts-copy";
import type { AccountView } from "../../application/account-views";

export type DetachRequest = {
  bindingId: string;
  expectedBindingRevision: number;
};

export type DetachSelection = {
  label: string;
  ownerKind: ConnectionOwnerKind;
  request: DetachRequest;
  returnFocus: HTMLElement | null;
};

export function AccountRowMenu({
  account,
  managementRows,
  managementActions,
  canDetach,
  selectDetach,
  lifecycleContext,
  workspaceId,
  client,
}: {
  lifecycleContext: string;
  workspaceId: string;
  client: QueryClient;
  account: AccountView;
  managementRows: readonly AccountView[];
  managementActions?: ((account: AccountView) => React.ReactNode) | undefined;
  canDetach: boolean;
  selectDetach(request: DetachSelection): void;
}) {
  const managed = managementRows.find(
    (row) => row.connectionId === account.connectionId,
  );
  const binding = account.binding;
  return (
    <>
      <AccountIconActions>
        {managed && managementActions ? managementActions(managed) : null}
      </AccountIconActions>
      <AccountActionsMenu label={account.label}>
        <AccountLifecycleControls
          account={account}
          context={lifecycleContext}
          workspaceId={workspaceId ?? ""}
          client={client}
          api={accountLifecycleApi}
          usage={account.usage}
        />
        {canDetach &&
        binding?.state === "active" &&
        account.allowedActions?.includes("detach") ? (
          <DetachMenuItem
            select={(returnFocus) =>
              selectDetach({
                label: account.label,
                ownerKind: connectionOwnerKind(account),
                request: {
                  bindingId: binding.id,
                  expectedBindingRevision: binding.revision,
                },
                returnFocus,
              })
            }
          />
        ) : null}
      </AccountActionsMenu>
    </>
  );
}

// Inside the menu so the confirmation can return focus to its trigger.
function DetachMenuItem({
  select,
}: {
  select(returnFocus: HTMLElement | null): void;
}) {
  const trigger = useAccountMenuReturnFocus();
  return (
    <AccountMenuItem>
      <Button
        variant="ghost"
        size="sm"
        className={accountMenuItemClass}
        onClick={() => select(trigger?.current ?? null)}
      >
        {accountsCopy.detach}
      </Button>
    </AccountMenuItem>
  );
}
