"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { Badge, Button, SelectField } from "@reviewrouter/ui";
import type {
  AccountView,
  GatewayAgentProfileOption,
} from "../../../account-gateway/public";
import type { AccountProfileView } from "../../../provider-catalog/public";
import {
  GatewayModelCatalogStatus,
  type useGatewayModelAccounts,
} from "../../../account-gateway/ui";
import {
  providerSetupDenialText,
  type ProviderSetupView,
} from "../../application/provider-setup-model";
import type { gatewayProviderModelOptions } from "../../application/provider-model-options";
import { hasDailyRequestLimit } from "../../domain/daily-request-limit";
import { GatewayBindingStatus } from "./gateway-account-status";
import { GatewayReviewerRowStatus } from "./gateway-reviewer-row-status";
import {
  defaultProviderSelectionSettings,
  ProviderModelFields,
} from "./provider-model-fields";
import type { Row } from "./gateway-reviewer-roster-model";

export function GatewayReviewerRosterRows({
  rows,
  observed,
  accounts,
  options,
  source,
  editing,
  fallback,
  several,
  blocked,
  soleDailyLimit,
  agentProfileOptions,
  accountOf,
  providerOf,
  settingsFor,
  rowModelOptions,
  move,
  setEditing,
  removeReviewer,
  update,
}: {
  readonly rows: readonly Row[];
  readonly observed: ProviderSetupView;
  readonly accounts: readonly AccountView[];
  readonly options: ReturnType<typeof useGatewayModelAccounts>;
  readonly source: ProviderSetupView["sources"][number] | undefined;
  readonly editing: string | null;
  readonly fallback: boolean;
  readonly several: boolean;
  readonly blocked: boolean;
  readonly soleDailyLimit: boolean;
  readonly agentProfileOptions: readonly GatewayAgentProfileOption[];
  readonly accountOf: (row: Row) => AccountView | undefined;
  readonly providerOf: (row: Row) => string | undefined;
  readonly settingsFor: (row: Row) => Row["settings"];
  readonly rowModelOptions: (
    row: Row,
    account: AccountView | undefined,
    profile: AccountProfileView | undefined,
  ) => ReturnType<typeof gatewayProviderModelOptions>;
  readonly move: (index: number, offset: -1 | 1) => void;
  readonly setEditing: (id: string | null) => void;
  readonly removeReviewer: (id: string) => void;
  readonly update: (id: string, change: Partial<Row>) => void;
}): React.ReactElement {
  return (
    <ol className="divide-y divide-cyan-200/10 border-y border-cyan-200/10">
      {rows.map((row, index) => {
        const account = accountOf(row);
        const profile = options.profileFor(account);
        const existing = observed.profiles.find(
          (candidate) => candidate.id === row.profileId,
        );
        const expanded = editing === row.id;
        const denied =
          existing?.decision.allowed === false
            ? existing.decision.reason
            : null;
        return (
          <li
            key={row.id}
            // The reviewer being edited carries the accent edge of the
            // active dashboard section, so its fields read as its own. An
            // inset edge leaves the list's dividers untouched; other rows
            // stay aligned with the Reviewers heading.
            className={
              expanded
                ? "bg-cyan-300/[0.05] px-3 py-4 shadow-[inset_2px_0_0_var(--color-cyan-200)]"
                : "py-4"
            }
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 text-sm">
                <p className="break-words font-medium text-cyan-50">
                  {index + 1}. {row.model || "Choose a model"}{" "}
                  {index === 0 ? (
                    <Badge tone="neutral">Primary</Badge>
                  ) : fallback ? (
                    <Badge tone="neutral">Fallback</Badge>
                  ) : null}{" "}
                </p>
                <p className="break-words text-xs leading-5 text-slate-400">
                  {account?.label ?? existing?.label ?? "Choose an account"}
                </p>
                <GatewayReviewerRowStatus
                  bindingId={row.bindingId}
                  model={row.model}
                  account={account}
                  profile={profile}
                  accounts={options}
                  settings={settingsFor(row)}
                  dailyLimit={
                    !soleDailyLimit &&
                    hasDailyRequestLimit({
                      provider: providerOf(row),
                      model: row.model,
                    })
                  }
                />
              </div>
              <div className="flex items-center gap-2">
                {several ? (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="px-3"
                      disabled={blocked || index === 0}
                      aria-label={`Move reviewer ${index + 1} up`}
                      title="Move up"
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp aria-hidden className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="px-3"
                      disabled={blocked || index === rows.length - 1}
                      aria-label={`Move reviewer ${index + 1} down`}
                      title="Move down"
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown aria-hidden className="size-4" />
                    </Button>
                  </>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={blocked}
                  aria-expanded={expanded}
                  aria-controls={`${row.id}-settings`}
                  onClick={() => setEditing(expanded ? null : row.id)}
                >
                  {expanded ? "Done" : "Edit"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={blocked || rows.length === 1}
                  title={
                    rows.length === 1
                      ? "Keep at least one reviewer"
                      : undefined
                  }
                  onClick={() => removeReviewer(row.id)}
                >
                  Remove
                </Button>
              </div>
            </div>
            {expanded ? (
              <div id={`${row.id}-settings`} className="mt-4 grid gap-4">
                <SelectField
                  label={`Account for reviewer ${index + 1}`}
                  value={row.bindingId}
                  placeholder="Choose an account"
                  hint={
                    accounts.length === 0 && !options.loading
                      ? "Connect and activate an account in Connections first."
                      : undefined
                  }
                  disabled={blocked}
                  options={accounts.map((candidate) => ({
                    value: candidate.binding!.id,
                    label: candidate.label,
                    description: candidate.profileLabel,
                    disabled:
                      candidate.origin === "personal"
                        ? source?.personalAccountDecision?.allowed === false
                        : source?.decision.allowed === false,
                  }))}
                  onValueChange={(bindingId) => {
                    const selected = accounts.find(
                      (candidate) => candidate.binding?.id === bindingId,
                    );
                    const next = options.profileFor(selected);
                    update(row.id, {
                      profileId: undefined,
                      savedSettings: false,
                      editedSettings: false,
                      bindingId,
                      profileRef: selected?.profileId ?? "",
                      model: "",
                      settings: {
                        ...defaultProviderSelectionSettings({
                          authMode: "codex_account_gateway",
                          model: "",
                          connection: next?.connection,
                          gatewayProfileRef: next?.id,
                        }),
                        requiredHealthy: row.settings.requiredHealthy,
                      },
                    });
                  }}
                />
                <h4 className="text-sm font-semibold text-cyan-50">
                  Model and review settings
                </h4>
                <ProviderModelFields
                  authMode="codex_account_gateway"
                  model={row.model}
                  onModelChange={(model) =>
                    update(row.id, {
                      profileId: undefined,
                      savedSettings: false,
                      editedSettings: false,
                      model,
                      settings: {
                        ...defaultProviderSelectionSettings({
                          authMode: "codex_account_gateway",
                          model,
                          connection: profile?.connection,
                          gatewayProfileRef: profile?.id,
                        }),
                        ...(row.settings.agentProfileRef
                          ? {
                              agentProfileRef: row.settings.agentProfileRef,
                            }
                          : {}),
                        requiredHealthy: row.settings.requiredHealthy,
                      },
                    })
                  }
                  modelOptions={rowModelOptions(row, account, profile)}
                  modelChoice="catalog"
                  allowCustomModel={false}
                  modelStatus={
                    <GatewayModelCatalogStatus
                      account={account}
                      profile={profile}
                      accounts={options}
                      bindingId={row.bindingId}
                    />
                  }
                  settings={settingsFor(row)}
                  onSettingsChange={(settings) =>
                    update(row.id, {
                      editedSettings: true,
                      settings: {
                        ...settings,
                        requiredHealthy: row.settings.requiredHealthy,
                      },
                    })
                  }
                  connection={profile?.connection}
                  gatewayProfileRef={profile?.id}
                  agentProfileOptions={agentProfileOptions}
                  disabled={blocked}
                  settingsReady={
                    row.savedSettings === true ||
                    profile?.connection?.modelSettings.some(
                      (model) => model.modelId === row.model,
                    ) === true
                  }
                  hasSavedSettings={row.savedSettings === true}
                  hasEditedSettings
                />
                {denied ? (
                  <p className="text-xs text-amber-100">
                    {providerSetupDenialText(denied)}
                  </p>
                ) : null}
                {row.bindingId && !account ? (
                  <GatewayBindingStatus
                    accounts={options}
                    bindingId={row.bindingId}
                    busy={blocked}
                  />
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
