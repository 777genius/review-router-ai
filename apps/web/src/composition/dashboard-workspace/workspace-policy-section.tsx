import type { ContextConnectionMetadata } from "@reviewrouter/features-review-context-tools";
import {
  type effectiveReviewSettings,
  reviewProviderModeOf,
} from "@reviewrouter/features-review-config";
import { WorkspaceReviewSettingsForm } from "../../features/repository/ui";
import { saveWorkspaceReviewConfigClientAction } from "../../features/provider-setup/adapters/actions/review-config-actions";
import { dashboardSectionHref } from "../../features/dashboard-navigation/public";
import type { DashboardWorkspaceData } from "./dashboard-workspace-data";
import {
  providerLabelWithModel,
  type workspaceProviderSummary,
} from "./workspace-provider-summaries";

export function WorkspacePolicySection({
  data,
  workspaceSettings,
  defaultSummary,
  workspaceKey,
  contextConnections,
  mutationsEnabled,
}: {
  readonly data: Pick<
    DashboardWorkspaceData,
    | "workspace"
    | "hasWorkspaceWideAccess"
    | "workspacePolicy"
    | "reviewConfigExpectedVersion"
    | "reviewConfigStatus"
  >;
  readonly workspaceSettings: ReturnType<typeof effectiveReviewSettings>;
  readonly defaultSummary: ReturnType<typeof workspaceProviderSummary>;
  readonly workspaceKey: string;
  readonly contextConnections: readonly ContextConnectionMetadata[];
  readonly mutationsEnabled: boolean;
}): React.ReactElement {
  const { hasWorkspaceWideAccess, workspace } = data;
  return (
    <section className="space-y-5">
      {hasWorkspaceWideAccess ? (
        <>
          <p className="max-w-3xl text-sm leading-6 text-slate-400">
            Repositories without a provider of their own review with the
            default provider and these settings. A repository can override
            both from its row in Repositories.
          </p>
          <p
            className="text-sm text-slate-300"
            aria-label="Default review provider"
          >
            {(defaultSummary.profiles?.length ?? 0) > 1
              ? `Default reviewers: ${defaultSummary.profiles!.map((profile) => (profile ? providerLabelWithModel(profile) : "Unavailable reviewer")).join("; ")}`
              : defaultSummary.profile
                ? `Default provider: ${providerLabelWithModel(defaultSummary.profile)}`
                : defaultSummary.source === "unreadable"
                  ? "Default provider unavailable: saved settings use a retired format."
                  : "No default provider selected."}
          </p>
          <a
            className="inline-block text-sm text-cyan-200 underline"
            href={dashboardSectionHref("providers", workspaceKey)}
          >
            Manage providers and workspace default
          </a>
          <WorkspaceReviewSettingsForm
            saveWorkspaceReviewConfig={
              saveWorkspaceReviewConfigClientAction
            }
            workspaceId={workspace.id}
            expectedVersion={data.reviewConfigExpectedVersion}
            settings={workspaceSettings}
            providerCount={
              // A fallback roster runs one reviewer at a time, so the
              // parallel limits do not apply to it.
              data.workspacePolicy &&
              reviewProviderModeOf(data.workspacePolicy) === "fallback"
                ? 1
                : (data.workspacePolicy?.providers?.length ?? 1)
            }
            primaryAuthMode={defaultSummary.profile?.authMode}
            contextConnections={contextConnections}
            mutationsEnabled={mutationsEnabled}
            submitLabel={
              data.reviewConfigStatus === "resave_required" &&
              data.workspacePolicy === null
                ? "Replace retired settings"
                : undefined
            }
          />
        </>
      ) : (
        <p className="max-w-3xl text-sm leading-6 text-slate-400">
          Workspace owners and admins manage the default provider and
          workspace settings. You can change the provider and settings of
          repositories you maintain from their rows in Repositories.
        </p>
      )}
    </section>
  );
}
