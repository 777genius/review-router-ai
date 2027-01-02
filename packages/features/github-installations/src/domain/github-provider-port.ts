import {
  scmProviderCapabilities,
  scmBlobUrl,
  scmRepositoryUrl,
  type ScmProviderPort,
} from "@reviewrouter/shared/scm";

export const githubProviderPort: ScmProviderPort = {
  provider: "github",
  label: "GitHub",
  capabilities: scmProviderCapabilities.github,
  repository: {
    repositoryUrl: (repository) => scmRepositoryUrl("github", repository),
  },
  installation: { label: "GitHub" },
  review: { supportsManagedReview: true },
  publishing: { noteNoun: "comment" },
  links: {
    repositoryUrl: (repository) => scmRepositoryUrl("github", repository),
    blobUrl: (input) => scmBlobUrl("github", input),
  },
};
