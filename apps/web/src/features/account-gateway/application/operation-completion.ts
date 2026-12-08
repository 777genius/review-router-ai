import {
  accountProviderIdentity,
  type AccountProfileView,
} from "../../provider-catalog/public";

/** How an OAuth operation of this profile is completed in the dashboard. */
export function operationCompletion(
  profile: Pick<AccountProfileView, "id" | "label" | "connection" | "provider">,
) {
  const grok = profile.id === "grok-subscription-responses-oauth-v1";
  const inputKind =
    profile.connection?.completionInputKind ??
    (grok || profile.id === "anthropic-claude-oauth-messages-v1"
      ? "authorization_code"
      : profile.id === "openai-codex-oauth-responses-v1"
        ? "callback_url"
        : "none");
  return {
    providerLabel: profile.label,
    providerId: accountProviderIdentity(profile) ?? (grok ? "grok" : undefined),
    inputKind,
  };
}
