import { effectiveReviewSettings } from "@reviewrouter/features-review-config";
import { RepositoryPolicyEditor } from "../../features/repository/ui";
import { repositoryPolicyActions } from "../repository-actions";
import { repositorySettingsOverrides } from "./dashboard-workspace-data";
import type { RepositoryTableProps } from "./repository-table-props";

type RepositoryConfig = RepositoryTableProps["repositoryConfigs"][number];

/** Shared repository settings keep SCM-specific installation controls outside. */
export function RepositoryReviewControls({
  workspaceId,
  repository,
  workspacePolicy,
  repositoryPolicy,
  contextConnections,
  mutationsEnabled,
  canEdit,
}: {
  readonly workspaceId: string;
  readonly repository: RepositoryTableProps["repositoryReadiness"][number]["repository"];
  readonly workspacePolicy: NonNullable<
    RepositoryTableProps["workspacePolicy"]
  >;
  readonly repositoryPolicy: RepositoryConfig | undefined;
  readonly contextConnections: RepositoryTableProps["contextConnections"];
  readonly mutationsEnabled: boolean;
  readonly canEdit: boolean;
}): React.ReactElement {
  const providers = repositoryPolicy?.effective?.providers ?? [];
  return (
    <RepositoryPolicyEditor
      actions={repositoryPolicyActions}
      workspaceId={workspaceId}
      repository={repository}
      settings={effectiveReviewSettings(
        workspacePolicy,
        repositoryPolicy?.policy ?? null,
      )}
      overrides={repositorySettingsOverrides(repositoryPolicy?.policy ?? null)}
      legacy={
        repositoryPolicy?.status === "resave_required" &&
        repositoryPolicy.expectedVersion !== null &&
        repositoryPolicy.policy === null
      }
      expectedVersion={repositoryPolicy?.expectedVersion ?? null}
      providerCount={
        repositoryPolicy?.effective?.providerMode === "fallback"
          ? 1
          : Math.max(providers.length, 1)
      }
      primaryAuthMode={providers[0]?.authMode}
      contextConnections={contextConnections}
      mutationsEnabled={mutationsEnabled && canEdit}
      editDisabledReason={
        canEdit
          ? undefined
          : "A workspace administrator or repository Maintainer must change these settings. The workspace may restrict changes to administrators."
      }
    />
  );
}
