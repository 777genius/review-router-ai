import { githubProviderPort } from "@reviewrouter/features-github-installations";
import { gitlabProviderPort } from "@reviewrouter/features-gitlab-integration";
import type { ScmProvider, ScmProviderPort } from "@reviewrouter/shared/scm";

const ports: Readonly<Record<ScmProvider, ScmProviderPort>> = {
  github: githubProviderPort,
  gitlab: gitlabProviderPort,
};

export function getScmProviderPort(provider: ScmProvider): ScmProviderPort {
  return ports[provider];
}

export function listScmProviderPorts(): readonly ScmProviderPort[] {
  return [githubProviderPort, gitlabProviderPort];
}
