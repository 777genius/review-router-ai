import js from "@eslint/js";
import { configs as syntaxConfigs } from "stack-toolchain/eslint-syntax";

// Web source files have at most `webMaxLines` lines. Files that were already
// longer keep their size as a ceiling: lower it in the PR that shrinks the
// file, and raise it only with a reason in the PR description.
// See ai-docs/architecture/83-file-size-governance.md.
const webMaxLines = 600;
const webMaxLinesCeilings = {
  "apps/web/src/features/account-gateway/interface/components/account-gateway-account-controls.tsx": 2913,
  "apps/web/src/features/account-gateway/features/lifecycle/interface/components/account-lifecycle-controls.tsx": 777,
  "apps/web/src/features/codex-oauth-rotating/adapters/actions/setup-pull-request-merge-actions.ts": 1081,
  "apps/web/src/composition/dashboard-workspace/dashboard-workspace-page.tsx": 3195,
  "apps/web/src/features/account-gateway/features/personal/interface/components/personal-account-controls.tsx": 1871,
  "apps/web/src/features/provider-setup/adapters/actions/provider-setup-actions.ts": 1020,
  "apps/web/src/features/provider-setup/interface/components/gateway-reviewer-roster.tsx": 898,
  "apps/web/src/features/provider-setup/interface/components/provider-credential-delivery.tsx": 1374,
  "apps/web/src/features/provider-setup/interface/components/provider-list.tsx": 841,
  "apps/web/src/features/provider-setup/interface/components/provider-setup-dialog.tsx": 2609,
  "apps/web/src/features/provider-usage/interface/components/provider-usage-tables.tsx": 629,
  "apps/web/src/features/provider-usage/interface/components/provider-usage-view.tsx": 741,
  "apps/web/src/features/repository/interface/components/repository-live-search.tsx": 671,
  "apps/web/src/features/repository/interface/components/repository-policy-editor.tsx": 1145,
  "apps/web/src/features/repository/interface/components/repository-setup-progress-panel.tsx": 946,
  "apps/web/src/features/review-skills/interface/components/repository-skills-dialog.tsx": 742,
  "apps/web/src/features/review-skills/interface/components/review-skills-library.tsx": 816,
  "apps/web/src/features/review-skills/interface/components/skill-catalog-dialog.tsx": 779,
  "apps/web/src/features/account-gateway/features/personal/interface/components/workspace-personal-accounts.tsx": 644,
  "apps/web/src/features/repository/interface/components/setup-page.tsx": 678,
  "apps/web/src/features/memory/interface/components/memory-knowledge-screen.tsx": 859,
  "apps/web/src/features/provider-setup/application/provider-setup-model.ts": 631,
  "apps/web/src/features/account-gateway/adapters/server/account-gateway-accounts.ts": 2530,
  "apps/web/src/features/workspace-access/adapters/server/dashboard-mutations.ts": 717,
  "apps/web/src/features/account-gateway/features/personal/adapters/server/personal-account-composition.ts": 791,
  "apps/web/src/features/account-gateway/features/personal/adapters/server/personal-canonical-accounts.ts": 1079,
};

export default [
  {
    ignores: [
      ".codex-tmp/**",
      ".worktrees/**",
      ".pnpm-store/**",
      ".tmp-*",
      "goal-*.js",
      "tmp/**",
      "playwright-report/**",
      "test-results/**",
      "node_modules/**",
      "dist/**",
      "action-dist/**",
      // Generated from the authoritative TS parser; checked by exact bundle parity.
      "deploy/self-hosted/conversation-verifier.mjs",
      "build/**",
      "**/dist/**",
      ".next/**",
      "**/.next/**",
      ".turbo/**",
      "**/.turbo/**",
      "coverage/**",
      "**/coverage/**",
      "pnpm-lock.yaml",
    ],
  },
  js.configs.recommended,
  ...syntaxConfigs.recommended,
  {
    languageOptions: {
      globals: {
        console: "readonly",
        process: "readonly",
        Buffer: "readonly",
        URL: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        document: "readonly",
        window: "readonly",
        HTMLElement: "readonly",
      },
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "no-console": "off",
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  {
    files: ["apps/web/**/*.{ts,tsx,mts,cts,js,mjs,cjs}"],
    ignores: [
      "**/*.test.*",
      "**/*.test-*",
      "**/*.spec.*",
      "**/tests/**",
      "**/test-support/**",
      // Third-party components copied as-is.
      "apps/web/vendor/**",
    ],
    rules: { "max-lines": ["error", { max: webMaxLines }] },
  },
  ...Object.entries(webMaxLinesCeilings).map(([file, max]) => ({
    files: [file],
    rules: { "max-lines": ["error", { max }] },
  })),
];
