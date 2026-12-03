const f = "apps/web/src/features/repository";
export default {
  source: `${f}/interface/components/repository-policy-editor.tsx`,
  moves: [
    { target: `${f}/application/review-settings-copy.ts`, names: ["failOnSeverityOptions", "fieldHelp"] },
    { target: `${f}/application/review-settings-overrides.ts`, names: ["OverrideField", "overrideCount", "isOverridden", "repositorySettingsSummary", "overrideFieldLabel"] },
    { target: `${f}/application/review-config-action-toast.ts`, names: ["ReviewConfigActionParams", "ReviewConfigActionResult", "ReviewConfigActionToast", "reviewConfigActionToast"] },
    { target: `${f}/interface/hooks/use-review-config-action-toast.tsx`, names: ["useReviewConfigActionToast", "replaceDashboardContextUrl"], directive: "use client" },
    { target: `${f}/interface/components/review-settings-fields.tsx`, names: ["DashboardSelectOption", "DashboardFieldLabel", "DashboardFieldHelp", "reviewLanguageSuggestions", "DashboardReviewLanguageField", "DashboardNumberField", "DashboardSelectField", "DashboardSwitchField", "dashboardInputClassName", "ChevronIcon"], directive: "use client" },
    { target: `${f}/interface/components/review-settings-form.tsx`, names: ["DashboardFormAction", "executionFields", "ReviewSettingsForm", "AddOverrideFieldMenu"], directive: "use client" },
  ],
};
