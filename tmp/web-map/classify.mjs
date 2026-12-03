// Plan v2 §4.2 prefix layout, applied literally; first match wins (most specific first).
const base = (f) => f.split("/").pop().replace(/\.(tsx?|mts)$/, "");
const has = (f, re) => re.test(f);
export const HUBS = new Set([
  "app/dashboard/actions.ts", "app/dashboard/dashboard-copy.ts", "app/dashboard/dashboard-section.ts",
  "src/server/dashboard-mutations.ts", "app/dashboard/dashboard-workspace-page.tsx",
]);
export function classify(f) {
  const b = base(f);
  // platform primitives
  if (["src/server/prisma.ts","src/server/token-crypto.ts","src/server/bounded-request-body.ts","src/server/safe-dashboard-link.ts","src/private-query-scope.ts","app/query-provider.tsx"].includes(f)) return "platform:" + b;
  // route-only next files that stay in app (composition root)
  if (/^app\/(layout|page|loading|manifest|robots|sitemap|opengraph-image)\.tsx?$/.test(f)) return "app-root";
  if (f === "instrumentation.ts" || f === "next.config.ts") return "app-root";
  if (f.startsWith("app/vendor/")) return "vendor";
  // hubs (classified for pre-cut graph)
  if (f === "app/dashboard/actions.ts") return "HUB:actions";
  if (f === "app/dashboard/dashboard-copy.ts") return "HUB:dashboard-copy";
  if (f === "src/server/dashboard-mutations.ts") return "auth"; // authz core per plan
  // 11 account-metadata
  if (/^account-(metadata|usage)/.test(b) || f.startsWith("src/server/account-metadata/")) return "account-metadata";
  // 12 hosted pool
  if (/^hosted-pool/.test(b) || b === "hosted-session-encryption-mark" || b === "prisma-hosted-pool-mutations" || f.startsWith("app/dashboard/hosted-pool-preview/")) return "hosted-account-pool";
  // 3 provider-catalog
  if (["provider-identity","provider-auth-logo","account-model-catalog-freshness","connection-capabilities","native-api-profiles","subscription-profiles","review-reasoning-capabilities"].includes(b) || /^provider-logo/.test(b) || /^provider-model-catalog/.test(b) || f === "app/api/provider-model-catalog/route.ts") return "provider-catalog";
  // 2 dashboard-navigation
  if (["dashboard-section","dashboard-workspace-tabs","dashboard-workspace-navigation","dashboard-section-tabs"].includes(b)) return "dashboard-navigation";
  // 16 dashboard-shell
  if (["dashboard-shell","dashboard-workspace-page","dashboard-collapsible-shell"].includes(b) || f.startsWith("src/shell/")) return "dashboard-shell";
  // 8 codex-oauth-rotating (before gitlab-*)
  if (/^codex-rotating/.test(b) || f.startsWith("app/api/codex-rotating/") || b === "install-codex-redirect" || b === "gitlab-codex-seed-command" || f.startsWith("app/api/dashboard/codex-rotating/") || f.startsWith("app/install/")) return "codex-oauth-rotating";
  // 7 workflow-provisioning
  if (/^workflow-/.test(b) || f.startsWith("src/server/workflow-provisioning/") || b === "setup-pull-request-status" || /^codex-runtime-migration/.test(b) || b === "codex-seed-script-url" || f.startsWith("app/api/codex-rotating/runtime-migration")) return "workflow-provisioning";
  // 4 auth
  if (f.startsWith("src/auth/") || f.startsWith("app/auth/") || f.startsWith("app/api/auth/") || ["dashboard-principal","dashboard-session-identity","dashboard-access-policy"].includes(b)) return "auth";
  // 6 dashboard-mutations
  if (["dashboard-mutation-errors","dashboard-rate-limits","dashboard-error-codes","action-toast","form-submit-button","reread-queries"].includes(b) || /^dashboard-action-form/.test(b)) return "dashboard-mutations";
  // 15 review-* / memory / context-tools
  if (["repository-skills-dialog","repository-skill-settings","repository-skills-readiness"].includes(b) || /^(review-skills|skill-)/.test(b) || f.startsWith("src/features/review-skills/")) return "review-skills";
  if (/^review-history/.test(b) || f.startsWith("src/features/review-history/") || f.startsWith("app/api/dashboard/review-history/")) return "review-history";
  if (/^review-statistics/.test(b) || f.startsWith("src/features/review-statistics/") || f.startsWith("app/api/dashboard/review-statistics/")) return "review-statistics";
  if (/^(memory|dashboard-memory)/.test(b) || f.startsWith("src/features/memory/") || f.startsWith("app/api/dashboard/memory/") || f.startsWith("app/dashboard/memory-preview/")) return "memory";
  if (/^(context-tools|mcp-catalog|context-connection)/.test(b) || f.startsWith("src/features/context-tools/") || f.startsWith("app/dashboard/context-tools/") || f.startsWith("app/api/dashboard/context-tools/") || f.startsWith("app/dashboard/(workspace)/context-tools/")) return "context-tools";
  // 14 provider-usage
  if (/^provider-usage/.test(b) || f.startsWith("app/api/dashboard/provider-usage/") || f.startsWith("app/api/operator/provider-usage/") || f.startsWith("app/operator/provider-usage/")) return "provider-usage";
  // 13 provider-setup
  if (f.startsWith("app/dashboard/provider-setup/") || f.startsWith("src/features/provider-setup/") || f.startsWith("app/dashboard/provider-setup-preview/") || b === "provider-setup-actions" || /^provider-.*-api$/.test(b) || /^dashboard-provider-/.test(b) || ["saved-provider-profiles","provider-list-view","provider-setup-view","provider-api-keys","provider-api-key-github-gateway"].includes(b) || /^app\/api\/dashboard\/provider-(keys|list|secret-setup|setup)\//.test(f)) return "provider-setup";
  // 10 account-gateway (src/features/account-gateway rest)
  if (/^(account-|accounts-|personal-|gateway-|native-|legacy-oauth-|openrouter)/.test(b) || ["workspace-personal-accounts","workspace-accounts-panel","credential-import-fields","dashboard-gateway-accounts"].includes(b) || f.startsWith("src/features/account-gateway/") || f.startsWith("app/api/dashboard/accounts/")) return "account-gateway";
  // 5 source-connections
  if (f.startsWith("app/connections/") || f.startsWith("app/disconnect/") || /^(github-|gitlab-)/.test(b) || ["connected-installations","dashboard-app-install-request","connect-source-dialog","github-app-installation-octokit"].includes(b) || f.startsWith("app/api/connections/") || f.startsWith("app/api/dashboard/gitlab/")) return "source-connections";
  // 9 repository
  if ((/^(repository-|dashboard-repository-)/.test(b)) || f.startsWith("app/review-banner/") || f.startsWith("app/setup/") || f.startsWith("src/features/repository-scan/") || f.startsWith("src/features/repository-setup/") || ["dashboard-org-ruleset-card","review-policy-form-contract"].includes(b) || f.startsWith("app/api/dashboard/repositories/")) return "repository";
  // 1 site-chrome
  if (["primary-nav","header-profile-menu","theme-toggle","logo-mark","navigation-feedback","loading-link-button","seo","public-urls","public-review-response"].includes(b)) return "site-chrome";
  // 17 marketing
  if (/^home-/.test(b) || /^app\/(compare|pricing|security|fair-use|refund-policy|privacy|terms|status|support|getting-started|providers)\//.test(f)) return "marketing";
  return "UNASSIGNED";
}
