"use client";

import type { ContextConnectionMetadata } from "@reviewrouter/features-review-context-tools";
import type {
  RepositoryReviewSettings,
  WorkspaceReviewSettings,
} from "@reviewrouter/features-review-config/review-policy-document";
import type { ProviderAuthMode } from "@reviewrouter/features-review-providers";
import { Button, Dialog } from "@reviewrouter/ui";
import { useRef, useState } from "react";
import {
  FormSubmitButton,
  type DashboardActionFormAction,
} from "../../../dashboard-mutations/ui";
import type { RepositoryPolicyActions } from "./repository-form-actions";
import {
  overrideCount,
  repositorySettingsSummary,
} from "../../application/review-settings-overrides";
import { useReviewConfigActionToast } from "../hooks/use-review-config-action-toast";
import { ChevronIcon } from "./review-settings-fields";
import { ReviewSettingsForm } from "./review-settings-form";

/**
 * Review settings besides the provider: blocking, limits, language, context
 * tools and rollout. The provider and its reasoning/fast/agentic settings are
 * chosen in the provider dialog; these forms never submit them, so a form
 * opened before a provider change cannot revert it.
 */

type RepositoryPolicyEditorRepository = {
  readonly id: string;
  readonly fullName: string;
  readonly selected: boolean;
  readonly archived: boolean;
};

