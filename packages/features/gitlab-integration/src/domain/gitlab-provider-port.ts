import {
  scmProviderCapabilities,
  scmBlobUrl,
  scmRepositoryUrl,
  type ScmProviderPort,
} from "@reviewrouter/shared/scm";

export const gitlabProviderPort: ScmProviderPort = {
  provider: "gitlab",
  label: "GitLab",
  capabilities: scmProviderCapabilities.gitlab,
  repository: {
    repositoryUrl: (repository) => scmRepositoryUrl("gitlab", repository),
  },
  installation: { label: "GitLab" },
  review: { supportsManagedReview: true },
  publishing: { noteNoun: "note" },
  links: {
    repositoryUrl: (repository) => scmRepositoryUrl("gitlab", repository),
    blobUrl: (input) => scmBlobUrl("gitlab", input),
  },
};
