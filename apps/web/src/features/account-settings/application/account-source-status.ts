import { scmProviderCapability } from "@reviewrouter/shared/scm";
import type { AccountSourceFacts } from "../../source-connections/public";

export type AccountSourceStatus = {
  readonly tone: "success" | "warning" | "neutral";
  readonly label: "Connected" | "Needs attention" | "Not connected";
};

/** GitHub also has a personal consent that can need renewing or review. */
export type GitHubConsentState =
  | "connected"
  | "reconnect-required"
  | "conflict"
  | "missing"
  | null;

export function describeAccountSourceStatus(
  facts: AccountSourceFacts,
  githubConsent: GitHubConsentState,
): AccountSourceStatus {
  const consent = scmProviderCapability(
    facts.provider,
    "githubInstallationSecrets",
  )
    ? githubConsent
    : null;
  if (
    facts.needingAttention > 0 ||
    (facts.installations > 0 && consent === "missing") ||
    consent === "reconnect-required" ||
    consent === "conflict"
  )
    return { tone: "warning", label: "Needs attention" };
  if (facts.installations > 0 || consent === "connected")
    return { tone: "success", label: "Connected" };
  return { tone: "neutral", label: "Not connected" };
}
