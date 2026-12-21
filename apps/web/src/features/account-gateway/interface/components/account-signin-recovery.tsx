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

export function AccountRowOperations({
  label,
  connectionId,
  nonces,
  targets,
  recoveries,
  renderOperation,
  recover,
}: {
  label: string;
  connectionId: string;
  nonces: readonly string[];
  targets: Readonly<Record<string, string>>;
  recoveries: readonly SignInRecovery[];
  renderOperation(nonce: string): React.ReactNode;
  recover(record: SignInRecovery): void;
}) {
  const matching = nonces.filter((nonce) => targets[nonce] === connectionId);
  const recoverable = recoveries.filter(
    (record) =>
      record.connectionId === connectionId && !nonces.includes(record.nonce),
  );
  if (!matching.length && !recoverable.length) return null;
  return (
    <div
      className="col-span-full space-y-2 border-t border-cyan-200/10 pt-3"
      aria-label={`Connection status for ${label}`}
    >
      {matching.map(renderOperation)}
      <AccountSignInRecovery
        records={recoverable}
        visibleNonces={nonces}
        recover={recover}
      />
    </div>
  );
}
