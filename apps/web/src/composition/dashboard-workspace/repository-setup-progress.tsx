import { scmProviderCapability } from "@reviewrouter/shared/scm";
import type { GatewayReviewV2RepositoryReadiness } from "../../features/account-gateway/server";
import { LinkButton } from "@reviewrouter/ui";
import { RepositorySetupProgressPanel as RepositorySetupProgressPanelClient } from "../../features/repository/ui";
import type { ApiKeySetupIntent } from "../../features/provider-catalog/public";
import type {
  RepositorySetupStepId,
  ReviewRuntimeCompatibility,
} from "@reviewrouter/features-provider-setup";
import type { ReviewConfiguration } from "@reviewrouter/features-review-config";
import {
  ProviderLine,
  type ProviderLineSummary,
  ProviderSetupDialog,
  type ProviderSetupRepositoryContext,
} from "../../features/provider-setup/server";
import { repositorySetupActions } from "../repository-actions";
import type { ReviewModelOption } from "../../features/provider-catalog/server";
import { dashboardSectionHref } from "../../features/dashboard-navigation/public";
import {
  credentialStepLabel,
  credentialStepOf,
} from "../../features/provider-setup/public";
import type { DashboardWorkspace } from "../../features/source-connections/public";
import type {
  GatewayAgentProfileOption,
  AccountsPage,
  AccountsResult,
} from "../../features/account-gateway/public";
import type { DashboardWorkspaceData } from "./dashboard-workspace-data";

export type ProviderDialogProps = Readonly<{
  workspaceId: string;
  mutationsEnabled: boolean;
  modelOptions: readonly ReviewModelOption[];
  gatewayAccounts: AccountsResult<AccountsPage> | undefined;
  agentProfileOptions: readonly GatewayAgentProfileOption[];
  initialIntent?: ApiKeySetupIntent | undefined;
}>;

export function RepositorySetupProgressPanel({
  workspace,
  workspaceKey,
  repository,
  setupPullRequestUrl,
  setupIssue,
  workflowCurrent,
  runtimeCompatibility,
  mutationsEnabled,
  providerDialog,
  providerSummary,
  providerContext,
  effectiveConfig,
  currentStep,
  verificationNeeded,
  gatewayAuthorizationBlocked,
  providerRequired,
  gatewayReviewV2Readiness,
}: {
  readonly workspace: DashboardWorkspace;
  readonly workspaceKey: string;
  readonly repository: DashboardWorkspaceData["repositories"][number];
  readonly setupPullRequestUrl: string | null;
  readonly setupIssue: string | null;
  readonly workflowCurrent: boolean;
  readonly runtimeCompatibility: ReviewRuntimeCompatibility;
  readonly mutationsEnabled: boolean;
  readonly providerDialog: ProviderDialogProps;
  readonly providerSummary: ProviderLineSummary;
  readonly providerContext: ProviderSetupRepositoryContext;
  readonly effectiveConfig: ReviewConfiguration | null;
  readonly currentStep: RepositorySetupStepId;
  readonly verificationNeeded: boolean;
  readonly gatewayAuthorizationBlocked: boolean;
  /** Neither the repository nor the workspace selects a provider yet. */
  readonly providerRequired: boolean;
  readonly gatewayReviewV2Readiness?:
    | GatewayReviewV2RepositoryReadiness
    | undefined;
}): React.ReactElement {
  const canManage =
    mutationsEnabled && repository.selected && !repository.archived;
  const providers = effectiveConfig?.providers ?? [];
  const providerSetupBeforeWorkflow = providers.some(
    (provider) => provider.authMode === "codex_subscription_oauth_rotating",
  );
  const target = { kind: "repository", repository: providerContext } as const;
  const credentialStep = providerContext.effective
    ? credentialStepOf(providerContext.effective)
    : null;
  const stepActionClassName =
    "min-h-11 w-full min-w-0 rounded-lg px-3 sm:w-auto sm:min-w-[9.5rem] sm:px-5";
  // Step 3 opens the provider dialog for this repository on its credential
  // part when the provider needs one; without a provider the line above the
  // steps is the one action.
  const enableReviewAction =
    providerContext.effective?.credentialKind === "gateway_binding" ? (
      <LinkButton
        href={dashboardSectionHref("setup", workspaceKey)}
        variant="outline"
        size="sm"
        className={stepActionClassName}
      >
        Manage accounts
      </LinkButton>
    ) : credentialStep ? (
      <ProviderSetupDialog
        {...providerDialog}
        target={target}
        initialStep="credentials"
        triggerLabel={credentialStepLabel(credentialStep)}
        triggerVariant="outline"
        triggerSize="sm"
        triggerClassName={stepActionClassName}
      />
    ) : null;

  return (
    <RepositorySetupProgressPanelClient
      actions={repositorySetupActions}
      workspaceId={workspace.id}
      repositoryId={repository.id}
      repositoryFullName={repository.fullName}
      selected={repository.selected}
      archived={repository.archived}
      initialSetupStatus={repository.setupStatus}
      initialSetupPullRequestUrl={setupPullRequestUrl}
      initialSetupIssue={setupIssue}
      workflowCurrent={workflowCurrent}
      runtimeCompatibility={runtimeCompatibility}
      mutationsEnabled={mutationsEnabled}
      initialStep={currentStep}
      verificationNeeded={verificationNeeded}
      gatewayAuthorizationBlocked={gatewayAuthorizationBlocked}
      providerRequired={providerRequired}
      gatewayReviewV2Readiness={gatewayReviewV2Readiness}
      expectedProviderAuthModes={providers.map((provider) => provider.authMode)}
      providerLine={
        scmProviderCapability(repository.provider, "workflowProvisioning") ? (
          <ProviderLine
            {...providerDialog}
            summary={providerSummary}
            target={target}
          />
        ) : null
      }
      enableReviewAction={canManage ? enableReviewAction : null}
      providerSetupBeforeWorkflow={providerSetupBeforeWorkflow}
    />
  );
}
