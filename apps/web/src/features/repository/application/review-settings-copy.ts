export const failOnSeverityOptions = [
  { value: "off", label: "Off", description: "Never fail the check." },
  {
    value: "critical",
    label: "Critical",
    description: "Block only critical findings.",
  },
  { value: "major", label: "Major", description: "Block major and critical." },
] as const;

export const fieldHelp = {
  failOnSeverity:
    "Controls which finding severity makes the GitHub check fail.",
  providerMaxParallel:
    "Maximum number of selected providers ReviewRouter may run at the same time.",
  inlineMinAgreement:
    "Minimum independent AI reviewer votes required for inline PR comments. Findings below this threshold stay in the review summary and can still fail severity checks. Deterministic-only static/AST findings are exempt; static/AST do not add AI reviewer votes when mixed. Requires an updated managed v2 Action release with the #375 fix; older installations may behave differently.",
  updatePrDescription:
    "Adds an AI-generated summary through a supported review runtime while preserving the author's text.",
  reviewLanguage:
    "Natural language for inline comments and the main reviewer summary (free text, e.g. Russian). Leave empty to inherit the workspace default, which is English.",
} as const;
