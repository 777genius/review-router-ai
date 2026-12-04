import type {
  HostedAccountSafeSummary,
  HostedPoolSafeSummary,
} from "@reviewrouter/features-hosted-account-pool";

export type HostedSessionSource = "repository_secret" | "hosted_workspace_pool";

export type HostedPoolRepositoryView = Readonly<{
  id: string;
  fullName: string;
  visibility: string;
  source: HostedSessionSource;
  bindingId: string | null;
  bindingVersion: number;
  activation: "legacy" | "pending" | "active";
  eligible: boolean;
}>;

export function isHostedWorkspacePoolSessionReady(
  repository:
    | Pick<HostedPoolRepositoryView, "source" | "activation">
    | null
    | undefined,
): boolean {
  return (
    repository?.source === "hosted_workspace_pool" &&
    repository.activation === "active"
  );
}

export type HostedPoolDashboardView = Readonly<{
  gate: "enabled" | "feature_disabled" | "entitlement_denied";
  pool: HostedPoolSafeSummary | null;
  accounts: readonly HostedAccountSafeSummary[];
  repositories: readonly HostedPoolRepositoryView[];
}>;
