"use client";

import {
  type AccountProfileView,
  type CredentialImportMethod,
} from "../../../provider-catalog/public";
import { useEffect, useId, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button, Dialog } from "@reviewrouter/ui";
import { Copy, ExternalLink } from "lucide-react";
import type { ConnectWorkspaceAttachment } from "../../application/personal-accounts";
import { type OAuthCompletionPresentation } from "../../application/account-connection-presentation";
import type {
  AccountIntent,
  AccountOperationView,
  AccountsResult,
  AccountView,
} from "../../application/account-views";
import {
  AccountMenuItem,
  accountMenuItemClass,
  useAccountMenuReturnFocus,
} from "../../features/lifecycle/ui";
import {
  CredentialImportFields,
  OAuthForm,
  type OAuthFormIntent,
  validCredentialImportText,
} from "../../features/native/ui";
import type {
  AccountGatewayManagementApi,
  AddConnectionToWorkspace,
} from "./account-gateway-account-controls";
import type { ManagementScope } from "./account-gateway-connection-context";
import { inputClass, statusText } from "./account-gateway-control-presentation";

/**
 * An unconfirmed new sign-in may be a provider account that is already
 * connected: the Gateway binds one provider identity to one connection. Offer
 * the owner's matching connections so its sign-in is refreshed instead.
 */
