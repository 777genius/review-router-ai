import type { ScmRepositoryRef } from "./provider-port";
import type { ScmProvider } from "./index";

export type ScmBlobLinkInput = {
  readonly repositoryFullName: string;
  readonly sourceBaseUrl?: string | null;
  readonly sha: string;
  readonly filePath: string;
  readonly line?: number;
};

function repositoryParts(fullName: string): string[] {
  return fullName.split("/").filter(Boolean);
}

function validParts(parts: readonly string[]): boolean {
  return parts.every((part) => part !== "" && part !== "." && part !== "..");
}

function gitlabLinkBase(
  sourceBaseUrl: string | null | undefined,
): string | null {
  const base = (sourceBaseUrl ?? "https://gitlab.com").replace(/\/+$/u, "");
  if (!base || !/^https?:\/\//u.test(base)) return null;
  return base;
}

/** Repository page URL for a provider descriptor or link consumer. */
export function scmRepositoryUrl(
  provider: ScmProvider,
  repository: ScmRepositoryRef,
): string | null {
  const parts = repositoryParts(repository.fullName);
  if (!validParts(parts) || parts.length < 2) return null;
  if (provider === "github") {
    if (parts.length !== 2) return null;
    return `https://github.com/${parts.map(encodeURIComponent).join("/")}`;
  }
  const base = gitlabLinkBase(repository.sourceBaseUrl);
  if (!base) return null;
  return `${base}/${parts.map(encodeURIComponent).join("/")}`;
}

/** Blob URL for a finding location; provider-specific path shape lives here. */
export function scmBlobUrl(
  provider: ScmProvider,
  input: ScmBlobLinkInput,
): string | null {
  const parts = repositoryParts(input.repositoryFullName);
  if (!validParts(parts) || parts.length < 2) return null;
  if (provider === "github" && parts.length !== 2) return null;
  const pathParts = input.filePath.split("/").filter(Boolean);
  if (!validParts(pathParts) || pathParts.length === 0) return null;
  const base =
    provider === "github"
      ? "https://github.com"
      : gitlabLinkBase(input.sourceBaseUrl);
  if (!base) return null;
  const repo = parts.map(encodeURIComponent).join("/");
  const path = pathParts.map(encodeURIComponent).join("/");
  const marker = provider === "gitlab" ? "-/blob" : "blob";
  const suffix = input.line ? `#L${input.line}` : "";
  return `${base}/${repo}/${marker}/${input.sha}/${path}${suffix}`;
}
