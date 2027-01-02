import type { ScmProvider } from "./index";
import { scmProviderCapabilities, type ScmCapability } from "./provider-port";

/**
 * Provider-discriminant predicates kept in the shared SCM contract so feature
 * code never compares provider literals. The type guards also narrow
 * provider-discriminated unions such as dashboard repository rows.
 */
export function isGithubProvider(provider: ScmProvider): provider is "github";
export function isGithubProvider(provider: string | null | undefined): boolean;
export function isGithubProvider(provider: string | null | undefined): boolean {
  return provider === "github";
}

export function isGitLabProvider(provider: ScmProvider): provider is "gitlab";
export function isGitLabProvider(provider: string | null | undefined): boolean;
export function isGitLabProvider(provider: string | null | undefined): boolean {
  return provider === "gitlab";
}

/** Capability lookup for loosely typed provider values (false when unknown). */
export function scmProviderCapability(
  provider: string | null | undefined,
  capability: ScmCapability,
): boolean {
  if (provider !== "github" && provider !== "gitlab") return false;
  return scmProviderCapabilities[provider][capability];
}

/** Human-readable provider name shared by dashboard surfaces. */
export function scmProviderLabel(provider: ScmProvider): string {
  return provider === "github" ? "GitHub" : "GitLab";
}
