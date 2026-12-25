"use client";
import type { ComponentProps } from "react";
import { AccountGatewayControls } from "./account-gateway-account-controls";
import { WorkspacePersonalAccounts } from "./workspace-personal-accounts";
import type { AccountsBootstrap } from "../../application/account-views";

// Render callbacks stay in the client boundary; the RSC supplies only safe
// bootstrap data, React content and authenticated server actions.
export function WorkspaceAccountsPanel({
  bootstrap,
  ...props
}: ComponentProps<typeof WorkspacePersonalAccounts> & {
  bootstrap: AccountsBootstrap;
}) {
  if (!props.canDetach || !bootstrap.context)
    return <WorkspacePersonalAccounts {...props} />;
  return (
    <AccountGatewayControls
      hideToolbar
      bootstrap={bootstrap}
      {...(props.workspaceId ? { workspaceId: props.workspaceId } : {})}
      {...(props.api && props.scope
        ? {
            renderAccounts: (accounts, actions, status) => (
              <WorkspacePersonalAccounts
                {...props}
                managementRows={accounts}
                managementActions={actions}
                managementStatus={status}
              />
            ),
          }
        : {})}
    />
  );
}
