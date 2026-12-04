import {
  providerListDenialText,
  type ProviderListRow,
  type ProviderListUsage,
} from "./provider-list-model";
import { sourceTitle } from "./provider-credential-source";
import { dashboardErrorText } from "../../dashboard-mutations/public";
import type { ProviderProfileActionResult } from "./provider-setup-action-results";

/** What happens to a removed provider's credential: nothing. */
export function credentialKeptText(row: ProviderListRow): string {
  switch (row.credentialKind) {
    case "gateway_binding":
      return "The account stays in Connections.";
    case "managed_api_key":
      return "The saved key stays for any other provider that uses it.";
    case "user_ci_secret":
      return "GitHub secrets in repositories stay as they are.";
    case "repository_rotating":
      return "The Codex connection of the repository stays as it is.";
    case "hosted_pool":
      return "The hosted Codex pool stays in Connections.";
  }
}

/** Where the credential comes from, naming the account or repository. */
export function providerSourceText(
  row: Pick<
    ProviderListRow,
    "credentialKind" | "authMode" | "account" | "rotatingRepositoryName"
  >,
): string {
  if (row.account)
    return row.account.personal
      ? "Personal account shared with this workspace"
      : row.account.name
        ? `Connected account: ${row.account.name}`
        : sourceTitle(row.credentialKind, row.authMode);
  if (
    row.credentialKind === "repository_rotating" &&
    row.rotatingRepositoryName
  )
    return `Codex subscription for ${row.rotatingRepositoryName}`;
  return sourceTitle(row.credentialKind, row.authMode);
}

export function editImpactText(usage: ProviderListUsage): string {
  const count = usage.repositories.length;
  const repositories = `${count} ${count === 1 ? "repository" : "repositories"} that chose it`;
  if (usage.workspaceDefault && count > 0)
    return `A model change applies at once to the workspace default and ${repositories}.`;
  if (usage.workspaceDefault)
    return "A model change applies at once to the workspace default and every repository that follows it.";
  if (count > 0) return `A model change applies at once to ${repositories}.`;
  return "Nothing uses this provider yet.";
}

/** A refusal of a list write, naming what blocks it when the server did. */
export function profileActionErrorText(
  result: Extract<ProviderProfileActionResult, { status: "error" }>,
): string {
  if (result.reason) return providerListDenialText(result.reason);
  const blocking = result.blocking;
  if (blocking && result.error === "provider_profile_in_use")
    return `This provider is still ${
      [
        ...(blocking.workspaceDefault ? ["the workspace default"] : []),
        ...(blocking.repositories.length
          ? [`used by ${repositoryNames(blocking.repositories)}`]
          : []),
      ].join(" and ") || "in use"
    }. Choose another provider there first.`;
  if (blocking && result.error === "provider_profile_model_incompatible")
    return `The new model does not support the review depth or fast mode used by ${
      [
        ...(blocking.workspaceDefault ? ["the workspace default"] : []),
        ...(blocking.repositories.length
          ? [repositoryNames(blocking.repositories)]
          : []),
      ].join(" and ") || "some repositories"
    }. Change their settings first, or keep the current model.`;
  return dashboardErrorText(result.error);
}

/** Up to five repository names, then how many more. */
function repositoryNames(repositories: readonly string[]): string {
  const names = repositories.slice(0, 5);
  const more = repositories.length - names.length;
  return `${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}
