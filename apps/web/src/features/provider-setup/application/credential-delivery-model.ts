import type { ProviderSecretScope } from "@reviewrouter/features-provider-setup";
import {
  apiKeyProviderForAuthMode,
  getApiKeyProvider,
} from "@reviewrouter/features-review-providers";
import type { UserCiSecretAuthMode } from "@reviewrouter/features-review-config/workspace-provider-profile";

export type OrganizationSecretPolicy = {
  readonly planName: string | null;
  readonly privateRepositoriesAvailable: boolean | null;
  readonly status: "available" | "permission_required" | "unknown";
};

export type DeliveryRepository = Readonly<{
  workspaceId: string;
  repositoryId: string;
  repositoryFullName: string;
}>;

export function ciSecretDetails(
  authMode: UserCiSecretAuthMode,
  repositoryFullName: string,
): Readonly<{
  title: string;
  body: string;
  prompt: string;
  footnote: string;
  link: Readonly<{ label: string; url: string }> | null;
}> {
  if (authMode === "claude_code_api_key") {
    return {
      title: "Add your Anthropic API key",
      body: `Reviews use an Anthropic Console API key. Store ANTHROPIC_API_KEY in the GitHub Actions secrets of ${repositoryFullName}.`,
      prompt:
        "Paste only your Anthropic API key when the GitHub CLI command asks for it.",
      footnote:
        "Do not paste a Claude subscription setup-token. The selected mode never falls back to a subscription.",
      link: null,
    };
  }
  const provider = apiKeyProviderForAuthMode(authMode);
  if (provider) {
    const label = getApiKeyProvider(provider).label;
    return {
      title: `Add your ${label} key`,
      body: `Store its API key as a GitHub Actions secret of ${repositoryFullName}.`,
      prompt: "Paste the key when the command asks for it.",
      footnote:
        "The key stays in GitHub Secrets and is not sent to ReviewRouter.",
      link: null,
    };
  }
  return {
    title: "Add your Claude Code token",
    body: `Reviews use your Claude Code subscription. Store its token as a GitHub Actions secret of ${repositoryFullName}.`,
    prompt: "Paste only the printed token when the command asks for it.",
    footnote: "Do not paste an ANTHROPIC_API_KEY or Claude config files.",
    link: null,
  };
}

/** The plain name of a key ReviewRouter saves for a managed provider. */
export function managedKeyName(
  authMode:
    | "mimo_token_plan_api_key"
    | "openrouter_api_key"
    | "claude_code_api_key",
): string {
  return authMode === "mimo_token_plan_api_key"
    ? "MiMo Token Plan"
    : authMode === "claude_code_api_key"
      ? "Anthropic"
      : "OpenRouter";
}

export function secretScopeOptions(input: {
  readonly organizationLogin: string | null;
  readonly organizationSecretPolicy: OrganizationSecretPolicy | null;
  readonly repositoryFullName: string;
  readonly repositoryVisibility: string;
}): readonly {
  readonly scope: ProviderSecretScope;
  readonly title: string;
  readonly body: string;
  readonly disabled: boolean;
}[] {
  const repository = {
    scope: "repository" as const,
    title: "This repository",
    body: `A secret of ${input.repositoryFullName} only. Needs write access.`,
    disabled: false,
  };
  if (!input.organizationLogin) return [repository];
  const disabled =
    input.repositoryVisibility === "private" &&
    input.organizationSecretPolicy?.privateRepositoriesAvailable === false;
  const unavailable = "Not available for private repositories on this plan.";
  return [
    repository,
    {
      scope: "organization_selected_repositories",
      title: "Organization, selected repositories",
      body: disabled
        ? unavailable
        : `One ${input.organizationLogin} secret shared with the repositories you choose on GitHub.`,
      disabled,
    },
    {
      scope: "organization_private_repositories",
      title: "Organization, private repositories",
      body: disabled
        ? unavailable
        : `Shared with every private repository of ${input.organizationLogin}.`,
      disabled,
    },
    {
      scope: "organization_all_repositories",
      title: "Organization, all repositories",
      body: disabled
        ? unavailable
        : `Shared with every repository of ${input.organizationLogin}.`,
      disabled,
    },
  ];
}
