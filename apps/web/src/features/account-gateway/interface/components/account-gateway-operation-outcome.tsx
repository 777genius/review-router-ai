"use client";

import { operationStateText } from "../../application/account-connection-presentation";
import type { AccountOperationView } from "../../application/account-views";
import type { ManagementScope } from "./account-gateway-connection-context";
import { AccountStatusLine } from "./account-status-icon";

/** The status line of one request and what it means for the next step. */
export function OperationOutcome({
  state,
  expired,
  unconfirmedSignIn,
  providerLabel,
  signIn,
  attached,
  managementScope,
}: {
  state: AccountOperationView["state"] | "unresolved";
  /** A waiting sign-in that was not completed in time. */
  expired: boolean;
  /** A new sign-in that ended without a connection. */
  unconfirmedSignIn: boolean;
  providerLabel: string | undefined;
  signIn: boolean;
  attached: boolean;
  managementScope: ManagementScope;
}) {
  return (
    <>
      <div className={state === "applied" ? "text-emerald-300" : undefined}>
        <AccountStatusLine
          kind={
            state === "applied"
              ? "ready"
              : state === "pending"
                ? expired
                  ? "attention"
                  : "confirming"
                : state === "rejected" || unconfirmedSignIn
                  ? "attention"
                  : "unknown"
          }
          text={
            expired
              ? "Expired"
              : unconfirmedSignIn
                ? "Not connected"
                : operationStateText(state)
          }
        />
      </div>
      {state === "applied" ? (
        <p className="text-sm text-slate-400">
          {signIn ? "Sign-in complete." : "Request completed."}{" "}
          {attached
            ? null
            : managementScope === "personal"
              ? "Organization access can be granted separately via Access."
              : "Availability for reviews depends on workspace access and model selection."}
        </p>
      ) : expired ? (
        <p className="text-sm text-slate-400">
          This sign-in was not completed in time. Hide it and start again.
        </p>
      ) : state === "pending" ? (
        <p className="text-sm text-slate-400">
          Waiting for provider confirmation. This page checks automatically; you
          can close it and return to this request.
        </p>
      ) : unconfirmedSignIn ? (
        <p className="text-sm text-slate-400">
          This sign-in did not add a connection. Usually the{" "}
          {providerLabel ?? "provider"} login you used is already connected,
          because each login can be connected only once, or the sign-in was not
          finished. To add a new account, sign in again with a different login.
        </p>
      ) : state === "unknown" ? (
        <p className="text-sm text-slate-400">
          The result is not confirmed yet. It is checked again automatically for
          a few minutes. If nothing changes, hide it and start again.
        </p>
      ) : null}
    </>
  );
}
