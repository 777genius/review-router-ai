"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type {
  OAuthFormIntent,
  NativeConnectionSubmission,
} from "../../features/native/ui";
import type {
  AccountIntent,
  AccountOperationView,
  AccountView,
  AccountsResult,
} from "../../application/account-views";
import {
  oauthCompletionPresentation,
  validAuthorizationURL,
  type OAuthCompletionPresentation,
} from "../../application/account-connection-presentation";
import { removedFromWorkspaceText } from "../../application/accounts-copy";
import {
  bindGatewayAccount,
  detachGatewayAccount,
} from "../../adapters/actions/account-gateway-account-actions";
import type { ManagementScope } from "../components/account-gateway-connection-context";
import type { useConnectTarget } from "../components/account-connect-target";
import type { DeviceAuthorization } from "../components/account-gateway-operation-continuations";
import { statusText } from "../components/account-gateway-control-presentation";
import {
  announceOperationsChanged,
  operationKey,
  operationsChangedEvent,
  savedConnectWorkspaces,
  savedNonces,
  savedReconnectTargets,
  savedStartTimesFor,
} from "../state/account-gateway-operation-state";
import type { AccountGatewayManagementApi } from "../state/account-gateway-management-api";
import type { AccountGatewayInventory } from "./use-account-gateway-inventory";
import { useAccountLifecycleActivities } from "./use-account-lifecycle-activities";
import { useSignInRecovery } from "./use-signin-recovery";
import { useOperationStates } from "./use-operation-states";

