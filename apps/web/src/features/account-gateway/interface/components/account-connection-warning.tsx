import type { AccountView } from "../../application/account-views";

/** A quarantined outcome does not prove whether the provider accepted sign-in. */
export function AccountConnectionWarning({
  account,
}: {
  account: AccountView | undefined;
}) {
  if (account?.state !== "quarantined") return null;
  return (
    <p className="mt-2 text-xs text-slate-400">
      {account.authKind === "oauth"
        ? "Sign-in could not be confirmed. If this login is already connected, use that connection for reviews, or refresh its sign-in if needed. Check the connection status before trying again."
        : "Connection could not be confirmed. Check its status before trying again."}
    </p>
  );
}
