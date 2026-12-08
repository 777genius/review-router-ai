"use client";

import type { ContextConnectionMetadata } from "@reviewrouter/features-review-context-tools";
import type {
  RepositoryReviewSettings,
  WorkspaceReviewSettings,
} from "@reviewrouter/features-review-config/review-policy-document";
import type { ProviderAuthMode } from "@reviewrouter/features-review-providers";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useState } from "react";
import { FormSubmitButton } from "../../../dashboard-mutations/ui";
import { ContextToolsSelectionField } from "../../../context-tools/ui";
import { repositoryPolicyFormFields } from "../../../dashboard-mutations/public";
import {
  failOnSeverityOptions,
  fieldHelp,
} from "../../application/review-settings-copy";
import {
  isOverridden,
  overrideFieldLabel,
} from "../../application/review-settings-overrides";
import {
  DashboardReviewLanguageField,
  DashboardNumberField,
  DashboardSelectField,
  DashboardSwitchField,
} from "./review-settings-fields";

type DashboardFormAction = (formData: FormData) => void | Promise<void>;

/** Execution limits only matter where more than one provider is selected. */
const executionFields = new Set<string>([
  "execution.providerMaxParallel",
  "execution.inlineMinAgreement",
]);

/**
 * The settings form of the workspace or, with `overrides`, of one repository
 * where each field either inherits the workspace or overrides it.
 */
export function ReviewSettingsForm({
  action,
  settings,
  overrides,
  providerCount,
  primaryAuthMode,
  contextConnections = [],
  repositoryTarget,
  hiddenFields,
  mutationsEnabled,
  submitLabel,
}: {
  readonly action: DashboardFormAction;
  readonly settings: WorkspaceReviewSettings;
  /** Present for a repository: its stored overrides. */
  readonly overrides?: RepositoryReviewSettings;
  readonly providerCount: number;
  readonly primaryAuthMode?: ProviderAuthMode | undefined;
  readonly contextConnections?:
    | readonly ContextConnectionMetadata[]
    | undefined;
  readonly repositoryTarget?:
    | { readonly workspaceId: string; readonly repositoryId: string }
    | undefined;
  readonly hiddenFields: readonly {
    readonly name: string;
    readonly value: string;
  }[];
  readonly mutationsEnabled: boolean;
  readonly submitLabel: string;
}): React.ReactElement {
  const repositoryMode = overrides !== undefined;
  const [overrideModes, setOverrideModes] = useState<Record<string, string>>(
    () =>
      Object.fromEntries(
        repositoryPolicyFormFields.map((field) => [
          field.join("."),
          isOverridden(overrides, field) ? "override" : "inherit",
        ]),
      ),
  );
  const [updatePrDescription, setUpdatePrDescription] = useState(
    settings.updatePrDescription !== false,
  );
  const limit = Math.max(providerCount, 1);
  const [providerMaxParallel, setProviderMaxParallel] = useState(
    Math.min(settings.execution.providerMaxParallel, limit),
  );
  const [inlineMinAgreement, setInlineMinAgreement] = useState(
    Math.min(settings.execution.inlineMinAgreement, limit),
  );
  const showExecution = providerCount > 1;
  const inherits = (name: string) =>
    repositoryMode && overrideModes[name] !== "override";
  const addableOverrideFields = repositoryPolicyFormFields.filter(
    (field) =>
      overrideModes[field.join(".")] !== "override" &&
      (showExecution || !executionFields.has(field.join("."))),
  );
  const aiPrDescriptionUnavailable =
    primaryAuthMode !== undefined &&
    primaryAuthMode !== "codex_account_gateway" &&
    primaryAuthMode !== "openrouter_api_key";

  return (
    <Tooltip.Provider delayDuration={180} skipDelayDuration={80}>
      <form action={action} className="grid gap-5">
        {hiddenFields.map((field) => (
          <input
            key={`${field.name}:${field.value}`}
            type="hidden"
            name={field.name}
            value={field.value}
          />
        ))}
        {repositoryMode ? (
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-medium">
              Repository overrides
            </legend>
            {repositoryPolicyFormFields.map((field) => {
              const name = field.join(".");
              if (overrideModes[name] !== "override") {
                return (
                  <input
                    key={name}
                    type="hidden"
                    name={`policyMode.${name}`}
                    value="inherit"
                  />
                );
              }
              return (
                <label
                  key={name}
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <span>{overrideFieldLabel(field)}</span>
                  <select
                    name={`policyMode.${name}`}
                    value={overrideModes[name]}
                    disabled={!mutationsEnabled}
                    onChange={(event) =>
                      setOverrideModes((previous) => ({
                        ...previous,
                        [name]: event.target.value,
                      }))
                    }
                  >
                    <option value="inherit">Inherit workspace</option>
                    <option value="override">Override</option>
                  </select>
                </label>
              );
            })}
            {addableOverrideFields.length > 0 ? (
              <AddOverrideFieldMenu
                disabled={!mutationsEnabled}
                fields={addableOverrideFields}
                onAdd={(name) =>
                  setOverrideModes((previous) => ({
                    ...previous,
                    [name]: "override",
                  }))
                }
              />
            ) : null}
          </fieldset>
        ) : null}
        <input
          type="hidden"
          name="inlineMaxComments"
          value={settings.limits.inlineMaxComments}
        />
        <input
          type="hidden"
          name="targetTokensPerBatch"
          value={settings.limits.targetTokensPerBatch}
        />
        {Object.entries(settings.investigationRollout).map(
          ([name, enabled]) => (
            <input
              key={name}
              type="hidden"
              name={`investigationRollout.${name}`}
              value={String(enabled)}
            />
          ),
        )}
        {showExecution ? null : (
          <>
            <input
              type="hidden"
              name="providerMaxParallel"
              value={settings.execution.providerMaxParallel}
            />
            <input
              type="hidden"
              name="inlineMinAgreement"
              value={settings.execution.inlineMinAgreement}
            />
          </>
        )}

        <section className="grid gap-3">
          <div className="font-mono text-sm font-semibold uppercase tracking-[0.18em] text-slate-400">
            Checks
          </div>
          <div className="grid gap-4 md:grid-cols-3 md:gap-x-8">
            {showExecution ? (
              <>
                <DashboardNumberField
                  name="providerMaxParallel"
                  label="Max parallel providers"
                  helpText={fieldHelp.providerMaxParallel}
                  value={providerMaxParallel}
                  min={1}
                  max={limit}
                  disabled={
                    !mutationsEnabled ||
                    inherits("execution.providerMaxParallel")
                  }
                  onValueChange={setProviderMaxParallel}
                />
                <DashboardNumberField
                  name="inlineMinAgreement"
                  label="Inline agreement"
                  helpText={fieldHelp.inlineMinAgreement}
                  value={inlineMinAgreement}
                  min={1}
                  max={limit}
                  disabled={
                    !mutationsEnabled ||
                    inherits("execution.inlineMinAgreement")
                  }
                  onValueChange={setInlineMinAgreement}
                />
              </>
            ) : null}
            <DashboardSelectField
              name="failOnSeverity"
              label="Fail on severity"
              helpText={fieldHelp.failOnSeverity}
              value={settings.blockingPolicy.failOnSeverity}
              disabled={
                !mutationsEnabled || inherits("blockingPolicy.failOnSeverity")
              }
              options={failOnSeverityOptions}
            />
          </div>
        </section>

        <section className="grid gap-3">
          <div className="font-mono text-sm font-semibold uppercase tracking-[0.18em] text-slate-400">
            Output
          </div>
          <div className="grid gap-4 md:grid-cols-3 md:gap-x-8">
            <DashboardSwitchField
              name="updatePrDescription"
              label="Update PR description"
              helpText={fieldHelp.updatePrDescription}
              checked={updatePrDescription}
              disabled={!mutationsEnabled || inherits("updatePrDescription")}
              onCheckedChange={setUpdatePrDescription}
            />
            <DashboardReviewLanguageField
              defaultValue={settings.reviewLanguage ?? ""}
              disabled={!mutationsEnabled || inherits("reviewLanguage")}
            />
          </div>
          {aiPrDescriptionUnavailable ? (
            <p className="text-sm leading-6 text-slate-400">
              AI PR descriptions are unavailable for this provider. Reviews
              continue normally.
            </p>
          ) : null}
        </section>

        <ContextToolsSelectionField
          value={settings.contextTools}
          repositoryTarget={repositoryTarget}
          connections={contextConnections}
          disabled={!mutationsEnabled || inherits("contextTools")}
        />

        <div className="flex min-w-0 items-end border-t border-cyan-200/10 pt-4">
          <FormSubmitButton
            variant="solid"
            className="w-full sm:w-auto sm:min-w-64"
            disabled={!mutationsEnabled}
            idleLabel={submitLabel}
            pendingLabel="Saving..."
          />
        </div>
      </form>
    </Tooltip.Provider>
  );
}

