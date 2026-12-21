"use client";

import { Button } from "@reviewrouter/ui";
import type { SignInRecovery } from "../state/account-signin-recovery";

export function AccountSignInRecovery({
  records,
  visibleNonces,
  recover,
  workspaceId,
}: {
  records: readonly SignInRecovery[];
  visibleNonces: readonly string[];
  recover(record: SignInRecovery): void;
  workspaceId?: string | undefined;
}) {
  return records
    .filter((record) => !visibleNonces.includes(record.nonce))
    .map((record) => (
      <div
        key={record.nonce}
        className="flex flex-wrap items-center gap-3 text-sm text-slate-300"
      >
        <span>
          Previous sign-in
          {record.workspaceId && record.workspaceId === workspaceId
            ? ". If confirmed, it can be added to this workspace."
            : "."}
        </span>
        <Button variant="outline" size="sm" onClick={() => recover(record)}>
          Check sign-in status
        </Button>
      </div>
    ));
}

export function AccountOperationStatuses({
  inline,
  held,
  children,
}: {
  inline: boolean;
  held: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={
        inline
          ? held
            ? "space-y-2"
            : "space-y-2 border-b border-cyan-200/10 pb-4"
          : "space-y-2 border-t border-cyan-200/10 pt-4"
      }
    >
      {!inline ? (
        <h4 className="text-sm font-semibold text-cyan-50">
          Connection status
        </h4>
      ) : null}
      {!inline ? (
        <p className="text-xs text-slate-400">
          Recent requests update automatically. You can close this view and
          return to the same request.
        </p>
      ) : null}
      {children}
    </div>
  );
}
