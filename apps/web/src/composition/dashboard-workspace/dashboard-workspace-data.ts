import type { GitLabRepositoryReviewFacts } from "./gitlab-managed-repository-status";
import type { DashboardRuntimeReleases } from "../../features/workflow-provisioning/server";
import type { GatewayReviewV2RepositoryReadiness } from "../../features/account-gateway/server";
import type { PrismaRepositoryConnectionRepository } from "@reviewrouter/features-repositories";
import type { listWorkspaceRepositoryHealth } from "@reviewrouter/features-repo-health";
import type { freeBetaEntitlement } from "@reviewrouter/features-entitlements";
import type { listWorkspaceOutboxFailures } from "@reviewrouter/features-outbox";
import type { PrismaOrgRulesetProvisioningRepository } from "@reviewrouter/features-org-ruleset-provisioning";
import type { listRepositoryWorkflowProvisioning } from "@reviewrouter/features-workflow-provisioning";
import type {
  EffectiveReviewConfiguration,
  PersistedReviewConfiguration,
  RepositoryReviewPolicy,
  RepositoryReviewSettings,
  ReviewConfiguration,
  WorkspaceProviderProfile,
  WorkspaceReviewPolicy,
} from "@reviewrouter/features-review-config";
import type { getWorkspaceSupportDiagnostics } from "@reviewrouter/features-support-diagnostics";
import type { RepositoryScanSnapshot } from "../../features/repository/public";
import type { ProviderListView } from "../../features/provider-setup/public";
import type { loadHostedPoolDashboardView } from "../../features/hosted-account-pool/server";
import type { DashboardWorkspace } from "../../features/source-connections/public";

export type DashboardWorkspaceData = {
  runtimeReleases?: DashboardRuntimeReleases | null;
  hasWorkspaceWideAccess: boolean;
  workspace: DashboardWorkspace;
  repositoryCount: number;
  repositories: readonly (Awaited<
    ReturnType<
      PrismaRepositoryConnectionRepository["listWorkspaceRepositories"]
    >
  >[number] &
    GitLabRepositoryReviewFacts)[];
  health: readonly Awaited<
    ReturnType<typeof listWorkspaceRepositoryHealth>
  >[number][];
  provisioning: readonly Awaited<
    ReturnType<typeof listRepositoryWorkflowProvisioning>
  >[number][];
  providerSetup: readonly {
    readonly repositoryId: string | null;
    readonly providerKind: string;
    readonly authMode: string;
    readonly state: string;
    readonly updatedAt: Date;
  }[];
  gatewayReadiness: ReadonlyMap<string, GatewayReviewV2RepositoryReadiness>;
  entitlement: ReturnType<typeof freeBetaEntitlement>;
  reviewConfig: PersistedReviewConfiguration | null;
  /** Why the workspace has no ready configuration; null when not read. */
  reviewConfigStatus: EffectiveReviewConfiguration["status"] | null;
  reviewConfigExpectedVersion: number | null;
  /**
   * The stored workspace document, also when it selects no default; null
   * when there is none or it cannot be read.
   */
  workspacePolicy: WorkspaceReviewPolicy | null;
  /** Active workspace providers by ID, for naming selections. */
  providerProfiles: ReadonlyMap<string, WorkspaceProviderProfile>;
  reviewDraftPullRequests?: boolean;
  reviewsPaused?: boolean;
  reviewPauseRevision?: string;
  /** Access rights: only owners and admins manage providers. */
  providerManagementAdminOnly?: boolean;
  canEditOtherSettings?: boolean;
  /** The viewer may set the workspace default (owner/admin). */
  canSetDefaultProvider?: boolean;
  /** The Providers list; null outside it or for a non-member. */
  providerList?: ProviderListView | null;
  repositoryConfigs: readonly {
    readonly repositoryId: string;
    /** The repository's own stored document, when it is readable. */
    readonly config: PersistedReviewConfiguration | null;
    /** The configuration the repository reviews with; null selects none. */
    readonly effective: ReviewConfiguration | null;
    readonly status: EffectiveReviewConfiguration["status"] | null;
    readonly expectedVersion: number | null;
    /** Its stored document, also without a provider; null when none. */
    readonly policy: RepositoryReviewPolicy | null;
  }[];
  outboxFailures: Awaited<ReturnType<typeof listWorkspaceOutboxFailures>>;
  supportDiagnostics: Awaited<
    ReturnType<typeof getWorkspaceSupportDiagnostics>
  > | null;
  orgRuleset: Awaited<
    ReturnType<PrismaOrgRulesetProvisioningRepository["findByWorkspaceId"]>
  > | null;
  hostedPool: Awaited<ReturnType<typeof loadHostedPoolDashboardView>>;
  /** Scan progress for workspace-wide viewers in Repositories; else null. */
  repositoryScan?: {
    readonly actorId: string;
    readonly snapshot: RepositoryScanSnapshot;
  } | null;
};

/** The resolver's effective configuration of each repository, for readiness. */
export function repositoryEffectiveConfigs(
  repositoryConfigs: DashboardWorkspaceData["repositoryConfigs"],
): Readonly<{
  effectiveConfigs: ReadonlyMap<string, ReviewConfiguration | null>;
}> {
  return {
    effectiveConfigs: new Map(
      repositoryConfigs.map(
        (item) => [item.repositoryId, item.effective] as const,
      ),
    ),
  };
}

/** A repository document's overrides; null when it has none of its own. */
export function repositorySettingsOverrides(
  policy: RepositoryReviewPolicy | null,
): RepositoryReviewSettings | null {
  if (!policy) return null;
  const {
    schemaVersion: _schemaVersion,
    providers: _providers,
    ...settings
  } = policy;
  void _schemaVersion;
  void _providers;
  return settings;
}
