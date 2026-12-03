const f = "apps/web/src/features/provider-setup";
export default {
  source: `${f}/interface/components/provider-credential-delivery.tsx`,
  moves: [
    { target: `${f}/application/credential-delivery-model.ts`, names: ["OrganizationSecretPolicy", "DeliveryRepository", "ciSecretDetails", "managedKeyName", "secretScopeOptions"] },
    { target: `${f}/application/credential-delivery-errors.ts`, names: ["VerificationFallbackError", "isVerificationFallbackError", "verificationErrorAllowsManual", "verificationErrorText", "managedVerificationErrorText", "confirmErrorText", "managedKeyErrorText", "rotatingCommandCanRetry", "rotatingErrorText"] },
    { target: `${f}/interface/hooks/use-credential-confirmation.ts`, names: ["useCredentialConfirmation"], directive: "use client" },
    { target: `${f}/interface/hooks/use-command-start-deadline.ts`, names: ["useCommandStartDeadline"], directive: "use client" },
    { target: `${f}/interface/components/rotating-provider-delivery.tsx`, names: ["RotatingSetupOperation", "RotatingSetupCommandState", "RotatingProviderDeliveryProps", "RotatingProviderDelivery", "RotatingProviderDeliveryPanel"], directive: "use client" },
  ],
};
