"use client";

import type { ReviewModelOption } from "@reviewrouter/features-review-providers";
import { Badge, LinkButton } from "@reviewrouter/ui";
import {
  managedKeyAuthModeOf,
  providerCreatorText,
  providerListDenialText,
  providerListWideReasons,
  providerUsageText,
  type ProviderListDecision,
  type ProviderListDenialReason,
  type ProviderListRow,
  type ProviderListUsage,
  type ProviderListView,
} from "../../application/provider-list-model";
import { getReadyGatewayAccounts } from "../../application/dashboard-provider-setup-readiness";
import { ProviderAuthLogoFrame } from "../../../provider-catalog/ui";
import { ManagedKeyRotationDialog } from "./managed-key-rotation-dialog";
import {
  archiveProviderProfile,
  clearWorkspaceDefaultProvider,
  useProviderListView,
} from "../../adapters/outbound-http/provider-setup-api";
import { ProviderSetupDialog } from "./provider-setup-dialog-shell";
import type {
  AccountsPage,
  AccountsResult,
  GatewayAgentProfileOption,
} from "../../../account-gateway/public";
import {
  credentialKeptText,
  providerSourceText,
} from "../../application/provider-list-copy";
import {
  type DialogContext,
  ProviderProfileEditDialog,
} from "./provider-profile-edit-dialog";
import { ConfirmActionDialog } from "./provider-confirm-action-dialog";

export type ProviderListProps = Readonly<{
  view: ProviderListView;
  mutationsEnabled: boolean;
  modelOptions: readonly ReviewModelOption[];
  gatewayAccounts: AccountsResult<AccountsPage> | undefined;
  agentProfileOptions: readonly GatewayAgentProfileOption[];
  /** Where Access rights are changed. */
  accessRightsHref: string;
  accountsHref?: string;
  autoOpenAddProvider?: boolean;
}>;

const changesOff: ProviderListDecision = {
  allowed: false,
  reason: "workspace_admin_required",
};

/**
 * Reasons stated once above the list instead of on every row; an action
 * refused for one of them is left out of its row rather than shown disabled
 * again and again.
 */
const listExplainedReasons: ReadonlySet<ProviderListDenialReason> = new Set([
  ...providerListWideReasons,
  "profile_creator_required",
]);

/** Whether a row shows the action: allowed, or refused for its own reason. */
function shown(
  decision: ProviderListDecision | null,
): decision is ProviderListDecision {
  return (
    decision !== null &&
    (decision.allowed || !listExplainedReasons.has(decision.reason))
  );
}

/**
 * The workspace's providers: one row per credential and model, the default
 * first, with what uses each and who added it. Every action is decided on the
 * server by the provider management policy; one the viewer cannot take stays
 * visible, disabled, with its reason.
 */
