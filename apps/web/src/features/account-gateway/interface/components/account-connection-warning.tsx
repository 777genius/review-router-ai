import {
  neverConnected,
  notConnectedText,
} from "../../application/accounts-copy";
import type { AccountView } from "../../application/account-views";

/** A quarantined outcome does not prove whether the provider accepted sign-in. */
export function AccountConnectionWarning({
  account,
  listed,
  unsettled = false,
}: {
  account: AccountView | undefined;
  /** Connections shown with it, named as possible holders of the same login. */
  listed: readonly AccountView[];
  /** The row may be out of date: a failed reread or a change in progress. */
  unsettled?: boolean | undefined;
}) {
  if (account?.state !== "quarantined") return null;
  if (unsettled && neverConnected(account)) return null;
  return (
    <p className="mt-2 text-xs text-slate-400">
      {neverConnected(account)
        ? notConnectedText(account, listed)
        : account.authKind === "oauth"
          ? "Sign-in could not be confirmed. If this login is already connected, use that connection for reviews, or refresh its sign-in if needed. Check the connection status before trying again."
          : "Connection could not be confirmed. Check its status before trying again."}
    </p>
  );
}