function AddOverrideFieldMenu({
  disabled,
  fields,
  onAdd,
}: {
  readonly disabled: boolean;
  readonly fields: readonly (readonly string[])[];
  readonly onAdd: (name: string) => void;
}): React.ReactElement {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          disabled={disabled}
          className="inline-flex min-h-9 w-fit items-center gap-2 rounded-lg border border-cyan-300/35 px-3 py-2 text-xs font-semibold text-cyan-100 transition hover:bg-cyan-300/[0.08] disabled:cursor-not-allowed disabled:opacity-50"
        >
          + Add field to override
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="z-[90] max-h-80 min-w-[14rem] overflow-hidden rounded-xl border border-cyan-200/20 bg-[var(--rr-surface-menu)] p-1 text-cyan-50 shadow-[0_20px_70px_rgba(0,0,0,0.62)]"
        >
          {fields.map((field) => {
            const name = field.join(".");
            return (
              <DropdownMenu.Item
                key={name}
                onSelect={() => onAdd(name)}
                className="cursor-pointer rounded-lg px-3 py-2 text-sm text-slate-300 outline-none transition data-[highlighted]:bg-cyan-300/[0.08] data-[highlighted]:text-cyan-50"
              >
                {overrideFieldLabel(field)}
              </DropdownMenu.Item>
            );
          })}
          <DropdownMenu.Arrow className="fill-[var(--rr-surface-menu)]" />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