export function ProviderList(props: ProviderListProps): React.ReactElement {
  const { mutationsEnabled } = props;
  const view = useProviderListView(props.view);
  const dialog = {
    workspaceId: view.workspaceId,
    mutationsEnabled,
    modelOptions: props.modelOptions,
    gatewayAccounts: props.gatewayAccounts,
    agentProfileOptions: props.agentProfileOptions,
  } as const;
  const add = mutationsEnabled ? view.add : changesOff;
  const empty = view.rows.length === 0;
  const accountsHref = props.accountsHref;
  const accountsFirst =
    empty &&
    add.allowed &&
    Boolean(accountsHref) &&
    props.gatewayAccounts?.status === "ok" &&
    props.gatewayAccounts.value.nextCursor === null &&
    getReadyGatewayAccounts(props.gatewayAccounts).length === 0;
  const wideReasons = new Set(
    view.rows.flatMap((row) =>
      rowDecisions(row).flatMap((decision) =>
        decision.allowed ? [] : [decision.reason],
      ),
    ),
  );
  return (
    <section className="grid gap-4" aria-label="Workspace providers">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-cyan-200/10 pb-4">
        <div className="grid min-w-0 gap-1">
          <p className="text-sm font-semibold text-cyan-50">
            {view.rows.length === 0
              ? "No providers yet"
              : `${view.rows.length} ${view.rows.length === 1 ? "provider" : "providers"}`}
          </p>
          <p className="max-w-2xl text-sm leading-6 text-slate-400">
            {accountsFirst
              ? "Connect a provider account in Accounts, then return here to choose its model and make it available for reviews."
              : "Repositories without a provider of their own inherit the default. You can choose a different provider from the repository’s row in Repositories."}
          </p>
          {view.rows.length > 0 && !view.hasDefault ? (
            <p className="text-xs leading-5 text-amber-100/85">
              No default provider: repositories without a provider of their own
              do not review until one is made the default.
            </p>
          ) : null}
          {!mutationsEnabled ? (
            <p className="text-xs leading-5 text-amber-100/85">
              Changes are turned off for this dashboard.
            </p>
          ) : view.accessRightsAdminOnly && !view.viewerIsAdmin ? (
            <p className="text-xs leading-5 text-amber-100/85">
              {providerListDenialText("access_rights_admin_only")}{" "}
              <a className="underline" href={props.accessRightsHref}>
                Access rights
              </a>
            </p>
          ) : view.accessRightsAdminOnly ? (
            <p className="text-xs leading-5 text-slate-400">
              <a className="underline" href={props.accessRightsHref}>
                Access rights
              </a>{" "}
              are on: other members cannot change providers.
            </p>
          ) : wideReasons.has("workspace_admin_required") ? (
            <p className="text-xs leading-5 text-slate-400">
              Only workspace owners and admins set the default and replace saved
              keys.
            </p>
          ) : null}
          {mutationsEnabled &&
          !(view.accessRightsAdminOnly && !view.viewerIsAdmin) &&
          wideReasons.has("profile_creator_required") ? (
            <p className="text-xs leading-5 text-slate-400">
              You can edit or remove the providers you added.
            </p>
          ) : null}
        </div>
        <div className="grid justify-items-start gap-1 sm:justify-items-end">
          {accountsFirst && accountsHref ? (
            <LinkButton href={accountsHref} size="sm">
              Go to Accounts
            </LinkButton>
          ) : null}
          <ProviderSetupDialog
            {...dialog}
            target={{ kind: "workspace" }}
            mode="add"
            triggerLabel="Add provider"
            triggerVariant={empty && !accountsFirst ? "solid" : "outline"}
            triggerSize="sm"
            triggerClassName="rounded-xl"
            triggerDisabled={!add.allowed}
            initiallyOpen={props.autoOpenAddProvider === true}
          />
          {!add.allowed &&
          mutationsEnabled &&
          !providerListWideReasons.has(add.reason) ? (
            <p className="max-w-xs text-xs leading-5 text-slate-400 sm:text-right">
              {providerListDenialText(add.reason)}
            </p>
          ) : null}
        </div>
      </div>

      {!empty ? (
        <ul className="grid divide-y divide-cyan-200/10">
          {view.rows.map((row) => (
            <ProviderListItem
              key={row.id}
              row={row}
              dialog={dialog}
              mutationsEnabled={mutationsEnabled}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function ProviderListItem({
  row,
  dialog,
  mutationsEnabled,
}: {
  readonly row: ProviderListRow;
  readonly dialog: DialogContext;
  readonly mutationsEnabled: boolean;
}): React.ReactElement {
  const actions = mutationsEnabled
    ? row.actions
    : {
        edit: changesOff,
        makeDefault: row.actions.makeDefault && changesOff,
        removeDefault: row.actions.removeDefault && changesOff,
        remove: changesOff,
        replaceKey: row.actions.replaceKey && changesOff,
      };
  // Reasons the list states once are not repeated on the row.
  const reasons = mutationsEnabled
    ? [
        ...new Set(
          rowDecisions(row).flatMap((decision) =>
            !decision.allowed && !listExplainedReasons.has(decision.reason)
              ? [providerListDenialText(decision.reason)]
              : [],
          ),
        ),
      ]
    : [];
  const managedAuthMode = managedKeyAuthModeOf(row);

  return (
    <li className="grid gap-3 py-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start lg:gap-6">
      <div className="flex min-w-0 items-start gap-3">
        <ProviderAuthLogoFrame
          authMode={row.authMode}
          providerId={row.providerId}
        />
        <div className="grid min-w-0 gap-1">
          <p className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="min-w-0 break-words text-sm font-semibold text-cyan-50">
              {row.label}
            </span>
            {row.isDefault ? (
              <Badge tone="accent" size="xs">
                Default
              </Badge>
            ) : null}
            {row.account && !row.account.available ? (
              <Badge tone="warning" size="xs">
                Account unavailable
              </Badge>
            ) : null}
          </p>
          <p className="min-w-0 break-words text-xs leading-5 text-slate-300">
            {providerSourceText(row)} ·{" "}
            <span className="inline-block max-w-full align-bottom font-mono text-cyan-100 [overflow-wrap:anywhere]">
              {row.model}
            </span>
          </p>
          <p className="min-w-0 break-words text-xs leading-5 text-slate-400">
            <UsageText usage={row.usage} /> · {providerCreatorText(row.creator)}
          </p>
        </div>
      </div>
      <div className="grid gap-2 lg:justify-items-end">
        <div className="flex flex-wrap gap-2 lg:justify-end">
          {shown(actions.edit) ? (
            <ProviderProfileEditDialog
              row={row}
              dialog={dialog}
              decision={actions.edit}
            />
          ) : null}
          {shown(actions.makeDefault) ? (
            <ProviderSetupDialog
              {...dialog}
              target={{ kind: "workspace" }}
              initialProfileId={row.id}
              triggerLabel={row.isDefault ? "Review settings" : "Make default"}
              triggerVariant="outline"
              triggerSize="sm"
              triggerClassName="min-h-9 rounded-lg px-3"
              triggerDisabled={!actions.makeDefault.allowed}
            />
          ) : null}
          {shown(actions.removeDefault) ? (
            <ConfirmActionDialog
              triggerLabel="Remove as default"
              decision={actions.removeDefault}
              title={`Stop using ${row.label} as the default?`}
              body="This provider leaves the default roster. Any other default reviewers stay selected. The provider stays in this list."
              confirmLabel="Remove as default"
              workspaceId={dialog.workspaceId}
              run={() =>
                clearWorkspaceDefaultProvider({
                  workspaceId: dialog.workspaceId,
                  profileId: row.id,
                })
              }
            />
          ) : null}
          {managedAuthMode && shown(actions.replaceKey) ? (
            <ManagedKeyRotationDialog
              workspaceId={dialog.workspaceId}
              authMode={managedAuthMode}
              decision={actions.replaceKey}
            />
          ) : null}
          {shown(actions.remove) ? (
            <ConfirmActionDialog
              triggerLabel="Remove"
              tone="danger"
              decision={actions.remove}
              title={`Remove ${row.label}?`}
              body={`It leaves this workspace's providers, so repositories can no longer choose it. ${credentialKeptText(row)}`}
              confirmLabel="Remove provider"
              workspaceId={dialog.workspaceId}
              run={() =>
                archiveProviderProfile({
                  workspaceId: dialog.workspaceId,
                  profileId: row.id,
                })
              }
            />
          ) : null}
        </div>
        {reasons.length > 0 ? (
          <ul className="grid gap-0.5 text-xs leading-5 text-slate-400 lg:max-w-sm lg:text-right">
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        ) : null}
      </div>
    </li>
  );
}

function rowDecisions(row: ProviderListRow): readonly ProviderListDecision[] {
  const { edit, makeDefault, removeDefault, replaceKey, remove } = row.actions;
  return [edit, makeDefault, removeDefault, replaceKey, remove].filter(
    (decision): decision is ProviderListDecision => decision !== null,
  );
}

function UsageText({
  usage,
}: {
  readonly usage: ProviderListUsage;
}): React.ReactElement {
  const names = usage.repositories.map((repository) => repository.fullName);
  const shown = names.slice(0, 3);
  return (
    <>
      {providerUsageText(usage)}
      {shown.length > 0 ? (
        <>
          {": "}
          <span className="text-slate-300">{shown.join(", ")}</span>
          {names.length > shown.length
            ? ` and ${names.length - shown.length} more`
            : ""}
        </>
      ) : null}
    </>
  );
}
