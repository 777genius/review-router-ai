"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Checkbox, CodeBlock } from "@reviewrouter/ui";
import {
  CodexSetupCommandError,
  providerSetupQueryKeys,
  recoverCodexSetupCommand,
  requestCodexSetupCommand,
  useProviderSecretStatus,
  useProviderSetupCompletion,
  type CodexSetupCommand,
} from "../../adapters/outbound-http/provider-setup-api";
import type { DeliveryRepository } from "../../application/credential-delivery-model";
import {
  rotatingCommandCanRetry,
  confirmErrorText,
  rotatingErrorText,
} from "../../application/credential-delivery-errors";
import { useCredentialConfirmation } from "../hooks/use-credential-confirmation";
import { useCommandStartDeadline } from "../hooks/use-command-start-deadline";

type RotatingSetupOperation = "issue" | "recovery" | "check";

type RotatingSetupCommandState =
  | { readonly status: "idle" }
  | { readonly status: "ready"; readonly value: CodexSetupCommand }
  | {
      readonly status: "error";
      readonly error: string;
      readonly operation: "issue" | "recovery";
      readonly outcomeUnknown: boolean;
    };

type RotatingProviderDeliveryProps = DeliveryRepository &
  Readonly<{
    enabled: boolean;
    canManage: boolean;
    onBusyChange?: (busy: boolean) => void;
  }>;

/** A different target must never inherit a previous repository's command. */
export function RotatingProviderDelivery(
  props: RotatingProviderDeliveryProps,
): React.ReactElement {
  return (
    <RotatingProviderDeliveryPanel
      key={`${props.workspaceId}:${props.repositoryId}`}
      {...props}
    />
  );
}

