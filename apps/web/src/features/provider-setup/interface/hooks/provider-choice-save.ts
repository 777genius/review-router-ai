import type { ProviderApiKeyRepositoryResult } from "@reviewrouter/features-provider-setup";
import type { ProviderAuthMode } from "@reviewrouter/features-review-providers";
import type { AccountView } from "../../../account-gateway/public";
import type { AccountProfileView } from "../../../provider-catalog/public";
import { dashboardErrorText } from "../../../dashboard-mutations/public";
import type {
  ProviderSelectionSettings,
  ProviderSetupView,
} from "../../application/provider-setup-model";
import type { ProviderSetupDialogTarget } from "../../application/provider-setup-target";
import {
  credentialRequest,
  type SaveOutcome,
} from "../../application/provider-choice-model";
import {
  actionErrorText,
  assignmentText,
} from "../../application/provider-setup-dialog-copy";
import {
  createProviderProfile,
  installManagedProviderKey,
  saveProviderRoster,
  type useProviderSetupCompletion,
} from "../../adapters/outbound-http/provider-setup-api";
import { fitProviderSelectionSettings } from "../components/provider-model-fields";
import type { ProviderChoiceDraft } from "./use-provider-choice-draft";

/** Persists the exact draft and captured revisions selected by the dialog. */
export async function saveProviderChoice({
  workspaceId,
  target,
  view,
  adding,
  onSaved,
  onLockedChange,
  selection,
  canSave,
  stale,
  needsKeyUpload,
  gatewayAccount,
  gatewayProfile,
  authMode,
  model,
  settings,
  credentialCompletion,
  setPending,
  setError,
  setNotice,
  setStale,
  setDeliveryResults,
}: {
  readonly workspaceId: string;
  readonly target: ProviderSetupDialogTarget;
  readonly view: ProviderSetupView;
  readonly adding: boolean;
  readonly onSaved: (outcome: SaveOutcome) => Promise<void>;
  readonly onLockedChange: (locked: boolean) => void;
  readonly selection: ProviderChoiceDraft;
  readonly canSave: boolean;
  readonly stale: boolean;
  readonly needsKeyUpload: boolean;
  readonly gatewayAccount: AccountView | undefined;
  readonly gatewayProfile: AccountProfileView | undefined;
  readonly authMode: ProviderAuthMode | undefined;
  readonly model: string;
  readonly settings: ProviderSelectionSettings | null;
  readonly credentialCompletion: ReturnType<typeof useProviderSetupCompletion>;
  readonly setPending: (pending: boolean) => void;
  readonly setError: (error: string | null) => void;
  readonly setNotice: (notice: string | null) => void;
  readonly setStale: (stale: boolean) => void;
  readonly setDeliveryResults: (
    results: readonly ProviderApiKeyRepositoryResult[],
  ) => void;
}): Promise<void> {
  const {
    choice,
    repositoryView,
    defaultProfile,
    observedHeads,
    source,
    profile,
    draft,
    setDraft,
    makeDefault,
  } = selection;
  if (!choice || !canSave || stale) return;
  setPending(true);
  onLockedChange(true);
  setError(null);
  setNotice(null);
  try {
    if (choice.kind === "default") {
      if (target.kind !== "repository") return;
      if (repositoryView?.source === "repository") {
        const result = await saveProviderRoster({
          workspaceId,
          expectedWorkspaceVersion: observedHeads.workspaceVersion,
          target: {
            kind: "repositories",
            repositories: observedHeads.repositories,
          },
          reviewers: null,
        });
        if (result.status === "error") {
          setStale(result.error === "dashboard_action_stale");
          setError(actionErrorText(result));
          return;
        }
        const failed = result.results.find((row) => row.status !== "applied");
        if (failed) {
          setStale(failed.status === "conflict");
          setError(assignmentText(failed));
          return;
        }
      }
      await onSaved({
        kind: "repository",
        provider: defaultProfile
          ? {
              authMode: defaultProfile.authMode,
              credentialKind: defaultProfile.credentialKind,
            }
          : null,
      });
      return;
    }
    const repositoryIds =
      target.kind === "workspace"
        ? []
        : target.kind === "repository"
          ? [target.repository.id]
          : target.repositories.map((repository) => repository.id);
    let installedResults: readonly ProviderApiKeyRepositoryResult[] = [];
    if (
      source?.credentialKind === "managed_api_key" &&
      repositoryIds.length > 0 &&
      (needsKeyUpload ||
        repositoryIds.some(
          (id) => !source.managedKey?.installedRepositoryIds.includes(id),
        ))
    ) {
      const apiKey = draft.apiKey.trim();
      setDraft((current) => ({ ...current, apiKey: "" }));
      const installed = await installManagedProviderKey({
        workspaceId,
        authMode: source.authMode as
          | "mimo_token_plan_api_key"
          | "openrouter_api_key"
          | "claude_code_api_key",
        ...(needsKeyUpload ? { apiKey } : {}),
        repositoryIds,
      });
      installedResults = installed.results;
      setDeliveryResults(installedResults);
      await credentialCompletion.complete();
      if (
        repositoryIds.some(
          (id) =>
            installedResults.find((result) => result.repositoryId === id)
              ?.status !== "applied",
        )
      ) {
        setNotice(
          "Provider settings have not been changed. Finish key installation in the repositories below, then try again.",
        );
        return;
      }
    }
    if (adding && !makeDefault && source) {
      // Only added to the list: its review settings belong to selections.
      const created = await createProviderProfile({
        workspaceId,
        credential: credentialRequest(source, {
          bindingId: gatewayAccount?.binding?.id ?? "",
          gatewayProfileRef: gatewayAccount?.profileId ?? "",
          repositoryId: "",
        }),
        model: model.trim(),
      });
      if (created.status === "error") {
        setError(actionErrorText(created));
        return;
      }
      if (created.created === false) {
        // A concurrent add may have changed the list since this dialog opened.
        await credentialCompletion.complete({ refreshDashboard: false });
        setNotice("This provider is already in the list.");
        return;
      }
      await onSaved({ kind: "workspace", madeDefault: false });
      return;
    }
    // Existing selections retain their explicit saved settings. Catalog outages
    // must not turn an omitted/default effort into a new inferred value.
    const fitted = source
      ? fitProviderSelectionSettings({
          authMode: authMode!,
          model,
          settings: settings!,
          connection: gatewayProfile?.connection,
          gatewayProfileRef: gatewayProfile?.id,
        })
      : settings!;
    const storedSelection =
      choice.kind === "profile"
        ? repositoryView?.selection?.profileId === choice.profileId
          ? repositoryView.selection
          : view.defaultSelection?.profileId === choice.profileId
            ? view.defaultSelection
            : null
        : null;
    const result = await saveProviderRoster({
      workspaceId,
      expectedWorkspaceVersion: observedHeads.workspaceVersion,
      target:
        target.kind === "workspace"
          ? { kind: "workspace" }
          : {
              kind: "repositories",
              repositories: observedHeads.repositories,
            },
      reviewers: [
        {
          provider:
            choice.kind === "profile"
              ? { kind: "profile", profileId: choice.profileId }
              : {
                  kind: "new",
                  credential: credentialRequest(source!, {
                    bindingId: gatewayAccount?.binding?.id ?? "",
                    gatewayProfileRef: gatewayAccount?.profileId ?? "",
                    repositoryId: repositoryIds[0] ?? "",
                  }),
                  model: model.trim(),
                },
          settings: {
            ...fitted,
            requiredHealthy: storedSelection?.requiredHealthy ?? true,
          },
        },
      ],
    });
    if (result.status === "error") {
      setStale(result.error === "dashboard_action_stale");
      setError(actionErrorText(result));
      return;
    }
    if (result.results.some((row) => row.status === "conflict")) {
      setStale(true);
      setError(dashboardErrorText("dashboard_action_stale"));
      return;
    }
    if (target.kind === "repositories") {
      await onSaved({
        kind: "results",
        results: result.results,
        deliveryResults: installedResults,
      });
      return;
    }
    if (target.kind === "repository") {
      const outcome = result.results[0];
      if (outcome && outcome.status !== "applied") {
        setError(assignmentText(outcome));
        return;
      }
      await onSaved({
        kind: "repository",
        provider: {
          authMode: authMode!,
          credentialKind: (source ?? profile)!.credentialKind,
        },
      });
      return;
    }
    await onSaved({ kind: "workspace", madeDefault: true });
  } catch (caught) {
    setError(
      dashboardErrorText(
        caught instanceof Error ? caught.message : "dashboard_action_failed",
      ),
    );
  } finally {
    setPending(false);
    onLockedChange(false);
  }
}
