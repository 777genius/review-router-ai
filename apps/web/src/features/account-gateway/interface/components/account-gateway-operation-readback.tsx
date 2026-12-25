"use client";

import {
  type OAuthFormIntent,
  NativeConnectionForm,
  type NativeConnectionSubmission,
} from "../../features/native/ui";
import {
  accountProviderIdentity,
  type AccountProfileView,
} from "../../../provider-catalog/public";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@reviewrouter/ui";
import { AccountIdentity, AccountProviderLogo } from "./account-identity";
import { neverConnected } from "../../application/accounts-copy";
import { readAccountResult } from "../../application/account-read-result";
import type { OAuthCompletionPresentation } from "../../application/account-connection-presentation";
import { OperationOutcome } from "./account-gateway-operation-outcome";
import type {
  AccountOperationView,
  AccountsResult,
  AccountView,
} from "../../application/account-views";
import type {
  AccountGatewayManagementApi,
  AddConnectionToWorkspace,
} from "./account-gateway-account-controls";
import type { ManagementScope } from "./account-gateway-connection-context";
import {
  keyUnconfirmedText,
  statusText,
} from "./account-gateway-control-presentation";
import {
  operationKey,
  staleUnconfirmedMs,
} from "../state/account-gateway-operation-state";
import {
  signInWindowMs,
  unconfirmedRecheckMs,
  useOperationLifetime,
} from "../hooks/use-operation-lifetime";
import {
  ConnectWorkspaceAttach,
  DeviceCodeHandoff,
  ExistingSignInRefresh,
  KeyUpdateContinuation,
  OAuthCompletionForm,
  type DeviceAuthorization,
} from "./account-gateway-operation-continuations";

