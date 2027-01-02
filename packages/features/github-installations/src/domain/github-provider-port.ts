import {
  scmProviderCapabilities,
  type ScmBlobUrlInput,
  type ScmProviderPort,
  type ScmRepositoryRef,
} from "@reviewrouter/shared/scm";

function githubRepositoryUrl(repository: ScmRepositoryRef): string | null {
  const parts = repository.fullName.split("/").filter(Boolean);
  if (parts.length !== 2) return null;
  return `https://github.com/${parts.map(encodeURIComponent).join("/")}`;
}

function githubBlobUrl(input: ScmBlobUrlInput): string | null {
  const parts = input.repositoryFullName.split("/").filter(Boolean);
  if (parts.length !== 2) return null;
  const path = input.filePath
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
  if (!path) return null;
  const suffix = input.line ? `#L${input.line}` : "";
  return `https://github.com/${parts.map(encodeURIComponent).join("/")}/blob/${input.sha}/${path}${suffix}`;
}

export const githubProviderPort: ScmProviderPort = {
  provider: "github",
  label: "GitHub",
  capabilities: scmProviderCapabilities.github,
  repository: { repositoryUrl: githubRepositoryUrl },
  installation: { label: "GitHub" },
  review: { supportsManagedReview: true },
  publishing: { noteNoun: "comment" },
  links: { repositoryUrl: githubRepositoryUrl, blobUrl: githubBlobUrl },
};
