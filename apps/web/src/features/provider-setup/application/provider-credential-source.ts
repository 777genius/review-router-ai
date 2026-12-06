import type { ProviderCredentialKind } from "@reviewrouter/features-review-config/workspace-provider-profile";
import {
  apiKeyProviderForAuthMode,
  getApiKeyProvider,
  type ProviderAuthMode,
} from "@reviewrouter/features-review-providers";

export type CredentialStepKind = "ci_secret" | "managed_key" | "rotating";

/** Whether the provider needs a credential step in the repository, and which. */
export function credentialStepOf(
  provider: Readonly<{ credentialKind: ProviderCredentialKind }>,
): CredentialStepKind | null {
  switch (provider.credentialKind) {
    case "user_ci_secret":
      return "ci_secret";
    case "managed_api_key":
      return "managed_key";
    case "repository_rotating":
      return "rotating";
    case "gateway_binding":
    case "hosted_pool":
      return null;
  }
}

export function credentialStepLabel(step: CredentialStepKind): string {
  switch (step) {
    case "ci_secret":
      return "Add secret";
    case "managed_key":
      return "Install key";
    case "rotating":
      return "Connect Codex";
  }
}

/** Plain name of where a provider's credential comes from. */
export function sourceTitle(
  credentialKind: ProviderCredentialKind,
  authMode: ProviderAuthMode,
): string {
  switch (credentialKind) {
    case "gateway_binding":
      return "Connected account";
    case "managed_api_key":
      return "GitHub Secrets · managed by ReviewRouter";
    case "user_ci_secret": {
      const provider = apiKeyProviderForAuthMode(authMode);
      return provider
        ? `${getApiKeyProvider(provider).label} · GitHub Secrets`
        : "Claude Code · GitHub Secrets";
    }
    case "repository_rotating":
      return "Codex · GitHub Secrets";
    case "hosted_pool":
      return "Hosted Codex pool";
  }
}