export function OperationReadback({
  context,
  scope,
  nonce,
  startedAt,
  onState,
  listFailed,
  deviceAuthorization,
  completionProvider,
  beginContinuation,
  nativeContinuation,
  profiles,
  accounts = [],
  refreshExisting,
  submitExisting,
  inline = false,
  startAnother,
  cancel,
  dismiss,
  refresh,
  oauthEnabled,
  autoOpenCompletion,
  consumeCompletionHandoff,
  api,
  managementScope,
  addToWorkspace,
  onConnected,
  retainUnknown,
}: {
  context: string;
  scope: string;
  nonce: string;
  /** When this tab started the request; unknown for older saved requests. */
  startedAt?: number | undefined;
  /** The latest known state, so the host can keep its form available. */
  onState?:
    | ((nonce: string, state: AccountOperationView["state"]) => void)
    | undefined;
  listFailed: boolean;
  startAnother(): void;
  /** An embedded form may leave a waiting request and start over. */
  cancel?: (() => void) | undefined;
  deviceAuthorization?: DeviceAuthorization | undefined;
  completionProvider?: OAuthCompletionPresentation | undefined;
  beginContinuation(intent: OAuthFormIntent): Promise<void>;
  nativeContinuation(submission: NativeConnectionSubmission): Promise<void>;
  profiles: readonly AccountProfileView[];
  /** The owner's current connections, offered when a new sign-in is unconfirmed. */
  accounts?: readonly AccountView[];
  /** Refreshes the sign-in of an existing connection (its own new request). */
  refreshExisting?: ((intent: OAuthFormIntent) => Promise<void>) | undefined;
  submitExisting?: ComponentProps<typeof ExistingSignInRefresh>["submit"];
  inline?: boolean;
  dismiss(): void;
  refresh(): Promise<void>;
  oauthEnabled: boolean;
  autoOpenCompletion: boolean;
  consumeCompletionHandoff(): void;
  api: AccountGatewayManagementApi;
  managementScope: ManagementScope;
  addToWorkspace?: AddConnectionToWorkspace | undefined;
  /** Once the new connection is added to the workspace it was made from. */
  onConnected?: ((bindingId: string) => void) | undefined;
  retainUnknown?: boolean;
}) {
  const client = useQueryClient();
  const [pollUntil] = useState(
    () => (startedAt ?? Date.now()) + signInWindowMs,
  );
  const promoted = useRef(false);
  const [completionOffered, setCompletionOffered] = useState(false);
  const [completionSpent, setCompletionSpent] = useState(false);
  const [keyContinuationSpent, setKeyContinuationSpent] = useState(false);
  const keyContinuationEntered = useRef(false);
  const keyContinuationInFlight = useRef(false);
  const keyContinuationGeneration = useRef(0);
  const keyStatusCheckInFlight = useRef(false);
  const originalKeyResume = useRef<AccountOperationView["resume"]>(undefined);
  const [keyContinuationBusy, setKeyContinuationBusy] = useState(false);
  const [keySubmitFailure, setKeySubmitFailure] = useState("");
  const operation = useQuery({
    queryKey: operationKey(scope, nonce),
    queryFn: () => {
      const known = client.getQueryData<AccountsResult<AccountOperationView>>(
        operationKey(scope, nonce),
      );
      return readAccountResult(
        known?.status === "ok" &&
          known.value.oauthMethod === "device_code" &&
          known.value.state === "pending" &&
          (known.value.native
            ? api.continueGatewayNativeConnection
            : api.pollGatewayOAuth)
          ? known.value.native
            ? api.continueGatewayNativeConnection!(context, nonce)
            : api.pollGatewayOAuth!(context, nonce)
          : api.readGatewayOperation(context, nonce),
      );
    },
    staleTime: 3000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchIntervalInBackground: true,
    refetchInterval: (query) =>
      query.state.data?.status === "ok" &&
      query.state.data.value.state === "pending" &&
      Date.now() <
        (deviceAuthorization
          ? Date.parse(deviceAuthorization.expiresAt)
          : pollUntil)
        ? Math.max(3000, (deviceAuthorization?.intervalSeconds ?? 3) * 1000)
        : // An unconfirmed result can still settle; recheck it for a while.
          query.state.data?.status === "ok" &&
            query.state.data.value.state === "unknown" &&
            startedAt !== undefined &&
            Date.now() - startedAt < staleUnconfirmedMs
          ? unconfirmedRecheckMs
          : false,
  });
  const data = operation.data;
  const state = data?.status === "ok" ? data.value.state : "unresolved";
  const { expired } = useOperationLifetime({
    nonce,
    data,
    isError: operation.isError,
    isFetched: operation.isFetched,
    isFetching: operation.isFetching,
    startedAt,
    expiresAt: deviceAuthorization
      ? Date.parse(deviceAuthorization.expiresAt)
      : pollUntil,
    onState,
    dismiss,
    retainUnknown,
  });
  const [showExisting, setShowExisting] = useState(false);
  useEffect(() => {
    if (state === "applied" && !promoted.current) {
      promoted.current = true;
      void refresh();
    }
  }, [state, refresh]); // refresh exact account pages after promotion
  const resume =
    managementScope === "personal" && data?.status === "ok"
      ? data.value.resume
      : undefined;
  const oauthResume =
    resume &&
    !resume.nativeConnection &&
    data?.status === "ok" &&
    data.value.completion &&
    data.value.completion.inputKind !== "none"
      ? resume
      : undefined;
  const keyResume =
    oauthResume || resume?.nativeConnection ? undefined : resume;
  const nativeResumeProfile = resume?.nativeConnection
    ? profiles.find(
        (profile) => profile.id === resume.nativeConnection!.profileId,
      )
    : undefined;
  async function continueOAuth() {
    if (keyContinuationEntered.current || !oauthResume || state !== "pending")
      return;
    const selectedResume = { ...oauthResume };
    keyContinuationEntered.current = true;
    keyContinuationInFlight.current = true;
    keyContinuationGeneration.current++;
    originalKeyResume.current = selectedResume;
    setKeyContinuationSpent(true);
    setKeyContinuationBusy(true);
    try {
      await client.cancelQueries({
        queryKey: operationKey(scope, nonce),
        exact: true,
      });
      await beginContinuation({
        connectionId: selectedResume.connectionId,
        gatewayRevision: selectedResume.gatewayRevision,
        mirrorRevision: selectedResume.mirrorRevision,
        method: "browser",
      });
    } finally {
      keyContinuationInFlight.current = false;
      setKeyContinuationBusy(false);
    }
  }
  async function continueKeyUpdate(credential: string) {
    if (keyContinuationEntered.current || !keyResume || state !== "pending")
      return;
    const selectedResume = { ...keyResume };
    const unconfirmedText = selectedResume.credentialImportMethod
      ? "The credential import was not confirmed. Use Check status to see the current state before submitting it again."
      : keyUnconfirmedText;
    keyContinuationEntered.current = true;
    keyContinuationInFlight.current = true;
    keyContinuationGeneration.current++;
    originalKeyResume.current = selectedResume;
    setKeySubmitFailure("");
    setKeyContinuationBusy(true);
    setKeyContinuationSpent(true);
    const queryKey = operationKey(scope, nonce);
    let result: AccountsResult<AccountOperationView> = {
      status: "ok",
      value: { nonce, state: "unknown", cleanup: "unresolved" },
    };
    try {
      try {
        // Cancel the old ready read before entry; no secret is a query/mutation variable.
        await client.cancelQueries({ queryKey, exact: true });
        const returned = await api.submitGatewayApiKey(
          context,
          { ...selectedResume, nonce },
          credential,
        );
        if (returned.status === "ok" && returned.value.nonce === nonce)
          result = returned;
        else
          setKeySubmitFailure(
            returned.status === "ok"
              ? unconfirmedText
              : `${selectedResume.credentialImportMethod ? "The credential import" : "The key"} was not saved. ${statusText(returned.status, managementScope)}`,
          );
      } catch {
        // Any uncertain submission is readback-only under this original nonce.
        setKeySubmitFailure(unconfirmedText);
      }
      // A ready read may have started during the direct request. Cancel it before publish.
      await client.cancelQueries({ queryKey, exact: true });
      client.setQueryData(queryKey, result);
      await refresh();
    } finally {
      keyContinuationInFlight.current = false;
      setKeyContinuationBusy(false);
    }
  }
  async function checkStatus() {
    if (keyStatusCheckInFlight.current) return;
    keyStatusCheckInFlight.current = true;
    // Only a user check begun after request completion may accept a new ready proof.
    const mayRearm =
      managementScope === "personal" &&
      keyContinuationEntered.current &&
      !keyContinuationInFlight.current;
    const generation = keyContinuationGeneration.current;
    try {
      const checked = await operation.refetch();
      const fresh = checked.data;
      if (fresh?.status === "ok" && fresh.value.state === "applied")
        await refresh();
      const resume = fresh?.status === "ok" ? fresh.value.resume : undefined;
      const original = originalKeyResume.current;
      if (
        mayRearm &&
        !checked.isError &&
        !checked.isFetching &&
        !keyContinuationInFlight.current &&
        generation === keyContinuationGeneration.current &&
        fresh?.status === "ok" &&
        fresh.value.nonce === nonce &&
        fresh.value.state === "pending" &&
        resume &&
        original &&
        resume.kind === original.kind &&
        resume.connectionId === original.connectionId &&
        resume.profileId === original.profileId &&
        resume.gatewayRevision === original.gatewayRevision &&
        resume.mirrorRevision === original.mirrorRevision &&
        resume.credentialImportMethod === original.credentialImportMethod
      ) {
        keyContinuationEntered.current = false;
        setKeyContinuationSpent(false);
      }
    } finally {
      keyStatusCheckInFlight.current = false;
    }
  }
  const savedCompletion =
    data?.status === "ok" ? data.value.completion : undefined;
  const completion = savedCompletion
    ? savedCompletion.inputKind === "none"
      ? undefined
      : {
          label: savedCompletion.providerLabel,
          providerId: savedCompletion.providerId,
          inputKind: savedCompletion.inputKind,
        }
    : completionProvider;
  const terminal = state === "applied" || state === "rejected";
  // A new sign-in the provider account cannot join: the Gateway keeps it
  // unconfirmed, e.g. when this provider account is already connected here.
  const unconfirmedSignIn =
    state === "unknown" &&
    data?.status === "ok" &&
    Boolean(data.value.oauthMethod) &&
    !data.value.account &&
    !data.value.resume &&
    !data.value.native;
  const signInProvider = savedCompletion?.providerId ?? completion?.providerId;
  const existingSignIns = unconfirmedSignIn
    ? accounts.filter((account) => {
        const profile = profiles.find((p) => p.id === account.profileId);
        return (
          profile?.authKind === "oauth" &&
          profile.canReconnect === true &&
          !profile.connection?.nativeMethods &&
          account.authKind === "oauth" &&
          account.canManage === true &&
          account.state !== "disabled" &&
          account.state !== "tombstoned" &&
          // The failed sign-in leaves such a row itself; it holds no login.
          !neverConnected(account) &&
          (!signInProvider ||
            accountProviderIdentity(profile) === signInProvider)
        );
      })
    : [];
  const attachConnected =
    addToWorkspace && state === "applied" ? addToWorkspace : undefined;
  return (
    <div className="space-y-4 text-sm text-slate-300">
      <div role="status" className="space-y-3">
        {data?.status === "ok" && data.value.account ? (
          <AccountIdentity
            label={data.value.account.label}
            profileLabel={data.value.account.profileLabel}
            provider={data.value.account.provider}
            authKind={data.value.account.authKind}
            nativeCredential={data.value.account.nativeCredential}
            connection={data.value.account.connection}
            metadata={data.value.account.metadata}
          />
        ) : data?.status === "ok" && data.value.oauthMethod ? (
          <div className="flex items-center gap-3 font-medium text-cyan-50">
            <AccountProviderLogo providerId={completion?.providerId} />
            <span>{completion?.label ?? "Provider"} sign-in</span>
          </div>
        ) : (
          <p className="font-medium text-cyan-50">Account connection</p>
        )}
        <OperationOutcome
          state={state}
          expired={expired}
          unconfirmedSignIn={unconfirmedSignIn}
          providerLabel={completion?.label}
          signIn={data?.status === "ok" && Boolean(data.value.oauthMethod)}
          attached={Boolean(attachConnected)}
          managementScope={managementScope}
        />
      </div>
      {unconfirmedSignIn && !showExisting ? (
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={false}
          onClick={() => setShowExisting(true)}
        >
          I used a login that is already connected
        </Button>
      ) : null}
      {unconfirmedSignIn && showExisting ? (
        <ExistingSignInRefresh
          accounts={existingSignIns}
          profiles={profiles}
          listFailed={listFailed}
          managementScope={managementScope}
          begin={refreshExisting}
          submit={submitExisting}
        />
      ) : null}
      {attachConnected ? (
        <ConnectWorkspaceAttach
          nonce={nonce}
          addToWorkspace={attachConnected}
          refresh={refresh}
          onConnected={onConnected}
        />
      ) : null}
      {state === "pending" &&
      data?.status === "ok" &&
      data.value.oauthMethod === "device_code" ? (
        <DeviceCodeHandoff
          authorization={deviceAuthorization}
          providerLabel={
            data.value.native
              ? (profiles.find(
                  (profile) =>
                    profile.id === data.value.native!.connection.profileId,
                )?.connection?.providerLabel ?? "your provider")
              : "OpenAI"
          }
        />
      ) : null}
      {operation.isError ? (
        <p role="status" className="text-sm text-slate-400">
          Status could not be refreshed. The last confirmed result is shown.
        </p>
      ) : null}
      {(!terminal && !expired) || listFailed || operation.isError ? (
        <Button
          variant="outline"
          size="sm"
          disabled={operation.isFetching || keyContinuationBusy}
          onClick={() => void checkStatus()}
        >
          {operation.isFetching
            ? "Checking…"
            : state === "applied"
              ? "Refresh account details"
              : "Check status"}
        </Button>
      ) : null}
      {keySubmitFailure ? (
        <p role="alert" className="text-sm text-amber-200">
          {keySubmitFailure}
        </p>
      ) : null}
      {state === "pending" && oauthResume && !keyContinuationSpent ? (
        <Button
          type="button"
          disabled={keyContinuationBusy}
          onClick={() => void continueOAuth()}
        >
          Continue sign-in
        </Button>
      ) : null}
      {state === "pending" && keyResume && !keyContinuationSpent ? (
        <KeyUpdateContinuation
          submit={continueKeyUpdate}
          method={keyResume.credentialImportMethod}
        />
      ) : null}
      {state === "pending" &&
      resume?.nativeConnection &&
      nativeResumeProfile ? (
        <NativeConnectionForm
          key={`${nonce}:${resume.nativeConnection.methodId}`}
          profile={nativeResumeProfile}
          inline
          selection={resume.nativeConnection}
          account={{
            connectionId: resume.connectionId,
            gatewayRevision: resume.gatewayRevision,
            mirrorRevision: resume.mirrorRevision,
            label: nativeResumeProfile.label,
          }}
          disabled={keyContinuationBusy || operation.isFetching}
          begin={nativeContinuation}
        />
      ) : null}
      {state === "pending" &&
      !keyResume &&
      !resume?.nativeConnection &&
      !(
        data?.status === "ok" &&
        data.value.native?.method.interaction.kind === "browser" &&
        data.value.native.method.interaction.callbackMode === "automatic"
      ) &&
      (!oauthResume || keyContinuationSpent) &&
      !(data?.status === "ok" && data.value.oauthMethod === "device_code") &&
      (completion ||
        (data?.status === "ok" && data.value.oauthMethod === "browser") ||
        autoOpenCompletion ||
        completionOffered) &&
      (oauthEnabled ||
        (data?.status === "ok" && Boolean(data.value.native)) ||
        autoOpenCompletion ||
        completionOffered) ? (
        <OAuthCompletionForm
          inline={inline}
          completeOAuth={api.completeGatewayOAuth}
          completeNative={
            data?.status === "ok" && data.value.native
              ? api.continueGatewayNativeConnection
              : undefined
          }
          provider={completion}
          managementScope={managementScope}
          context={context}
          nonce={nonce}
          autoOpen={autoOpenCompletion}
          consumeAutoOpen={() => {
            setCompletionOffered(true);
            consumeCompletionHandoff();
          }}
          spent={completionSpent}
          spend={() => setCompletionSpent(true)}
          restorePreEntry={() => setCompletionSpent(false)}
          accept={async (result) => {
            await client.cancelQueries({
              queryKey: operationKey(scope, nonce),
              exact: true,
            });
            client.setQueryData(operationKey(scope, nonce), result);
            await refresh();
          }}
        />
      ) : null}
      {inline && state === "applied" ? (
        <Button variant="outline" size="sm" onClick={startAnother}>
          Add another account
        </Button>
      ) : null}
      {cancel && state === "pending" && !expired ? (
        <Button variant="ghost" size="sm" onClick={cancel}>
          Cancel sign-in
        </Button>
      ) : null}
      {(terminal && !(inline && state === "applied")) ||
      state === "unknown" ||
      expired ? (
        <Button variant="outline" size="sm" onClick={dismiss}>
          {state === "unknown" || expired ? "Hide" : "Dismiss"}
        </Button>
      ) : null}
    </div>
  );
}
