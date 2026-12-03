import {
  defaultReviewProviderMode,
  type ReviewProviderMode,
} from "@reviewrouter/features-review-config/review-configuration";
import type { ReviewProviderSelection } from "@reviewrouter/features-review-config/review-policy-document";
import type { ProviderSetupView } from "../../application/provider-setup-model";
import type { ProviderSetupDialogTarget } from "../../application/provider-setup-target";
import { defaultProviderSelectionSettings } from "./provider-model-fields";

export type Row = {
  id: string;
  profileId?: string | undefined;
  bindingId: string;
  profileRef: string;
  model: string;
  settings: Omit<ReviewProviderSelection, "profileId">;
  savedSettings?: boolean;
  editedSettings?: boolean;
};

export const providerModeOptions = [
  {
    value: "parallel",
    label: "Together, in parallel",
    hint: "Every reviewer checks each pull request and their findings are combined.",
  },
  {
    value: "fallback",
    label: "Fallback in order",
    // Admission runs this only on a runtime that declares the ordered plan
    // (ai-docs/architecture/67-provider-interaction-mode.md).
    hint: "Reviewers run one at a time, top to bottom. The next one starts only when the one above it can't finish the review because of quota, sign-in, a timeout or an unavailable model.",
  },
] as const satisfies readonly {
  value: ReviewProviderMode;
  label: string;
  hint: string;
}[];

/**
 * The mode of the roster the editor opens with: the workspace default, or a
 * repository's own roster or the workspace roster it inherits. A bulk
 * assignment starts an empty roster with the default mode.
 */
export function storedMode(
  view: ProviderSetupView,
  target: ProviderSetupDialogTarget,
): ReviewProviderMode {
  if (target.kind === "repositories") return defaultReviewProviderMode;
  const repository =
    target.kind === "repository"
      ? view.repositories.find((row) => row.id === target.repository.id)
      : null;
  const ownSelections = Boolean(
    repository?.selections?.length || repository?.selection,
  );
  return (
    (ownSelections ? repository?.providerMode : view.providerMode) ??
    defaultReviewProviderMode
  );
}

export function workspaceDefaultSelections(
  view: ProviderSetupView,
): readonly ReviewProviderSelection[] {
  return (
    view.defaultSelections ??
    (view.defaultSelection ? [view.defaultSelection] : [])
  );
}

export function storedRows(
  view: ProviderSetupView,
  target: ProviderSetupDialogTarget,
  prefix: string,
  initialProfileId?: string,
): Row[] {
  const repository =
    target.kind === "repository"
      ? view.repositories.find((row) => row.id === target.repository.id)
      : null;
  const own =
    repository?.selections ??
    (repository?.selection ? [repository.selection] : []);
  const defaults = workspaceDefaultSelections(view);
  const selections =
    target.kind === "workspace"
      ? defaults
      : target.kind === "repository"
        ? own.length
          ? own
          : defaults
        : [];
  const rows = selections.map((selection, index): Row => {
    const profile = view.profiles.find((row) => row.id === selection.profileId);
    const { profileId, ...settings } = selection;
    return {
      id: `${prefix}-${index}`,
      profileId,
      bindingId: profile?.gatewayBindingId ?? "",
      profileRef: profile?.gatewayProfileRef ?? "",
      model: profile?.model ?? "",
      settings,
      savedSettings: true,
    };
  });
  const initial = initialProfileId
    ? view.profiles.find((row) => row.id === initialProfileId)
    : null;
  if (
    initial?.authMode === "codex_account_gateway" &&
    !rows.some((row) => row.profileId === initial.id)
  )
    rows.push({
      id: `${prefix}-initial`,
      profileId: initial.id,
      bindingId: initial.gatewayBindingId ?? "",
      profileRef: initial.gatewayProfileRef ?? "",
      model: initial.model,
      settings: {
        ...defaultProviderSelectionSettings({
          authMode: initial.authMode,
          model: initial.model,
        }),
        requiredHealthy: true,
      },
    });
  return rows;
}
