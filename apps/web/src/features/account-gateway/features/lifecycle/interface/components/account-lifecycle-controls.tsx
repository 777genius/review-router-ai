"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { QueryClient, useMutation, useQuery } from "@tanstack/react-query";
import { Button, Dialog } from "@reviewrouter/ui";
import type {
  AccountLifecycleApi,
  AccountLifecycleRequest,
  AccountLifecycleView,
} from "../../application/account-lifecycle-request";
import {
  AccountMenuItem,
  accountMenuItemClass,
  useAccountMenuReturnFocus,
} from "./account-actions-menu";
import { AccountUsageWarning } from "../../../../../account-metadata/ui";
import type { AccountView, AccountsResult } from "../../../../public";
import { accountsCopy } from "../../../../public";
import type { AccountUsageView } from "../../../../../account-metadata/public";
import {
  type Action,
  terminal,
  actionText,
  resultText,
} from "../../application/account-lifecycle-outcome";
import {
  type Journal,
  uuid,
  restore,
} from "../state/account-lifecycle-journal";
import { refreshScopes } from "../state/account-lifecycle-query-refresh";

export function AccountLifecycleControls({
  account,
  context,
  workspaceId,
  client,
  api,
  accessSummary,
  usage,
}: {
  account: AccountView;
  context: string;
  workspaceId: string;
  client: QueryClient;
  api: AccountLifecycleApi;
  accessSummary?:
    | { organizationCount: number; hasRestrictedAccess: boolean }
    | undefined;
  usage?: AccountUsageView | undefined;
}) {
  const menuReturnFocus = useAccountMenuReturnFocus();
  const cancel = useRef<HTMLButtonElement>(null);
  const [selection, setSelection] = useState<{
    label: string;
    workspaceId: string;
    request: Omit<AccountLifecycleRequest, "nonce">;
  } | null>(null);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [journal, setJournal] = useState<Journal | null>(null);
  const current = useRef<Journal | null>(null);
  const busyRef = useRef(false);
  const readBarrier = useRef(0);
  const [uncertainContinuation, setUncertainContinuation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");
  const [authorityDenied, setAuthorityDenied] = useState(false);
  const storageKey = `rr-account-lifecycle:${context}:${account.connectionId}`;
  const owned =
    (account.canManage === true || account.isOwnedByViewer === true) &&
    Boolean(context && workspaceId);
  const publish = useCallback(
    (value: Journal) => {
      current.current = value;
      setJournal(value);
      client.setQueryData(
        ["account-lifecycle-activity", context, account.connectionId],
        {
          pending: !terminal(value.receipt),
          action: value.receipt?.action ?? value.request?.action,
        },
      );
      try {
        if (terminal(value.receipt)) {
          sessionStorage.removeItem(storageKey);
          return;
        }
        sessionStorage.setItem(
          storageKey,
          JSON.stringify({
            connectionId: value.connectionId,
            workspaceId: value.workspaceId,
            request: value.request,
            operationId: value.operationId,
          }),
        );
      } catch {
        /* Preserve the mounted original; read-only recovery remains safe. */
      }
    },
    [account.connectionId, client, context, storageKey],
  );
  useEffect(() => {
    if (!owned) {
      setLoaded(true);
      return;
    }
    try {
      const prior =
        current.current ?? restore(storageKey, account.connectionId);
      const serverOperation = account.lifecycle?.operationId;
      const next =
        serverOperation &&
        (!prior ||
          (terminal(prior.receipt) && serverOperation !== prior.operationId))
          ? {
              connectionId: account.connectionId,
              workspaceId,
              operationId: serverOperation,
            }
          : prior;
      if (next) publish(next);
      setLoaded(true);
    } catch {
      setMessage(
        "Could not restore the original operation. Check access to this tab's storage.",
      );
    }
  }, [
    account.connectionId,
    account.lifecycle?.operationId,
    owned,
    publish,
    storageKey,
    workspaceId,
  ]);
  const pending = !!journal && !terminal(journal.receipt);
  const readKey = [
    "account-lifecycle-operation",
    context,
    account.connectionId,
    journal?.request?.nonce ?? journal?.operationId ?? "none",
  ] as const;
  const mutation = useMutation(
    {
      mutationKey: [
        "account-lifecycle-mutation",
        context,
        account.connectionId,
      ],
      mutationFn: (original: Journal) =>
        api.mutate(context, original.workspaceId, original.request!),
      retry: false,
      gcTime: 0,
    },
    client,
  );
  const continuation = useMutation(
    {
      mutationKey: [
        "account-lifecycle-continue",
        context,
        account.connectionId,
      ],
      mutationFn: (original: Journal) =>
        api.continue(context, original.workspaceId, original.operationId!),
      retry: false,
      gcTime: 0,
    },
    client,
  );
  const read = useQuery(
    {
      queryKey: readKey,
      queryFn: () => {
        const original = current.current!;
        return api.read(
          context,
          original.workspaceId,
          original.operationId
            ? { operationId: original.operationId }
            : { nonce: original.request!.nonce },
        );
      },
      enabled: owned && loaded && pending && !busy,
      staleTime: 0,
      refetchOnMount: "always",
      retry: false,
      refetchInterval: (query) => {
        const result = query.state.data;
        return pending &&
          result?.status !== "denied" &&
          result?.status !== "invalid"
          ? 3000
          : false;
      },
    },
    client,
  );
  const accept = useCallback(
    async (result: AccountsResult<AccountLifecycleView>) => {
      const original = current.current;
      if (!original) return;
      if (result.status !== "ok") {
        if (result.status === "denied" || result.status === "invalid")
          setAuthorityDenied(true);
        setMessage(
          result.status === "denied"
            ? "Read access changed. The original operation is preserved; no new request was sent."
            : "Outcome not confirmed yet. Check the original operation.",
        );
        return;
      }
      setAuthorityDenied(false);
      const receipt = result.value;
      if (
        !uuid.test(receipt.nonce) ||
        !receipt.operationId ||
        ![
          "fencing",
          "ready",
          "submitted",
          "unknown",
          "rejected",
          "applied",
        ].includes(receipt.phase) ||
        typeof receipt.closureComplete !== "boolean"
      ) {
        setMessage("The response does not confirm the original operation.");
        return;
      }
      if (
        (original.request &&
          (receipt.nonce !== original.request.nonce ||
            receipt.action !== original.request.action)) ||
        (original.operationId && receipt.operationId !== original.operationId)
      ) {
        setMessage("The response does not confirm the original operation.");
        return;
      }
      const progress = {
        fencing: 0,
        ready: 1,
        submitted: 2,
        unknown: 2,
        rejected: 3,
        applied: 3,
      };
      if (
        original.receipt &&
        progress[receipt.phase] < progress[original.receipt.phase]
      )
        return;
      setUncertainContinuation(false);
      if (
        (terminal(original.receipt) && !terminal(receipt)) ||
        JSON.stringify(original.receipt) === JSON.stringify(receipt)
      )
        return;
      publish({ ...original, operationId: receipt.operationId, receipt });
      setMessage(resultText(receipt));
      const deleted =
        receipt.action === "delete" &&
        receipt.phase === "applied" &&
        receipt.closureComplete;
      await refreshScopes(
        client,
        context,
        account.connectionId,
        deleted ? "deleted" : "refresh",
      );
      if (deleted) {
        const heading =
          document.getElementById("personal-accounts-panel-title") ??
          document.getElementById("workspace-accounts-title");
        if (heading) {
          heading.tabIndex = -1;
          requestAnimationFrame(() => heading.focus());
        }
      }
    },
    [account.connectionId, client, context, publish],
  );
  useEffect(() => {
    if (read.data && !busy && read.dataUpdatedAt > readBarrier.current) {
      void accept(read.data).catch(() =>
        setMessage(
          "Could not refresh the details. The original operation is preserved.",
        ),
      );
    }
  }, [accept, busy, read.data, read.dataUpdatedAt]);
  async function sendOriginal(original: Journal) {
    if (!original.request || busyRef.current) return;
    readBarrier.current = Date.now();
    busyRef.current = true;
    setBusy(true);
    publish(original);
    try {
      await refreshScopes(client, context, account.connectionId, "pending");
      let result: AccountsResult<AccountLifecycleView>;
      try {
        result = await mutation.mutateAsync(original);
      } catch {
        result = { status: "unavailable" };
      }
      await client.cancelQueries({
        queryKey: [
          "account-lifecycle-operation",
          context,
          account.connectionId,
        ],
        exact: false,
      });
      await accept(result);
      if (result.status !== "ok")
        await refreshScopes(client, context, account.connectionId, "refresh");
    } catch {
      setMessage("Outcome not confirmed yet. Check the original operation.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function continueOriginal() {
    const original = current.current;
    if (
      !original?.operationId ||
      !["fencing", "ready"].includes(original.receipt?.phase ?? "") ||
      busyRef.current
    )
      return;
    readBarrier.current = Date.now();
    setUncertainContinuation(true);
    busyRef.current = true;
    setBusy(true);
    setRecoveryOpen(true);
    try {
      let result: AccountsResult<AccountLifecycleView>;
      await client.cancelQueries({
        queryKey: [
          "account-lifecycle-operation",
          context,
          account.connectionId,
        ],
      });
      try {
        result = await continuation.mutateAsync(original);
      } catch {
        result = { status: "unavailable" };
      }
      await client.cancelQueries({
        queryKey: [
          "account-lifecycle-operation",
          context,
          account.connectionId,
        ],
      });
      await accept(result);
    } catch {
      setMessage("Outcome not confirmed yet. Check the original operation.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function confirm() {
    if (!selection || pending || busyRef.current) return;
    const request = { ...selection.request, nonce: crypto.randomUUID() };
    const original: Journal = {
      connectionId: account.connectionId,
      workspaceId: selection.workspaceId,
      request,
    };
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(original));
    } catch {
      setMessage(
        "Operation not sent: could not save its original identifier in this tab.",
      );
      return;
    }
    await sendOriginal(original);
  }
  function open(action: Action) {
    if (pending) return;
    current.current = null;
    setJournal(null);
    setMessage("");
    setSelection({
      label: account.label,
      workspaceId,
      request: {
        action,
        connectionId: account.connectionId,
        mirrorRevision: account.mirrorRevision,
        gatewayRevision: account.gatewayRevision,
        authorizationEpoch: account.authorizationEpoch!,
      },
    });
  }
  const actions =
    !authorityDenied &&
    owned &&
    account.lifecycle?.status === "available" &&
    !pending &&
    loaded &&
    Number.isSafeInteger(account.authorizationEpoch) &&
    account.authorizationEpoch! > 0
      ? (["suspend", "resume", "delete"] as const).filter((action) =>
          account.allowedActions?.includes(action),
        )
      : [];
  if (!owned || !context || !workspaceId) return null;
  return (
    <>
      {actions.map((action) => (
        <AccountMenuItem key={action}>
          <Button
            variant="ghost"
            size="sm"
            className={
              action === "delete"
                ? `text-rose-300 ${accountMenuItemClass}`
                : accountMenuItemClass
            }
            onClick={() => open(action)}
          >
            {actionText(action)}
          </Button>
        </AccountMenuItem>
      ))}
      {journal ? (
        <AccountMenuItem>
          <Button
            variant="ghost"
            size="sm"
            className={accountMenuItemClass}
            disabled={busy || read.isFetching}
            title={
              busy || read.isFetching
                ? "Checking the original operation — please wait."
                : undefined
            }
            onClick={() => {
              setRecoveryOpen(true);
              void read.refetch();
            }}
          >
            Check original operation
          </Button>
        </AccountMenuItem>
      ) : null}
      {(journal?.receipt?.phase === "ready" ||
        journal?.receipt?.phase === "fencing") &&
      journal.operationId &&
      !uncertainContinuation &&
      !authorityDenied ? (
        <AccountMenuItem>
          <Button
            variant="ghost"
            size="sm"
            className={accountMenuItemClass}
            disabled={busy}
            title={busy ? "Processing the operation — please wait." : undefined}
            onClick={() => {
              setRecoveryOpen(true);
              void continueOriginal();
            }}
          >
            Continue original action
          </Button>
        </AccountMenuItem>
      ) : null}
      {message && !journal && !selection ? (
        <p role="status" className="max-w-64 p-2 text-xs text-slate-400">
          {message}
        </p>
      ) : null}
      {account.lifecycle?.status === "support_required" ? (
        <p className="max-w-64 p-2 text-xs text-slate-400">
          Cleanup from the previous removal is not confirmed. Recovery requires
          checking the original operation.
        </p>
      ) : null}
      <Dialog.Root
        open={!!selection || recoveryOpen}
        onOpenChange={(open) => {
          if (!open) {
            setSelection(null);
            setRecoveryOpen(false);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop />
          <Dialog.Popup initialFocus={cancel} finalFocus={menuReturnFocus}>
            <Dialog.Title>
              {selection
                ? actionText(selection.request.action)
                : "Connection change"}{" "}
              · {selection?.label ?? account.label}
            </Dialog.Title>
            <Dialog.Description>
              {!selection
                ? "Checking the original connection-change operation. No new request is created."
                : selection?.request.action === "delete"
                  ? "This removes the ReviewRouter connection, not the account at the provider. Use of this connection in all workspace will stop. Removal is irreversible; cleanup completion is confirmed separately."
                  : selection?.request.action === "resume"
                    ? "Allow new review through the same connection and saved credentials. Only current access permissions apply; revoked access and old requests are not restored."
                    : "Stop new review through this connection in all workspace. Credentials and permissions are preserved. A request already sent to the provider may still complete."}
            </Dialog.Description>
            {selection?.request.action === "delete" ? (
              usage ? (
                <AccountUsageWarning usage={usage} />
              ) : (
                <p className="mt-3 text-sm text-amber-200">
                  Removal may stop CI and reviews. Check repository secrets and
                  the account selected in Model everywhere this connection is
                  used.
                </p>
              )
            ) : null}
            {selection?.request.action === "delete" && accessSummary ? (
              <p className="mt-3 text-sm">
                Organizations with visible access:{" "}
                {accessSummary.organizationCount}.
                {accessSummary.hasRestrictedAccess
                  ? ` ${accountsCopy.privacy}.`
                  : ""}
              </p>
            ) : null}
            {journal || message ? (
              <p role="status" className="mt-4 text-sm">
                {message ||
                  resultText(journal?.receipt, journal?.request?.action)}
              </p>
            ) : null}
            <Dialog.Footer>
              <Button
                ref={cancel}
                variant="outline"
                onClick={() => {
                  setSelection(null);
                  setRecoveryOpen(false);
                }}
              >
                {pending || terminal(journal?.receipt) ? "Close" : "Cancel"}
              </Button>
              {pending &&
              (journal?.receipt?.phase === "ready" ||
                journal?.receipt?.phase === "fencing") &&
              journal.operationId &&
              !uncertainContinuation &&
              !authorityDenied ? (
                <Button
                  disabled={busy}
                  title={
                    busy ? "Processing the operation — please wait." : undefined
                  }
                  onClick={() => void continueOriginal()}
                >
                  Continue original action
                </Button>
              ) : null}
              {pending ? (
                <Button
                  variant="outline"
                  disabled={busy || read.isFetching}
                  title={
                    busy || read.isFetching
                      ? "Checking the original operation — please wait."
                      : undefined
                  }
                  onClick={() => void read.refetch()}
                >
                  Check original operation
                </Button>
              ) : terminal(journal?.receipt) ? null : (
                <Button
                  className={
                    selection?.request.action === "delete"
                      ? "border-rose-400/50 text-rose-200"
                      : undefined
                  }
                  disabled={busy || !selection}
                  title={
                    busy
                      ? "Processing the operation — please wait."
                      : !selection
                        ? "Select an action first."
                        : undefined
                  }
                  onClick={() => void confirm()}
                >
                  {selection?.request.action === "delete"
                    ? "Remove connection permanently"
                    : "Confirm"}
                </Button>
              )}
            </Dialog.Footer>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
