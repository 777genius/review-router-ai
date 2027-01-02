import { scmProviderCapability } from "@reviewrouter/shared/scm";
import { savedProviderIdentity } from "../../features/account-gateway/server";
import { apiKeyProviders } from "@reviewrouter/features-review-providers";
import type { UserCiSecretAuthMode } from "@reviewrouter/features-review-config/workspace-provider-profile";
import { isCodexRotatingOAuthAllowedForRepository } from "@reviewrouter/platform-config";
import { buildProviderSecretSetupGuidance } from "@reviewrouter/features-provider-setup";
import type { ReviewProviderSelection } from "@reviewrouter/features-review-config";
import type {
  ProviderLineSummary,
  ProviderSetupRepositoryContext,
} from "../../features/provider-setup/server";
import type { DashboardWorkspace } from "../../features/source-connections/public";
import type { DashboardWorkspaceData } from "./dashboard-workspace-data";

/** A provider's name with its model, without repeating a model it names. */
export function providerLabelWithModel(profile: {
  readonly label: string;
  readonly model: string;
}): string {
  return profile.label.includes(profile.model)
    ? profile.label
    : `${profile.label} / ${profile.model}`;
}

type DashboardInstallation = DashboardWorkspace["installations"][number];

function findInstallationForRepository(
  workspace: DashboardWorkspace,
  repository: DashboardWorkspaceData["repositories"][number],
): DashboardInstallation | undefined {
  if (!scmProviderCapability(repository.provider, "installationScopedReview"))
    return undefined;

  const owner = repository.fullName.split("/")[0]?.toLowerCase();
  return (
    workspace.installations.find(
      (installation) => installation.accountLogin.toLowerCase() === owner,
    ) ?? workspace.installations[0]
  );
}

/** What the provider dialog of one repository needs from the server. */
export function repositoryProviderContext(input: {
  readonly workspace: DashboardWorkspace;
  readonly repository: DashboardWorkspaceData["repositories"][number];
  readonly summary: ProviderLineSummary;
  readonly allowOrganizationSecrets: boolean;
  readonly canManageCredentials: boolean;
}): ProviderSetupRepositoryContext {
  const { repository, summary } = input;
  const installation = findInstallationForRepository(
    input.workspace,
    repository,
  );
  const organizationLogin =
    installation &&
    input.allowOrganizationSecrets &&
    installation.accountType === "Organization"
      ? installation.accountLogin
      : null;
  const rotatingEnabled =
    scmProviderCapability(repository.provider, "installationScopedReview") &&
    isCodexRotatingOAuthAllowedForRepository(repository.fullName);
  return {
    id: repository.id,
    fullName: repository.fullName,
    visibility: repository.visibility,
    provider: repository.provider,
    canManageCredentials: input.canManageCredentials,
    effective: summary.profile
      ? {
          authMode: summary.profile.authMode,
          credentialKind: summary.profile.credentialKind,
        }
      : null,
    secretGuidance: installation
      ? Object.fromEntries(
          (
            [
              "claude_code_oauth",
              "claude_code_api_key",
              ...apiKeyProviders.map((provider) => provider.directAuthMode),
            ] as UserCiSecretAuthMode[]
          ).map((authMode) => [
            authMode,
            buildProviderSecretSetupGuidance({
              provider: authMode,
              repoFullName: repository.fullName,
              organizationLogin,
            }),
          ]),
        )
      : null,
    organizationLogin,
    organizationSecretPolicy:
      installation && input.allowOrganizationSecrets
        ? installation.organizationSecretPolicy
        : null,
    rotatingEnabled,
  };
}

/** The workspace default provider, named from the workspace's providers. */
export function workspaceProviderSummary(
  data: Pick<
    DashboardWorkspaceData,
    "workspacePolicy" | "providerProfiles" | "reviewConfigStatus"
  >,
): ProviderLineSummary {
  const selection = data.workspacePolicy?.providers?.[0];
  if (!data.workspacePolicy && data.reviewConfigStatus === "resave_required")
    return { source: "unreadable", profile: null };
  return selection
    ? {
        source: "workspace",
        providerMode: data.workspacePolicy?.providerMode ?? "parallel",
        profile: providerProfileSummary(data.providerProfiles, selection),
        profiles: (data.workspacePolicy?.providers ?? []).map((row) =>
          providerProfileSummary(data.providerProfiles, row),
        ),
      }
    : { source: "none", profile: null };
}

/** Where a repository's provider comes from and which one it is. */
export function repositoryProviderSummary(
  data: Pick<
    DashboardWorkspaceData,
    | "workspacePolicy"
    | "providerProfiles"
    | "reviewConfigStatus"
    | "repositoryConfigs"
  >,
  repositoryId: string,
): ProviderLineSummary {
  const config = data.repositoryConfigs.find(
    (item) => item.repositoryId === repositoryId,
  );
  if (config?.status === "resave_required")
    return {
      source: "unreadable",
      profile: null,
      retiredScope:
        !data.workspacePolicy && data.reviewConfigStatus === "resave_required"
          ? "workspace"
          : "repository",
    };
  const own = config?.policy?.providers?.[0];
  if (own)
    return {
      source: "repository",
      providerMode: config?.policy?.providerMode ?? "parallel",
      profile: providerProfileSummary(data.providerProfiles, own),
      profiles: (config?.policy?.providers ?? []).map((row) =>
        providerProfileSummary(data.providerProfiles, row),
      ),
    };
  const inherited = workspaceProviderSummary(data);
  return inherited.source === "workspace"
    ? inherited
    : { source: "none", profile: null };
}

function providerProfileSummary(
  profiles: DashboardWorkspaceData["providerProfiles"],
  selection: ReviewProviderSelection,
): ProviderLineSummary["profile"] {
  const profile = profiles.get(selection.profileId);
  return profile
    ? {
        label: profile.label,
        model: profile.model,
        providerId: savedProviderIdentity({
          authMode: profile.credential.authMode,
          gatewayProfileRef:
            profile.credential.kind === "gateway_binding"
              ? profile.credential.gatewayProfileRef
              : undefined,
        }),
        authMode: profile.credential.authMode,
        credentialKind: profile.credential.kind,
      }
    : null;
}
