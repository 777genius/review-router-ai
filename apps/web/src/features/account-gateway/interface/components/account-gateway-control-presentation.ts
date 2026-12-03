import type { AccountsResult } from "../../application/account-views";
import type { ManagementScope } from "./account-gateway-connection-context";

export const inputClass =
  "min-h-11 rounded-lg border border-cyan-200/20 bg-slate-950 px-3 text-cyan-50";
export const keyUnconfirmedText =
  "The key was not confirmed as saved. Use Check status to see the current state before entering it again.";
export function statusText(
  status: AccountsResult<unknown>["status"],
  managementScope: ManagementScope = "workspace",
) {
  return status === "denied"
    ? managementScope === "personal"
      ? "Sign in as the owner of this personal account."
      : "You need workspace owner or admin access."
    : status === "conflict"
      ? "The account changed. Refresh connections before trying again."
      : status === "invalid"
        ? "Check the account fields."
        : "Account management is unavailable. Refresh or check the connection later.";
}
