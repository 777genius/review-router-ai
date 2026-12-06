"use client";

import { useEffect, useState, type FormEvent } from "react";
import type {
  ProviderSecretScope,
  ProviderSecretSetupGuidance,
} from "@reviewrouter/features-provider-setup";
import { getProviderAuthModeMetadata } from "@reviewrouter/features-review-providers";
import type { UserCiSecretAuthMode } from "@reviewrouter/features-review-config/workspace-provider-profile";
import { Badge, Button, CodeBlock } from "@reviewrouter/ui";
import {
  installManagedProviderKey,
  useProviderSecretStatus,
} from "../../adapters/outbound-http/provider-setup-api";
import {
  type OrganizationSecretPolicy,
  type DeliveryRepository,
  ciSecretDetails,
  managedKeyName,
  secretScopeOptions,
} from "../../application/credential-delivery-model";
import {
  verificationErrorAllowsManual,
  verificationErrorText,
  managedVerificationErrorText,
  confirmErrorText,
  managedKeyErrorText,
} from "../../application/credential-delivery-errors";
import { useCredentialConfirmation } from "../hooks/use-credential-confirmation";

/**
 * How each credential reaches the review workflow, one panel per credential
 * kind. Account Gateway needs none: its credential stays on the server.
 */

/** A user-managed GitHub Actions secret, set with GitHub CLI. */
export function CiSecretDelivery({
  workspaceId,
  repositoryId,
  repositoryFullName,
  repositoryVisibility,
  authMode,
  guidance,
  organizationLogin,
  organizationSecretPolicy,
  canManage,
}: DeliveryRepository &
  Readonly<{
    repositoryVisibility: string;
    authMode: UserCiSecretAuthMode;
    guidance: ProviderSecretSetupGuidance;
    organizationLogin: string | null;
    organizationSecretPolicy: OrganizationSecretPolicy | null;
    /** Write access on the repository; read-only users see the steps only. */
    canManage: boolean;
  }>): React.ReactElement {
  const orgUnavailable =
    Boolean(organizationLogin) &&
    repositoryVisibility === "private" &&
    organizationSecretPolicy?.privateRepositoriesAvailable === false;
  const [scope, setScope] = useState<ProviderSecretScope>("repository");
  const confirmation = useCredentialConfirmation({
    workspaceId,
    repositoryId,
    repositoryFullName,
    authMode,
  });
  const status = useProviderSecretStatus({
    workspaceId,
    repositoryId,
    authMode,
    enabled: canManage,
    freshOnOpen: true,
  });
  const scopes = secretScopeOptions({
    organizationLogin,
    organizationSecretPolicy,
    repositoryFullName,
    repositoryVisibility,
  });
  const command =
    guidance.commands.find((candidate) => candidate.scope === scope) ??
    guidance.commands.find((candidate) => candidate.scope === "repository");
  const secretNames = command?.secretNames.join(", ") ?? "GitHub secret";
  const details = ciSecretDetails(authMode, repositoryFullName);
  const manual = verificationErrorAllowsManual(confirmation.verificationError);
  const statusCurrent = status.isSuccess && status.fetchStatus === "idle";
  const secretFound =
    statusCurrent &&
    (status.data === "available_repository" ||
      status.data === "available_organization");
  const verifiedSecretUnavailable =
    confirmation.confirmed === "verified" &&
    !confirmation.submitting &&
    statusCurrent &&
    (status.data === "missing" ||
      status.data === "not_available_to_repository");
  // Hide the old success in this render, then forget it so an unknown read
  // cannot restore it. Manual confirmations and inconclusive reads stay intact.
  const confirmed = verifiedSecretUnavailable ? null : confirmation.confirmed;
  const { clearVerifiedConfirmation } = confirmation;
  useEffect(() => {
    if (verifiedSecretUnavailable) clearVerifiedConfirmation();
  }, [verifiedSecretUnavailable, clearVerifiedConfirmation]);

  return (
    <div className="grid gap-4">
      <div className="grid gap-1">
        <h3 className="text-base font-semibold text-cyan-50">
          {details.title}
        </h3>
        <p className="text-sm leading-6 text-slate-300">{details.body}</p>
      </div>
      {canManage &&
      !confirmation.submitting &&
      !confirmation.verificationError &&
      !confirmation.submitError ? (
        <p
          role="status"
          className={
            secretFound ? "text-sm text-emerald-100" : "text-sm text-slate-400"
          }
        >
          {status.fetchStatus === "fetching"
            ? "Checking the repository secrets on GitHub..."
            : secretFound
              ? `${secretNames} is available to this repository.`
              : statusCurrent && status.data === "not_available_to_repository"
                ? `An organization secret ${secretNames} exists, but this repository is not allowed to use it.`
                : statusCurrent && status.data === "missing"
                  ? `${secretNames} is not set for this repository yet.`
                  : "ReviewRouter cannot read the repository secrets right now; you can still follow the steps."}
        </p>
      ) : null}

      {scopes.length > 1 ? (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-semibold text-cyan-50">
            Where to store the secret
          </legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {scopes.map((option) => (
              <label
                key={option.scope}
                className={[
                  "flex items-start gap-3 rounded-xl border p-3 text-sm leading-5 transition",
                  option.disabled || confirmation.submitting
                    ? "cursor-not-allowed border-slate-700/60 text-slate-500"
                    : scope === option.scope
                      ? "cursor-pointer border-cyan-300/50 bg-cyan-300/[0.07] text-cyan-50"
                      : "cursor-pointer border-cyan-200/12 text-slate-300 hover:border-cyan-200/30",
                ].join(" ")}
              >
                <input
                  type="radio"
                  name={`secret-scope-${repositoryId}`}
                  data-testid={`provider-scope-${option.scope}`}
                  checked={scope === option.scope}
                  disabled={option.disabled || confirmation.submitting}
                  onChange={() => {
                    setScope(option.scope);
                    confirmation.resetVerification();
                  }}
                  className="mt-1 h-4 w-4 accent-cyan-300"
                />
                <span className="grid gap-0.5">
                  <span className="font-semibold">{option.title}</span>
                  <span className="text-xs text-slate-400">{option.body}</span>
                </span>
              </label>
            ))}
          </div>
          {orgUnavailable ? (
            <p className="text-xs leading-5 text-amber-100/85">
              Organization secrets on this GitHub plan are not available to
              private repositories. Use a repository secret.
            </p>
          ) : null}
        </fieldset>
      ) : null}

      <ol className="grid list-decimal gap-1.5 pl-5 text-sm leading-6 text-slate-200">
        <li>Open a terminal on your computer where GitHub CLI is signed in.</li>
        {authMode === "claude_code_oauth" ? (
          <li>
            Run <code>claude setup-token</code> and copy only the printed token.
          </li>
        ) : null}
        <li>
          Run the command below. {details.prompt}
          {details.link ? (
            <>
              {" "}
              <a
                href={details.link.url}
                target="_blank"
                rel="noreferrer noopener"
                className="font-semibold text-cyan-200 underline-offset-4 hover:underline"
              >
                {details.link.label}
              </a>
              .
            </>
          ) : null}
        </li>
        <li>Come back here and check the secret.</li>
      </ol>
      {command ? (
        <CodeBlock
          code={command.command}
          language="bash"
          className="rounded-xl p-3 text-xs leading-5"
        />
      ) : (
        <p className="text-sm text-red-100">
          No command is available for this secret location.
        </p>
      )}

      <form
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          void confirmation.confirm({
            secretScope: command?.scope ?? "repository",
            mode: manual ? "manual" : "verified",
          });
        }}
        className="grid gap-3"
      >
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            size="sm"
            disabled={
              !canManage ||
              !command ||
              confirmation.submitting ||
              confirmed !== null
            }
            aria-busy={confirmation.submitting}
          >
            {confirmation.submitting
              ? manual
                ? "Saving..."
                : "Checking the secret..."
              : manual
                ? "Confirm manually"
                : confirmed
                  ? "Confirmed"
                  : confirmation.verificationError
                    ? "Check again"
                    : "Check GitHub setup"}
          </Button>
          {confirmed ? (
            <Badge tone={confirmed === "manual" ? "neutral" : "success"}>
              {confirmed === "manual"
                ? "Confirmed manually"
                : "Secret available"}
            </Badge>
          ) : null}
        </div>
        {!canManage ? (
          <p className="text-xs leading-5 text-amber-100/85">
            You need write access to this repository on GitHub to confirm the
            secret.
          </p>
        ) : null}
        {confirmation.verificationError ? (
          <p className="text-xs leading-5 text-amber-100/85">
            {verificationErrorText({
              error: confirmation.verificationError,
              scope: command?.scope ?? "repository",
              secretNames,
              repositoryFullName,
              organizationLogin,
            })}
          </p>
        ) : null}
        {confirmation.submitError ? (
          <p role="alert" className="text-sm leading-6 text-red-100">
            {confirmErrorText(confirmation.submitError)}
          </p>
        ) : null}
        {confirmed ? (
          <p role="status" className="text-sm leading-6 text-emerald-50">
            {confirmed === "manual"
              ? `Marked as done for ${repositoryFullName}. ReviewRouter could not check GitHub itself.`
              : `${secretNames} is set for ${repositoryFullName}.`}
          </p>
        ) : null}
      </form>
      <p className="text-xs leading-5 text-slate-500">
        This checks GitHub secret availability, not a response from the model.{" "}
        {details.footnote} ReviewRouter never receives this credential.
      </p>
    </div>
  );
}