export function ExistingSignInRefresh({
  accounts,
  profiles,
  listFailed,
  managementScope,
  begin,
  submit,
}: {
  accounts: readonly AccountView[];
  profiles: readonly AccountProfileView[];
  listFailed: boolean;
  managementScope: ManagementScope;
  begin?: ((intent: OAuthFormIntent) => Promise<void>) | undefined;
  submit?:
    | ((
        intent: Omit<AccountIntent, "nonce">,
        credential?: string,
      ) => Promise<void>)
    | undefined;
}) {
  if (accounts.length && (!begin || !submit))
    return (
      <p className="text-sm text-slate-400">
        Connections are being updated. Refreshing a sign-in will be available in
        a moment.
      </p>
    );
  if (!begin || !submit || !accounts.length)
    return (
      <p className="text-sm text-slate-400">
        {listFailed
          ? "Your connections could not be loaded. Open Connections and refresh the sign-in of the existing account there."
          : managementScope === "personal"
            ? "None of your own connections can be refreshed here. If this login is connected as an organization account, refresh it from that organization's connections."
            : "No connection of this workspace can be refreshed here. This login may be connected as a personal account or in another organization; use or refresh it there."}
      </p>
    );
  return (
    <div className="space-y-2 border-t border-cyan-200/10 pt-3">
      <p className="text-sm text-slate-400">
        Refresh the sign-in of the connection that uses this login. If it is
        connected as an organization account, refresh it there instead.
      </p>
      <ul className="space-y-2">
        {accounts.map((account) => (
          <li
            key={account.connectionId}
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <span className="text-sm text-slate-300">{account.label}</span>
            <OAuthForm
              account={account}
              profiles={profiles.filter((p) => p.id === account.profileId)}
              disabled={false}
              begin={begin}
              submit={submit}
              managementScope={managementScope}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

export type DeviceAuthorization = {
  userCode: string;
  verificationURL: string;
  expiresAt: string;
  intervalSeconds: number;
};

const connectAttachText: Record<
  Extract<ConnectWorkspaceAttachment, { status: "not_attached" }>["reason"],
  string
> = {
  not_permitted:
    "Not added to this workspace. Only workspace owners and admins can add their own connections. It stays in your connections.",
  not_connected:
    "Not added to this workspace yet. Check the connection status, then try again.",
  removed:
    "Removed from this workspace after it was added. Use Access in your connections to add it again.",
  unavailable:
    "Could not add it to this workspace. Try again, or use Access in your connections.",
};

/** Runs once per applied connect. The server action is idempotent per nonce
 * and workspace, so a remount only reads the original result back. */
export function ConnectWorkspaceAttach({
  nonce,
  addToWorkspace,
  refresh,
  onConnected,
}: {
  nonce: string;
  addToWorkspace: AddConnectionToWorkspace;
  refresh(): Promise<void>;
  onConnected?: ((bindingId: string) => void) | undefined;
}) {
  const attach = useMutation({
    mutationKey: ["connect-workspace-attach", nonce] as const,
    mutationFn: () => addToWorkspace(nonce),
    onSuccess: (result) => {
      if (result.status !== "ok" || result.value.status !== "attached") return;
      const { bindingId } = result.value;
      void refresh().finally(() => onConnected?.(bindingId));
    },
    retry: false,
    gcTime: 0,
  });
  const { mutate } = attach;
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    mutate();
  }, [mutate]);
  const result = attach.data;
  const text = attach.isError
    ? connectAttachText.unavailable
    : !result
      ? "Adding to this workspace…"
      : result.status !== "ok"
        ? statusText(result.status, "personal")
        : result.value.status === "attached"
          ? onConnected
            ? "Added to this workspace."
            : "Added to this workspace. Choose it in Review providers to use it for reviews."
          : connectAttachText[result.value.reason];
  const retryable =
    !attach.isPending &&
    (attach.isError ||
      (result !== undefined &&
        (result.status === "unavailable" ||
          (result.status === "ok" &&
            result.value.status === "not_attached" &&
            (result.value.reason === "unavailable" ||
              result.value.reason === "not_connected")))));
  return (
    <div className="grid gap-2">
      <p role="status" className="text-sm text-slate-300">
        {text}
      </p>
      {retryable ? (
        <Button
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => mutate()}
        >
          Try again
        </Button>
      ) : null}
    </div>
  );
}

export function DeviceCodeHandoff({
  authorization,
  providerLabel,
}: {
  authorization: DeviceAuthorization | undefined;
  providerLabel: string;
}) {
  const [copied, setCopied] = useState(false);
  const [expired, setExpired] = useState(
    () => !!authorization && Date.now() >= Date.parse(authorization.expiresAt),
  );
  useEffect(() => {
    if (!authorization) return;
    const timer = window.setTimeout(
      () => setExpired(true),
      Math.max(0, Date.parse(authorization.expiresAt) - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [authorization]);
  if (expired)
    return (
      <p role="status" className="text-sm text-amber-200">
        This code has expired. Check status to confirm the result before
        starting another sign-in.
      </p>
    );
  if (!authorization)
    return (
      <p className="text-sm text-slate-400">
        Waiting for {providerLabel}. If you already entered the code, keep this
        page open. For a new code, wait for this request to expire before
        starting again.
      </p>
    );
  return (
    <div className="space-y-4 border-y border-cyan-200/10 py-4">
      <p>Enter this one-time code at {providerLabel}:</p>
      <div className="flex flex-wrap items-center gap-3">
        <span className="select-all font-mono text-2xl font-semibold tracking-[0.18em] text-cyan-50">
          {authorization.userCode}
        </span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void (async () => {
              try {
                await navigator.clipboard.writeText(authorization.userCode);
                setCopied(true);
              } catch {
                setCopied(false);
              }
            })();
          }}
        >
          <Copy aria-hidden="true" className="size-4" />
          {copied ? "Copied" : "Copy code"}
        </Button>
      </div>
      <a
        className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-cyan-300 px-4 font-medium text-slate-950"
        href={authorization.verificationURL}
        target="_blank"
        rel="noopener noreferrer"
      >
        Open {providerLabel}
        <ExternalLink aria-hidden="true" className="size-4" />
      </a>
      <p className="text-xs text-slate-400">
        Keep this page open while you sign in. The code expires at{" "}
        {new Date(authorization.expiresAt).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })}
        .
      </p>
    </div>
  );
}

export function KeyUpdateContinuation({
  submit,
  method,
}: {
  submit(credential: string): Promise<void>;
  method?: CredentialImportMethod | undefined;
}) {
  const [open, setOpen] = useState(false);
  const menuReturnFocus = useAccountMenuReturnFocus();
  const entered = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const errorId = useId();
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          formRef.current?.reset();
          setLoading(false);
          setError("");
        }
        setOpen(next);
      }}
    >
      <AccountMenuItem>
        <Button
          variant="ghost"
          size="sm"
          className={accountMenuItemClass}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          {method ? "Continue account import" : "Continue key update"}
        </Button>
      </AccountMenuItem>
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup finalFocus={menuReturnFocus}>
          <Dialog.Title>
            {method ? "Continue account import" : "Continue key update"}
          </Dialog.Title>
          <Dialog.Description>
            Old review access is blocked. Enter the credential again to continue
            this original account update.
          </Dialog.Description>
          <form
            ref={formRef}
            className="mt-4 grid gap-4"
            onInput={() => setError("")}
            onSubmit={(event) => {
              event.preventDefault();
              if (entered.current || loading) return;
              setError("");
              const form = event.currentTarget;
              const values = new FormData(form);
              const credential = String(values.get("credential") ?? "");
              if (method && !validCredentialImportText(credential)) {
                setError("Enter valid text of 64 KiB or smaller.");
                return;
              }
              entered.current = true;
              form.reset();
              values.delete("credential");
              values.delete("credentialFile");
              setOpen(false);
              void submit(credential);
            }}
          >
            {method ? (
              <CredentialImportFields
                method={method}
                loading={setLoading}
                validationErrorId={error ? errorId : undefined}
              />
            ) : (
              <label className="grid gap-2 text-sm">
                API key
                <input
                  className={inputClass}
                  name="credential"
                  type="password"
                  required
                  maxLength={16384}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            )}
            {error ? (
              <p id={errorId} role="alert" className="text-sm text-amber-200">
                {error}
              </p>
            ) : null}
            <div className="flex gap-3">
              <Button type="submit" disabled={loading}>
                {loading ? "Reading file…" : "Continue update"}
              </Button>
              <Dialog.Close render={<Button type="button" variant="outline" />}>
                Cancel
              </Dialog.Close>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function OAuthCompletionForm({
  inline = false,
  provider,
  context,
  nonce,
  autoOpen,
  consumeAutoOpen,
  spent,
  spend,
  restorePreEntry,
  accept,
  completeOAuth,
  completeNative,
  managementScope,
}: {
  inline?: boolean;
  provider?: OAuthCompletionPresentation | undefined;
  context: string;
  nonce: string;
  autoOpen: boolean;
  consumeAutoOpen(): void;
  spent: boolean;
  spend(): void;
  restorePreEntry(): void;
  accept(result: AccountsResult<AccountOperationView>): Promise<void>;
  completeOAuth: AccountGatewayManagementApi["completeGatewayOAuth"];
  completeNative?:
    | AccountGatewayManagementApi["continueGatewayNativeConnection"]
    | undefined;
  managementScope: ManagementScope;
}) {
  const [open, setOpen] = useState(false);
  const menuReturnFocus = useAccountMenuReturnFocus();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const submitting = useRef(false);
  useEffect(() => {
    if (!autoOpen) return;
    if (!spent) setOpen(true);
    consumeAutoOpen();
  }, [autoOpen, consumeAutoOpen, spent]);
  async function complete(authorizationResult: string) {
    if (submitting.current || spent) return;
    submitting.current = true;
    spend(); // The nonce owner retains this across child unmounts and stale polls.
    setBusy(true);
    setMessage("");
    try {
      // Grammar belongs to the original operation's profile, never to the
      // contents of a pasted secret. Neither credential enters cache/storage.
      const result = completeNative
        ? await completeNative(context, nonce, {
            completion: authorizationResult,
          })
        : await completeOAuth(context, {
            nonce,
            ...(!provider
              ? { authorizationResult }
              : provider.inputKind === "authorization_code"
                ? { authorizationCode: authorizationResult }
                : { callbackURL: authorizationResult }),
          });
      if (result.status !== "ok") {
        // The server returns ok/unknown after sensitive ingress has entered.
        if (result.status === "invalid" || result.status === "denied")
          restorePreEntry();
        setMessage(statusText(result.status, managementScope));
        return;
      }
      setOpen(false);
      await accept(result);
    } catch {
      setOpen(false);
      await accept({
        status: "ok",
        value: { nonce, state: "unknown", cleanup: "unresolved" },
      });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  const fields = (
    <form
      className="mt-4 grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const field = form.elements.namedItem(
          "callbackURL",
        ) as HTMLInputElement;
        const callbackURL = completeNative ? field.value : field.value.trim();
        field.value = "";
        form.reset(); // Clear the uncontrolled secret BEFORE any await.
        void complete(callbackURL);
      }}
    >
      <label className="grid gap-2 text-sm">
        {!provider
          ? "Callback URL or authorization code"
          : provider.inputKind === "authorization_code"
            ? "Authorization code"
            : "Authorization result address"}
        <input
          className={inputClass}
          type="text"
          name="callbackURL"
          autoComplete="off"
          spellCheck={false}
          required
          maxLength={completeNative ? 65536 : 16384}
          disabled={busy || spent}
        />
      </label>
      {message ? <p role="status">{message}</p> : null}
      <Button type="submit" disabled={busy || spent}>
        Complete authorization
      </Button>
    </form>
  );
  if (inline) return fields;
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <AccountMenuItem>
        <Button
          variant="ghost"
          size="sm"
          className={accountMenuItemClass}
          disabled={busy || spent}
          title={
            busy
              ? "Submitting the authorization result — please wait."
              : spent
                ? "Authorization is already complete."
                : undefined
          }
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          Resume authorization
        </Button>
      </AccountMenuItem>
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup finalFocus={menuReturnFocus}>
          <Dialog.Title>Complete authorization</Dialog.Title>
          <Dialog.Description>
            {!provider
              ? "Paste the full callback URL or authorization code shown after sign-in."
              : provider.inputKind === "authorization_code"
                ? `Finish sign-in and paste the full authorization code shown by ${provider.label}.`
                : "Finish sign-in in the browser tab. If it cannot return here, paste its final address below."}{" "}
            The value is cleared as soon as you submit it.
          </Dialog.Description>
          {fields}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
