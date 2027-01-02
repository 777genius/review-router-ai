import { scmProviderCapabilities, type ScmCapability } from "./provider-port";
import type { ScmProvider } from "./index";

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