/**
 * The server-held key of a managed provider. An owner or admin installs it
 * into the repository's GitHub Actions secrets; the step then confirms it.
 */
export function ManagedKeyDelivery({
  workspaceId,
  repositoryId,
  repositoryFullName,
  authMode,
  installed,
  installDecisionReason,
  canManage,
  onInstalled,
}: DeliveryRepository &
  Readonly<{
    authMode:
      | "mimo_token_plan_api_key"
      | "openrouter_api_key"
      | "claude_code_api_key";
    installed: boolean;
    /** Why the viewer cannot install the key; null when they can. */
    installDecisionReason: string | null;
    canManage: boolean;
    onInstalled?: () => void;
  }>): React.ReactElement {
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const confirmation = useCredentialConfirmation({
    workspaceId,
    repositoryId,
    repositoryFullName,
    authMode,
  });
  const name = managedKeyName(authMode);
  const secretName = getProviderAuthModeMetadata(authMode).secretNames[0];
  const needsReinstall =
    installed && confirmation.verificationError === "provider_secret_not_found";

  async function install(): Promise<void> {
    if (
      !canManage ||
      installDecisionReason !== null ||
      installing ||
      confirmation.submitting
    )
      return;
    setInstallError(null);
    setInstalling(true);
    try {
      const { results } = await installManagedProviderKey({
        workspaceId,
        authMode,
        repositoryIds: [repositoryId],
      });
      const result = results.find((item) => item.repositoryId === repositoryId);
      if (result?.status !== "applied") {
        setInstallError(result?.errorReason ?? result?.status ?? "failed");
        return;
      }
      onInstalled?.();
      await confirmation.confirm({
        secretScope: "repository",
        mode: "verified",
      });
    } catch (error) {
      setInstallError(
        error instanceof Error ? error.message : "provider_key_apply_failed",
      );
    } finally {
      setInstalling(false);
    }
  }

  return (
    <div className="grid gap-4">
      <div className="grid gap-1">
        <h3 className="text-base font-semibold text-cyan-50">
          {needsReinstall
            ? `Reinstall the ${name} key`
            : installed
              ? `The ${name} key is installed`
              : `Install the ${name} key`}
        </h3>
        <p className="text-sm leading-6 text-slate-300">
          {installed && !needsReinstall
            ? `ReviewRouter wrote ${secretName} to the GitHub Actions secrets of ${repositoryFullName}. Check its availability to finish this step.`
            : `ReviewRouter writes its saved key as ${secretName} to the GitHub Actions secrets of ${repositoryFullName}. The key is never shown in the browser.`}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {!installed || needsReinstall ? (
          <Button
            type="button"
            size="sm"
            disabled={
              !canManage ||
              installDecisionReason !== null ||
              installing ||
              confirmation.submitting
            }
            aria-busy={installing}
            onClick={() => void install()}
          >
            {installing
              ? "Installing..."
              : needsReinstall
                ? "Reinstall key"
                : "Install key"}
          </Button>
        ) : null}
        {installed ? (
          <Button
            type="button"
            size="sm"
            variant={needsReinstall ? "outline" : "solid"}
            disabled={
              !canManage ||
              installing ||
              confirmation.submitting ||
              confirmation.confirmed !== null
            }
            aria-busy={confirmation.submitting}
            onClick={() =>
              void confirmation.confirm({
                secretScope: "repository",
                mode: "verified",
              })
            }
          >
            {confirmation.submitting
              ? "Checking the secret..."
              : confirmation.confirmed
                ? "Checked"
                : "Check GitHub setup"}
          </Button>
        ) : null}
        {confirmation.confirmed ? (
          <Badge tone="success">Secret available</Badge>
        ) : null}
      </div>
      {(!installed || needsReinstall) && installDecisionReason ? (
        <p className="text-xs leading-5 text-amber-100/85">
          {installDecisionReason}
        </p>
      ) : null}
      {installError ? (
        <p role="alert" className="text-sm leading-6 text-red-100">
          {managedKeyErrorText(installError)}
        </p>
      ) : null}
      {confirmation.verificationError ? (
        <p className="text-xs leading-5 text-amber-100/85">
          {managedVerificationErrorText(
            confirmation.verificationError,
            secretName ?? "The provider secret",
            repositoryFullName,
          )}
        </p>
      ) : null}
      {confirmation.submitError ? (
        <p role="alert" className="text-sm leading-6 text-red-100">
          {confirmErrorText(confirmation.submitError)}
        </p>
      ) : null}
      <p className="text-xs leading-5 text-slate-500">
        This checks GitHub secret availability, not a response from the model.
        The saved key is used in GitHub Actions.
      </p>
    </div>
  );
}
