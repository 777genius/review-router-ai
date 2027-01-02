import {
  scmProviderCapabilities,
  type ScmBlobUrlInput,
  type ScmProviderPort,
  type ScmRepositoryRef,
} from "@reviewrouter/shared/scm";

function gitlabBaseUrl(
  sourceBaseUrl: string | null | undefined,
): string | null {
  const base = (sourceBaseUrl ?? "https://gitlab.com").replace(/\/+$/u, "");
  if (!base || !/^https?:/u.test(base)) return null;
  return base;
}

function gitlabRepositoryUrl(repository: ScmRepositoryRef): string | null {
  const parts = repository.fullName.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  const base = gitlabBaseUrl(repository.sourceBaseUrl);
  if (!base) return null;
  return `${base}/${parts.map(encodeURIComponent).join("/")}`;
}

function gitlabBlobUrl(input: ScmBlobUrlInput): string | null {
  const parts = input.repositoryFullName.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  const base = gitlabBaseUrl(input.sourceBaseUrl);
  if (!base) return null;
  const path = input.filePath
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
  if (!path) return null;
  const suffix = input.line ? `#L${input.line}` : "";
  return `${base}/${parts.map(encodeURIComponent).join("/")}/-/blob/${input.sha}/${path}${suffix}`;
}

export const gitlabProviderPort: ScmProviderPort = {
  provider: "gitlab",
  label: "GitLab",
  capabilities: scmProviderCapabilities.gitlab,
  repository: { repositoryUrl: gitlabRepositoryUrl },
  installation: { label: "GitLab" },
  review: { supportsManagedReview: true },
  publishing: { noteNoun: "note" },
  links: { repositoryUrl: gitlabRepositoryUrl, blobUrl: gitlabBlobUrl },
};