/** Owns persisted operation identity, fresh credential handoffs and readback. */
export function useAccountGatewayOperations({
  target,
  context,
  scope,
  attachWorkspaceId,
  api,
  managementScope,
  inventory,
}: {
  target: ReturnType<typeof useConnectTarget>;
  context: string;
  scope: string;
  attachWorkspaceId: string | undefined;
  api: AccountGatewayManagementApi;
  managementScope: ManagementScope;
  inventory: AccountGatewayInventory;
}) {
  const { client, page, data, failure, refresh, fenceReconnect } = inventory;
  const storageKey = `rr-c3-account-operations:${scope}`;
  const connectWorkspacesKey = `${storageKey}:connect-workspaces`;
  const startTimesKey = `${storageKey}:started`;
  const reconnectTargetsKey = `${storageKey}:reconnect-targets`;
  const [nonces, setNonces] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [ownActiveNonce, setOwnActiveNonce] = useState<string | null>(null);
  const activeNonce = target ? target.nonce : ownActiveNonce;
  const setActiveNonce = target ? target.setNonce : setOwnActiveNonce;
  const embedded = target !== null;
  // A completion arrives asynchronously; it may only act for the request
  // the form still follows, never for one the user has moved on from.
  const followedNonce = useRef(activeNonce);
  useEffect(() => {
    followedNonce.current = activeNonce;
  }, [activeNonce]);
  const [connectWorkspaces, setConnectWorkspaces] = useState<
    Record<string, string>
  >({});
  const [reconnectTargets, setReconnectTargets] = useState<
    Record<string, string>
  >({});
  const [startTimes, setStartTimes] = useState<Record<string, number>>({});
  const recovery = useSignInRecovery(scope, storageKey, {
    setNonces,
    setActiveNonce,
    setWorkspaces: setConnectWorkspaces,
    setTargets: setReconnectTargets,
    setTimes: setStartTimes,
    setMessage,
  });
  // Requests started in this view. Only these hold the form while their first
  // result is read; a request restored from an earlier visit never does.
  const [startedHere, setStartedHere] = useState<readonly string[]>([]);
  const { operationStates, reportState, readStartTimes } = useOperationStates(
    startTimesKey,
    setStartTimes,
  );
  const [deviceHandoffs, setDeviceHandoffs] = useState<
    Record<string, DeviceAuthorization>
  >({});
  const [completionProviders, setCompletionProviders] = useState<
    Record<string, OAuthCompletionPresentation>
  >({});
  const lifecycleActivities = useAccountLifecycleActivities(client);
  const [completionHandoff, setCompletionHandoff] = useState<string | null>(
    null,
  );
  const completionHandoffRef = useRef<string | null>(null);
  const submitting = useRef(false);
  useEffect(() => {
    try {
      const saved = savedNonces(storageKey);
      setNonces(saved);
      // A standalone view resumes the latest request; an embedded one keeps
      // its host's request while it is still saved.
      setActiveNonce((active) =>
        embedded
          ? active && saved.includes(active)
            ? active
            : null
          : (saved.at(-1) ?? null),
      );
      try {
        setConnectWorkspaces(
          savedConnectWorkspaces(connectWorkspacesKey, saved),
        );
      } catch {
        /* An unreadable record only skips automatic workspace attach. */
      }
      try {
        setReconnectTargets(savedReconnectTargets(reconnectTargetsKey, saved));
      } catch {
        /* Keep status in the general list. */
      }
      readStartTimes(saved);
      setReady(true);
    } catch {
      setMessage(
        "Connection status is unavailable in this tab. Enable session storage before starting a connection.",
      );
    }
  }, [
    storageKey,
    connectWorkspacesKey,
    reconnectTargetsKey,
    readStartTimes,
    embedded,
    setActiveNonce,
  ]);
  useEffect(() => {
    // The Add dialog and the list beside it are separate views of the same
    // owner. A connection saved or dismissed in one shows its status in both.
    const sync = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== storageKey) return;
      recovery.readRecoveries();
      try {
        const saved = savedNonces(storageKey);
        setNonces(saved);
        // A request dismissed in the other view no longer holds this one.
        setActiveNonce((active) =>
          active && !saved.includes(active) ? null : active,
        );
        setConnectWorkspaces(
          savedConnectWorkspaces(connectWorkspacesKey, saved),
        );
        setReconnectTargets(savedReconnectTargets(reconnectTargetsKey, saved));
        readStartTimes(saved);
      } catch {
        /* Keep the statuses already shown. */
      }
    };
    window.addEventListener(operationsChangedEvent, sync);
    return () => window.removeEventListener(operationsChangedEvent, sync);
  }, [
    storageKey,
    connectWorkspacesKey,
    reconnectTargetsKey,
    readStartTimes,
    recovery.readRecoveries,
    setActiveNonce,
  ]);
  const offerCompletionHandoff = useCallback((nonce: string) => {
    if (completionHandoffRef.current) return;
    completionHandoffRef.current = nonce;
    setCompletionHandoff(nonce);
  }, []);
  const consumeCompletionHandoff = useCallback((nonce: string) => {
    if (completionHandoffRef.current !== nonce) return;
    completionHandoffRef.current = null;
    setCompletionHandoff((current) => (current === nonce ? null : current));
  }, []);
  function reserveNonce(
    connectWorkspaceId?: string,
    reconnectConnectionId?: string,
    recoverableSignIn = false,
  ): string | null {
    if (!ready || nonces.length >= 8) {
      setMessage(
        ready && embedded
          ? "Too many recent connection requests in this tab. Hide old results in Connections, then try again."
          : "Check recent connections or hide old results before starting another.",
      );
      return null;
    }
    const nonce = crypto.randomUUID();
    try {
      const next = [...savedNonces(storageKey), nonce];
      if (next.length > 8) throw new Error();
      if (connectWorkspaceId) {
        let records: Record<string, string> = {};
        try {
          records = savedConnectWorkspaces(connectWorkspacesKey, next);
        } catch {
          /* Replace an unreadable record; it only names connect workspaces. */
        }
        records[nonce] = connectWorkspaceId;
        sessionStorage.setItem(connectWorkspacesKey, JSON.stringify(records));
        setConnectWorkspaces(records);
      }
      if (reconnectConnectionId) {
        const targets = savedReconnectTargets(reconnectTargetsKey, next);
        targets[nonce] = reconnectConnectionId;
        sessionStorage.setItem(reconnectTargetsKey, JSON.stringify(targets));
        setReconnectTargets(targets);
      }
      // Persist BEFORE request entry: a lost response/reload preserves the operation identity.
      sessionStorage.setItem(storageKey, JSON.stringify(next));
      setNonces(next);
      const started = { ...startTimes, [nonce]: Date.now() };
      setStartTimes(started);
      if (recoverableSignIn)
        recovery.remember(
          nonce,
          started[nonce]!,
          connectWorkspaceId,
          reconnectConnectionId,
        );
      try {
        sessionStorage.setItem(
          startTimesKey,
          JSON.stringify(savedStartTimesFor(started, next)),
        );
      } catch {
        /* After a reload this request then only counts as old. */
      }
      setStartedHere((previous) => [...previous, nonce]);
      setActiveNonce(nonce);
      setMessage("");
      announceOperationsChanged(storageKey);
      return nonce;
    } catch {
      setMessage(
        "Could not preserve connection status. Nothing was submitted.",
      );
      return null;
    }
  }
  function dismiss(nonce: string) {
    try {
      const next = savedNonces(storageKey).filter((n) => n !== nonce);
      sessionStorage.setItem(storageKey, JSON.stringify(next));
      setNonces(next);
      recovery.forget(nonce);
      try {
        const targets = savedReconnectTargets(reconnectTargetsKey, next);
        sessionStorage.setItem(reconnectTargetsKey, JSON.stringify(targets));
        setReconnectTargets(targets);
      } catch {
        /* A stale target cannot select a removed nonce. */
      }
      try {
        sessionStorage.setItem(
          startTimesKey,
          JSON.stringify(savedStartTimesFor(startTimes, next)),
        );
      } catch {
        /* A leftover start time is pruned with the next saved request. */
      }
      if (activeNonce === nonce) setActiveNonce(null);
      announceOperationsChanged(storageKey);
      setDeviceHandoffs((previous) => {
        const next = { ...previous };
        delete next[nonce];
        return next;
      });
    } catch {
      setMessage("Could not update connection status.");
    }
  }
  async function accept(
    nonce: string,
    result: AccountsResult<AccountOperationView>,
  ) {
    await client.cancelQueries({
      queryKey: operationKey(scope, nonce),
      exact: true,
    });
    client.setQueryData(operationKey(scope, nonce), result);
    if (result.status !== "ok") dismiss(nonce); // Adapter proved no management mutation entered.
    setMessage(
      result.status === "ok" ? "" : statusText(result.status, managementScope),
    );
    await refresh();
  }
  async function beginOAuth(
    intent: OAuthFormIntent,
    existingNonce?: string,
    native?: NativeConnectionSubmission,
  ) {
    if (submitting.current) return;
    const method = native
      ? native.interaction === "browser"
        ? "browser"
        : native.interaction === "device"
          ? "device_code"
          : undefined
      : (intent.method ?? "device_code");
    let tab: Window | null = null;
    let nonce: string | null;
    try {
      if (method === "browser") {
        tab = window.open("about:blank", "_blank");
        if (!tab) throw new Error();
        tab.opener = null;
        const referrer = tab.document.createElement("meta");
        referrer.name = "referrer";
        referrer.content = "no-referrer";
        tab.document.head.append(referrer);
      }
      nonce = existingNonce
        ? nonces.includes(existingNonce)
          ? existingNonce
          : null
        : reserveNonce(
            "connectionId" in intent ? undefined : attachWorkspaceId,
            "connectionId" in intent ? intent.connectionId : undefined,
            method === "browser" || method === "device_code",
          );
    } catch {
      tab?.close();
      setMessage(
        "Could not open a safe authorization tab. Allow popups and try again. Nothing was submitted.",
      );
      return;
    }
    if (!nonce) {
      tab?.close();
      return;
    }
    if (data?.status === "ok") {
      const profileId =
        "profileId" in intent
          ? intent.profileId
          : data.value.accounts.find(
              (account) => account.connectionId === intent.connectionId,
            )?.profileId;
      const profile = data.value.profiles.find(
        (profile) => profile.id === profileId,
      );
      const presentation = oauthCompletionPresentation(profile);
      if (presentation)
        setCompletionProviders((previous) => ({
          ...previous,
          [nonce!]: presentation,
        }));
    }
    submitting.current = true;
    setBusy(true);
    let navigated = false;
    let completionReady = false;
    try {
      if ("connectionId" in intent)
        await fenceReconnect(nonce, intent.connectionId);
      // Direct ingress: neither the Begin response nor its temporary URL enters
      // a query/mutation cache, component state, storage or a readback request.
      const fresh = native
        ? api.beginGatewayNativeConnection
          ? await api.beginGatewayNativeConnection(
              context,
              { ...native.intent, nonce },
              native.inputFields,
            )
          : { status: "unavailable" as const }
        : await api.beginGatewayOAuth(context, {
            ...intent,
            ...(method ? { method } : {}),
            nonce,
          });
      const safe: AccountsResult<AccountOperationView> =
        fresh.status === "ok"
          ? fresh.value.operation.nonce === nonce
            ? {
                status: "ok",
                value: {
                  ...fresh.value.operation,
                  ...(method ? { oauthMethod: method } : {}),
                },
              }
            : {
                status: "ok",
                value: { nonce, state: "unknown", cleanup: "unresolved" },
              }
          : fresh;
      const authorizationURL =
        fresh.status === "ok" ? fresh.value.authorizationURL : undefined;
      // The browser gets one fresh handoff. Readback never contains/rebuilds a URL.
      if (
        fresh.status === "ok" &&
        validAuthorizationURL(authorizationURL) &&
        fresh.value.operation.nonce === nonce &&
        fresh.value.operation.state === "pending" &&
        tab &&
        !tab.closed
      ) {
        const link = tab.document.createElement("a");
        link.target = "_self";
        link.rel = "noreferrer";
        link.referrerPolicy = "no-referrer";
        link.href = authorizationURL;
        try {
          link.click();
          navigated = true;
          completionReady = true;
        } finally {
          link.removeAttribute("href");
        }
      } else tab?.close();
      if (
        fresh.status === "ok" &&
        method === "device_code" &&
        fresh.value.operation.nonce === nonce &&
        fresh.value.operation.state === "pending" &&
        fresh.value.deviceAuthorization &&
        validAuthorizationURL(fresh.value.deviceAuthorization.verificationURL)
      ) {
        // Only the fresh, user-visible code is ephemeral; never cache the provider handoff.
        const { userCode, verificationURL, expiresAt, intervalSeconds } =
          fresh.value.deviceAuthorization;
        setDeviceHandoffs((previous) => ({
          ...previous,
          [nonce!]: { userCode, verificationURL, expiresAt, intervalSeconds },
        }));
      }
      if (completionReady) offerCompletionHandoff(nonce);
      await accept(nonce, safe);
    } catch {
      if (!navigated) tab?.close();
      await accept(nonce, {
        status: "ok",
        value: { nonce, state: "unknown", cleanup: "unresolved" },
      });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  function beginNative(
    submission: NativeConnectionSubmission,
    existingNonce?: string,
  ) {
    const { intent } = submission;
    return beginOAuth(
      intent.existing
        ? { ...intent.existing }
        : {
            profileId: intent.connection.profileId,
            ...(intent.label ? { label: intent.label } : {}),
          },
      existingNonce,
      submission,
    );
  }
  const metadataMutation = useMutation({
    mutationKey: ["gateway-accounts", scope, "metadata"] as const,
    mutationFn: (intent: AccountIntent) =>
      api.mutateGatewayAccount(context, intent),
    retry: false,
    gcTime: 0,
  });
  async function submit(
    intent: Omit<AccountIntent, "nonce">,
    credential?: string,
  ) {
    if (submitting.current) return;
    const nonce = reserveNonce(
      intent.kind === "connect" ? attachWorkspaceId : undefined,
      intent.kind === "reconnect" ? intent.connectionId : undefined,
    );
    if (!nonce) return;
    submitting.current = true;
    setBusy(true);
    try {
      if (intent.kind === "reconnect" && intent.connectionId)
        await fenceReconnect(nonce, intent.connectionId);
      // Secrets bypass React Query entirely. Its mutation cache receives safe metadata only.
      const request = { ...intent, nonce };
      const result =
        credential === undefined
          ? await metadataMutation.mutateAsync(request)
          : await api.submitGatewayApiKey(context, request, credential);
      await accept(nonce, result);
    } catch {
      await accept(nonce, {
        status: "ok",
        value: { nonce, state: "unknown", cleanup: "unresolved" },
      });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  const bindingMutation = useMutation({
    mutationKey: ["gateway-accounts", scope, "binding"] as const,
    mutationFn: (account: AccountView) =>
      bindGatewayAccount(context, {
        connectionId: account.connectionId,
        mirrorRevision: account.mirrorRevision,
        gatewayRevision: account.gatewayRevision,
        bindingRevision: account.binding?.revision ?? 0,
      }),
    retry: false,
    gcTime: 0,
    onSuccess: async (result) => {
      setMessage(
        result.status === "ok"
          ? `${result.value.label} is available for workspace model selection.`
          : statusText(result.status),
      );
      await refresh();
    },
    // The request may have reached the server; only a reread can tell.
    onError: () =>
      setMessage(
        "Could not confirm adding it to this workspace. Refresh connections to check.",
      ),
  });
  const detachMutation = useMutation({
    mutationFn: (account: AccountView) =>
      detachGatewayAccount(context, {
        connectionId: account.connectionId,
        expectedRevision: account.binding!.revision,
      }),
    retry: false,
    onSuccess: async (result) => {
      setMessage(
        result.status === "ok"
          ? removedFromWorkspaceText(result.value.remoteFenceDelivery)
          : statusText(result.status),
      );
      await refresh();
    },
  });
  const disabled =
    busy ||
    !ready ||
    bindingMutation.isPending ||
    detachMutation.isPending ||
    page.isFetching ||
    page.isError ||
    Boolean(failure) ||
    data?.status !== "ok";
  return {
    nonces,
    recoveries: recovery.recoveries,
    recoveredNonces: recovery.recoveredNonces,
    recoverSignIn: recovery.recover,
    message,
    startTimes,
    startedHere,
    operationStates,
    reportState,
    activeNonce,
    setActiveNonce,
    embedded,
    followedNonce,
    connectWorkspaces,
    reconnectTargets,
    deviceHandoffs,
    completionProviders,
    lifecycleActivities,
    completionHandoff,
    consumeCompletionHandoff,
    dismiss,
    beginOAuth,
    beginNative,
    submit,
    bindingMutation,
    detachMutation,
    disabled,
  };
}
