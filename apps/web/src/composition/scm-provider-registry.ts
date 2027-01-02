import {
  scmProviderCapabilities,
  type ScmProviderPort,
  type ScmRepositoryRef,
} from "@reviewrouter/shared/scm";
import type { ScmProvider } from "@reviewrouter/shared/scm";
import { repositorySourceUrl } from "../features/repository/application/repository-source-url";
import { providerLabels } from "../features/account-settings/interface/components/provider-labels";

function createPort(provider: ScmProvider): ScmProviderPort {
  const repositoryUrl = (repository: ScmRepositoryRef) =>
    repositorySourceUrl({
      provider,
      fullName: repository.fullName,
      sourceBaseUrl: repository.sourceBaseUrl ?? null,
    });
  return {
    provider,
    label: providerLabels[provider],
    capabilities: scmProviderCapabilities[provider],
    repository: { repositoryUrl },
    installation: { label: providerLabels[provider] },
    review: { supportsManagedReview: true },
    publishing: { noteNoun: provider === "github" ? "comment" : "note" },
    links: { repositoryUrl },
  };
}

const ports: Readonly<Record<ScmProvider, ScmProviderPort>> = {
  github: createPort("github"),
  gitlab: createPort("gitlab"),
};

export function getScmProviderPort(provider: ScmProvider): ScmProviderPort {
  return ports[provider];
}

export function listScmProviderPorts(): readonly ScmProviderPort[] {
  return [ports.github, ports.gitlab];
}
