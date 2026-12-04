import type { ProviderAuthMode } from "@reviewrouter/features-review-providers";
import type { ProviderSetupConfirmedEventDetail } from "./repository-setup-optimistic-events";

export function providerSetupConfirmationMatchesAnyExpectedAuthMode(
  detail: ProviderSetupConfirmedEventDetail,
  expectedProviderAuthModes: readonly ProviderAuthMode[],
): boolean {
  if (expectedProviderAuthModes.length === 0) {
    return true;
  }
  return (
    detail.authMode !== undefined &&
    expectedProviderAuthModes.includes(detail.authMode)
  );
}

export function providerSetupConfirmationsComplete(
  confirmedAuthModes: ReadonlySet<ProviderAuthMode>,
  expectedProviderAuthModes: readonly ProviderAuthMode[],
): boolean {
  const uniqueExpected = [...new Set(expectedProviderAuthModes)];
  if (uniqueExpected.length === 0) {
    return true;
  }
  return uniqueExpected.every((authMode) => confirmedAuthModes.has(authMode));
}