/** Connection commands are explicit mutations; opening this panel only reads. */
function RotatingProviderDeliveryPanel({
  workspaceId,
  repositoryId,
  repositoryFullName,
  enabled,
  canManage,
  onBusyChange,
}: RotatingProviderDeliveryProps): React.ReactElement {
  const queryClient = useQueryClient();
  const completion = useProviderSetupCompletion(workspaceId);
  const [operation, setOperation] = useState<RotatingSetupOperation | null>(
    null,
  );
  const operationRef = useRef<symbol | null>(null);
  const mounted = useRef(false);
  const busyCallback = useRef(onBusyChange);
  busyCallback.current = onBusyChange;
  const [commandState, setCommandState] = useState<RotatingSetupCommandState>({
    status: "idle",
  });
  const [suppressReadSuccess, setSuppressReadSuccess] = useState(false);
  const [recoveryAcknowledged, setRecoveryAcknowledged] = useState(false);
  const recoveryRequestId = useRef<string | null>(null);
  const busy = operation !== null;
  const confirmation = useCredentialConfirmation({
    workspaceId,
    repositoryId,
    repositoryFullName,
    authMode: "codex_subscription_oauth_rotating",
  });
  const status = useProviderSecretStatus({
    workspaceId,
    repositoryId,
    authMode: "codex_subscription_oauth_rotating",
    enabled: enabled && canManage && !busy,
    freshOnOpen: true,
  });
  const statusKey = providerSetupQueryKeys.secretStatus(
    workspaceId,
    repositoryId,
    "codex_subscription_oauth_rotating",
  );
  const connected =
    !busy &&
    !suppressReadSuccess &&
    status.isSuccess &&
    status.fetchStatus === "idle" &&
    status.data === "available_repository";
  const command = commandState.status === "ready" ? commandState.value : null;
  const deadlinePassed = useCommandStartDeadline(command?.expiresAt ?? null);
  const commandError = commandState.status === "error" ? commandState : null;
  const recoveryRequired =
    commandError?.error === "codex_rotating_setup_recovery_required" ||
    commandError?.operation === "recovery";
  const commandRetryAllowed =
    !commandError || rotatingCommandCanRetry(commandError.error);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      operationRef.current = null;
      busyCallback.current?.(false);
    };
  }, []);

  const current = (token: symbol) =>
    mounted.current && operationRef.current === token;

  async function begin(next: RotatingSetupOperation): Promise<symbol | null> {
    if (!enabled || !canManage || operationRef.current) return null;
    const token = Symbol(next);
    operationRef.current = token;
    setOperation(next);
    busyCallback.current?.(true);
    setSuppressReadSuccess(true);
    confirmation.resetVerification();
    // A read started before this mutation cannot restore its old green result.
    await queryClient.cancelQueries({ queryKey: statusKey, exact: true });
    queryClient.setQueryData(statusKey, "unknown");
    return current(token) ? token : null;
  }

  async function finish(token: symbol): Promise<void> {
    try {
      await queryClient.invalidateQueries({
        queryKey: statusKey,
        exact: true,
        refetchType: "none",
      });
      if (!current(token)) return;
      // Issuance itself can put a connected provider back into setup_pending.
      // Refresh the existing repository projection, including after lost replies.
      await completion.complete();
    } catch {
      if (current(token)) setSuppressReadSuccess(true);
    } finally {
      if (current(token)) {
        operationRef.current = null;
        setOperation(null);
        busyCallback.current?.(false);
      }
    }
  }

  function showCommandError(
    caught: unknown,
    attempted: "issue" | "recovery",
  ): void {
    const error =
      caught instanceof CodexSetupCommandError
        ? caught
        : new CodexSetupCommandError("codex_setup_outcome_unknown", true);
    setCommandState({
      status: "error",
      error: error.code,
      operation: attempted,
      outcomeUnknown: error.outcomeUnknown,
    });
  }

  async function issue(): Promise<void> {
    const token = await begin("issue");
    if (!token) return;
    setCommandState({ status: "idle" });
    try {
      const value = await requestCodexSetupCommand({
        workspaceId,
        repositoryId,
      });
      if (current(token)) setCommandState({ status: "ready", value });
    } catch (error) {
      if (current(token)) showCommandError(error, "issue");
    } finally {
      await finish(token);
    }
  }

  async function recover(): Promise<void> {
    if (!recoveryAcknowledged) return;
    const token = await begin("recovery");
    if (!token) return;
    const requestId = recoveryRequestId.current ?? crypto.randomUUID();
    recoveryRequestId.current = requestId;
    try {
      const value = await recoverCodexSetupCommand({
        workspaceId,
        repositoryId,
        recoveryRequestId: requestId,
        acknowledgement: "all_prior_installers_and_writers_are_stopped",
      });
      if (!current(token)) return;
      setCommandState({ status: "ready", value });
      setRecoveryAcknowledged(false);
      recoveryRequestId.current = null;
    } catch (error) {
      // Retain the operation and request ID: a lost reply can follow a commit.
      if (current(token)) showCommandError(error, "recovery");
    } finally {
      await finish(token);
    }
  }

  async function check(): Promise<void> {
    const token = await begin("check");
    if (!token) return;
    try {
      const verified = await confirmation.confirm({
        secretScope: "repository",
        mode: "verified",
      });
      if (!current(token) || !verified) return;
      setSuppressReadSuccess(false);
      setCommandState({ status: "idle" });
      setRecoveryAcknowledged(false);
      recoveryRequestId.current = null;
    } finally {
      await finish(token);
    }
  }

  return (
    <div className="grid gap-4">
      <div className="grid gap-1">
        <h3 className="text-base font-semibold text-cyan-50">
          Codex in GitHub Secrets
        </h3>
        <p className="text-sm leading-6 text-slate-300">
          Connect a dedicated Codex session for {repositoryFullName} from your
          own computer. Its credential stays in this repository&apos;s GitHub
          Actions secrets. Reviews refresh it automatically.
        </p>
      </div>
      {!enabled ? (
        <p className="text-sm text-red-100">
          {rotatingErrorText("codex_rotating_not_enabled")}
        </p>
      ) : !canManage ? (
        <p className="text-sm text-amber-100/85">
          You need write access to this repository on GitHub to connect or check
          Codex.
        </p>
      ) : (
        <p
          role="status"
          className={
            connected ? "text-sm text-emerald-100" : "text-sm text-slate-300"
          }
        >
          {operation === "check"
            ? "Checking this repository's Codex setup..."
            : connected
              ? `Codex is connected for ${repositoryFullName}.`
              : suppressReadSuccess
                ? "Setup needs to be checked again after the connection changes."
                : status.isPending || status.isFetching
                  ? "Checking this repository's Codex setup..."
                  : status.isSuccess && status.data === "missing"
                    ? "This repository's Codex setup is not confirmed yet. If you already ran a command, finish the setup PR and check here."
                    : "The current setup status could not be checked. Use Check GitHub setup to try again."}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size="sm"
          disabled={!enabled || !canManage || busy}
          aria-busy={operation === "check"}
          onClick={() => void check()}
        >
          {operation === "check" ? "Checking setup..." : "Check GitHub setup"}
        </Button>
        {connected && confirmation.confirmed ? (
          <Badge tone="success">Setup verified</Badge>
        ) : null}
      </div>
      {confirmation.submitError ? (
        <p role="alert" className="text-sm leading-6 text-red-100">
          {confirmErrorText(confirmation.submitError)}
        </p>
      ) : null}
      <p className="text-xs leading-5 text-slate-400">
        This checks the repository workflow and Codex setup, not a response from
        the model. If the command has finished, return to repository setup to
        finish or merge its setup PR before checking here.
      </p>

      <div className="grid gap-3 border-t border-cyan-200/10 pt-4">
        <p className="text-sm leading-6 text-slate-300">
          Requesting a setup command can pause the current connection before you
          run it. Use it only to connect or reconnect Codex. If you already ran
          one, check the setup first.
        </p>
        {operation === "issue" || operation === "recovery" ? (
          <p role="status" className="text-sm text-cyan-100">
            {operation === "recovery"
              ? "Recovering setup..."
              : "Creating a setup command..."}
          </p>
        ) : null}
        {command ? (
          <>
            <p className="text-sm leading-6 text-slate-200">
              Start this command by{" "}
              <time dateTime={command.expiresAt}>
                {new Date(command.expiresAt).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </time>
              . Run it in a terminal on your computer.
            </p>
            <CodeBlock
              code={command.command}
              language="bash"
              className="rounded-xl p-3 text-xs leading-5"
            />
            {deadlinePassed ? (
              <p role="status" className="text-sm leading-6 text-amber-100/85">
                The start deadline has passed. If you have not started this
                command, get a fresh one. If it is already running, let it
                finish, then return to repository setup.
              </p>
            ) : (
              <p className="text-xs leading-5 text-slate-400">
                This is the deadline to start, not a time limit for an installer
                that is already running. A new request may return the same
                command while it is still valid.
              </p>
            )}
          </>
        ) : null}
        {commandError ? (
          <div
            role="alert"
            className="grid gap-2 text-sm leading-6 text-red-100"
          >
            <p>
              {commandError.outcomeUnknown
                ? commandError.operation === "recovery"
                  ? "The recovery result is unknown. The server may already have changed the setup. Check the setup or retry this recovery request."
                  : "The setup command result is unknown. The server may already have changed the connection. Check the setup before requesting another command."
                : rotatingErrorText(commandError.error)}
            </p>
          </div>
        ) : null}
        {recoveryRequired && commandRetryAllowed ? (
          <div className="grid gap-3">
            <p className="text-sm leading-6 text-slate-300">
              If the setup PR is already merged, check the setup above before
              recovering it.
            </p>
            <label className="flex items-start gap-3 text-sm leading-6 text-slate-200">
              <Checkbox
                checked={recoveryAcknowledged}
                disabled={busy}
                onChange={(event) =>
                  setRecoveryAcknowledged(event.target.checked)
                }
                className="mt-1 h-4 w-4"
              />
              <span>
                I confirm every earlier installer and review run is stopped. The
                GitHub secret may already have changed; recovery waits for the
                safety deadline before it issues a fresh command.
              </span>
            </label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit"
              disabled={!enabled || !canManage || !recoveryAcknowledged || busy}
              onClick={() => void recover()}
            >
              {commandError?.operation === "recovery"
                ? "Retry recovery"
                : "Recover and get a setup command"}
            </Button>
          </div>
        ) : !recoveryRequired && commandRetryAllowed ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-fit"
            disabled={!enabled || !canManage || busy}
            aria-busy={operation === "issue"}
            onClick={() => void issue()}
          >
            {command
              ? "Get a fresh command"
              : commandError
                ? "Retry setup command"
                : connected
                  ? "Reconnect Codex"
                  : "Get setup command"}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
