import {
  scmProviderCapabilities,
  type ScmProviderPort,
  type ScmRepositoryRef,
} from "@reviewrouter/shared/scm";
import { scmProviderLabel, type ScmProvider } from "@reviewrouter/shared/scm";

function repositoryUrl(
  provider: ScmProvider,
  repository: ScmRepositoryRef,
): string | null {
  const parts = repository.fullName
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent);
  if (parts.length < 2) return null;
  if (provider === "github")
    return `https://github.com/${parts.slice(0, 2).join("/")}`;
  const base = (repository.sourceBaseUrl ?? "https://gitlab.com").replace(
    /\/+$/,
    "",
  );
  if (!base || !/^https?:/u.test(base)) return null;
  return `${base}/${parts.join("/")}`;
}

function createPort(provider: ScmProvider): ScmProviderPort {
  const repositoryUrlFor = (repository: ScmRepositoryRef) =>
    repositoryUrl(provider, repository);
  return {
    provider,
    label: scmProviderLabel(provider),
    capabilities: scmProviderCapabilities[provider],
    repository: { repositoryUrl: repositoryUrlFor },
    installation: { label: scmProviderLabel(provider) },
    review: { supportsManagedReview: true },
    publishing: { noteNoun: provider === "github" ? "comment" : "note" },
    links: { repositoryUrl: repositoryUrlFor },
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