function RemoveRepositoryOverrides({
  action,
  workspaceId,
  repositoryId,
  repositoryName,
  legacy,
  expectedVersion,
  disabled,
}: {
  readonly action: (formData: FormData) => Promise<boolean>;
  readonly workspaceId: string;
  readonly repositoryId: string;
  readonly repositoryName: string;
  readonly legacy: boolean;
  readonly expectedVersion: number | null;
  readonly disabled: boolean;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [resetVersion, setResetVersion] = useState(expectedVersion);
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => {
          setResetVersion(expectedVersion);
          setOpen(true);
        }}
      >
        {legacy
          ? "Replace retired settings with the workspace settings"
          : "Remove all repository overrides…"}
      </Button>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop />
          <Dialog.Popup initialFocus={cancelRef}>
            <Dialog.Title>Remove all repository overrides?</Dialog.Title>
            <Dialog.Description>
              {legacy
                ? `${repositoryName} will use the workspace review settings and the workspace default provider.`
                : `${repositoryName} will use the workspace review settings: blocking, limits, language, context tools and rollout. Its provider does not change.`}
            </Dialog.Description>
            <form
              action={async (formData) => {
                if (await action(formData)) setOpen(false);
              }}
              className="mt-4 flex gap-2"
            >
              <input type="hidden" name="workspaceId" value={workspaceId} />
              <input type="hidden" name="repositoryId" value={repositoryId} />
              <input
                type="hidden"
                name="policyExpectedVersion"
                value={String(resetVersion ?? "none")}
              />
              <Button
                ref={cancelRef}
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
              <FormSubmitButton
                variant="solid"
                disabled={disabled}
                idleLabel="Remove all overrides"
                pendingLabel="Removing..."
              />
            </form>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

/** The "Edit settings" disclosure of one repository row. */
export function RepositoryPolicyEditor({
  actions,
  workspaceId,
  repository,
  settings,
  overrides,
  legacy,
  expectedVersion,
  providerCount,
  primaryAuthMode,
  contextConnections = [],
  mutationsEnabled,
  editDisabledReason,
  compact = false,
}: {
  readonly actions: RepositoryPolicyActions;
  readonly workspaceId: string;
  readonly repository: RepositoryPolicyEditorRepository;
  /** What the repository reviews with: workspace settings and its overrides. */
  readonly settings: WorkspaceReviewSettings;
  /** Its stored overrides; null when it has no settings of its own. */
  readonly overrides: RepositoryReviewSettings | null;
  /** Its stored document cannot be read in the current format. */
  readonly legacy: boolean;
  readonly expectedVersion: number | null;
  readonly providerCount: number;
  readonly primaryAuthMode?: ProviderAuthMode | undefined;
  readonly contextConnections?:
    | readonly ContextConnectionMetadata[]
    | undefined;
  readonly mutationsEnabled: boolean;
  readonly editDisabledReason?: string | undefined;
  readonly compact?: boolean;
}): React.ReactElement {
  const reviewConfigAction = useReviewConfigActionToast();
  const [open, setOpen] = useState(false);
  const canEdit =
    mutationsEnabled && repository.selected && !repository.archived;
  const panelId = `repo-settings-${repository.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  const hasOverrides =
    legacy || (overrides !== null && overrideCount(overrides) > 0);

  async function saveRepositorySettings(formData: FormData): Promise<void> {
    await reviewConfigAction.run(
      () => actions.saveRepositoryReviewConfig(formData),
      {
        error: "dashboard_action_stale",
        workspace: workspaceId,
        section: "repositories",
      },
    );
  }

  async function clearRepositorySettings(formData: FormData): Promise<boolean> {
    return reviewConfigAction.run(
      () => actions.clearRepositoryReviewConfig(formData),
      {
        error: "dashboard_action_stale",
        workspace: workspaceId,
        section: "repositories",
      },
    );
  }

  return (
    <div
      className={
        compact
          ? "grid gap-3 justify-items-end"
          : "grid w-full justify-items-end"
      }
    >
      {reviewConfigAction.toast}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className={[
          "inline-flex max-w-full min-w-0 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl border border-cyan-300/25 px-4 py-3 text-xs font-semibold text-cyan-100 transition duration-200 ease-out hover:-translate-y-0.5 hover:border-cyan-300/50 hover:bg-cyan-300/[0.06] hover:saturate-125 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200",
          compact ? "px-3 sm:px-4" : "",
        ].join(" ")}
      >
        <span className="font-mono uppercase tracking-[0.14em]">
          Edit settings
        </span>
        <span className="inline-flex min-w-0 items-center gap-2 text-right text-slate-300">
          <span className={compact ? "hidden truncate sm:inline" : "truncate"}>
            {repositorySettingsSummary({ overrides, legacy })}
          </span>
          <ChevronIcon open={open} />
        </span>
      </button>

      {open ? (
        <div
          id={panelId}
          className={[
            "mt-4 grid w-full justify-self-stretch gap-4 px-1 pb-1 sm:px-2",
            compact ? "col-span-full w-full flex-[1_0_100%]" : "",
          ].join(" ")}
        >
          {legacy ? (
            <p role="alert" className="text-sm leading-6 text-amber-100">
              The saved settings of this repository use a retired format and are
              not applied, so its reviews are stopped. Save the settings below
              to replace them.
            </p>
          ) : null}
          <ReviewSettingsForm
            key={String(expectedVersion ?? "none")}
            action={saveRepositorySettings}
            settings={settings}
            overrides={overrides ?? {}}
            providerCount={providerCount}
            primaryAuthMode={primaryAuthMode}
            contextConnections={contextConnections}
            repositoryTarget={{ workspaceId, repositoryId: repository.id }}
            hiddenFields={[
              { name: "workspaceId", value: workspaceId },
              { name: "repositoryId", value: repository.id },
              {
                name: "policyExpectedVersion",
                value: String(expectedVersion ?? "none"),
              },
            ]}
            mutationsEnabled={canEdit}
            submitLabel={
              legacy ? "Replace retired settings" : "Save repo settings"
            }
          />
          {!canEdit && editDisabledReason ? (
            <p className="text-xs leading-5 text-amber-100/85">
              {editDisabledReason}
            </p>
          ) : null}

          {hasOverrides ? (
            <RemoveRepositoryOverrides
              action={clearRepositorySettings}
              workspaceId={workspaceId}
              repositoryId={repository.id}
              repositoryName={repository.fullName}
              legacy={legacy}
              expectedVersion={expectedVersion}
              disabled={!canEdit}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** The workspace review settings of the Models section. */
export function WorkspaceReviewSettingsForm({
  saveWorkspaceReviewConfig,
  workspaceId,
  expectedVersion,
  settings,
  providerCount,
  primaryAuthMode,
  contextConnections = [],
  mutationsEnabled,
  submitLabel = "Save workspace settings",
}: {
  readonly saveWorkspaceReviewConfig: DashboardActionFormAction;
  readonly workspaceId: string;
  /** The stored workspace version; null when the workspace has none yet. */
  readonly expectedVersion: number | null;
  readonly settings: WorkspaceReviewSettings;
  readonly providerCount: number;
  readonly primaryAuthMode?: ProviderAuthMode | undefined;
  readonly contextConnections?:
    | readonly ContextConnectionMetadata[]
    | undefined;
  readonly mutationsEnabled: boolean;
  readonly submitLabel?: string | undefined;
}): React.ReactElement {
  const reviewConfigAction = useReviewConfigActionToast();

  async function saveWorkspaceSettings(formData: FormData): Promise<void> {
    await reviewConfigAction.run(() => saveWorkspaceReviewConfig(formData), {
      error: "dashboard_action_stale",
      workspace: workspaceId,
      section: "policy",
    });
  }

  return (
    <>
      {reviewConfigAction.toast}
      <ReviewSettingsForm
        key={String(expectedVersion ?? "none")}
        action={saveWorkspaceSettings}
        settings={settings}
        providerCount={providerCount}
        primaryAuthMode={primaryAuthMode}
        contextConnections={contextConnections}
        hiddenFields={[
          { name: "workspaceId", value: workspaceId },
          {
            name: "policyExpectedVersion",
            value: expectedVersion === null ? "none" : String(expectedVersion),
          },
        ]}
        mutationsEnabled={mutationsEnabled}
        submitLabel={submitLabel}
      />
    </>
  );
}
