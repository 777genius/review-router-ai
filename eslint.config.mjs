import js from "@eslint/js";
import { configs as syntaxConfigs } from "stack-toolchain/eslint-syntax";

// Web source files have at most `webMaxLines` lines. Files that were already
// longer keep their size as a ceiling: lower it in the PR that shrinks the
// file, and raise it only with a reason in the PR description.
// See ai-docs/architecture/83-file-size-governance.md.
const webMaxLines = 600;
const webMaxLinesCeilings = {};

export default [
  {
    ignores: [
      ".codex-tmp/**",
      ".worktrees/**",
      ".pnpm-store/**",
      ".tmp-*",
      "goal-*.js",
      "tmp/**",
      // Standalone Remotion project with its own toolchain.
      "video/**",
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
  // These wire validators explicitly reject control characters. Keep the frozen
  // sources and their generated protocol copies byte-for-byte stable.
  {
    files: [
      "packages/protocol-review-action-v2/src/generated/review-finding-pair-lease-manifest-v1.ts",
      "packages/protocol-review-action-v2/src/generated/review-gateway-checkout-v2.ts",
      "packages/shared/src/review-finding-pair-lease-manifest-v1.ts",
      "packages/shared/src/review-gateway-checkout-v2.ts",
    ],
    rules: { "no-control-regex": "off" },
  },
  // Google tag commands require the native arguments object in the data layer.
  {
    files: [
      "apps/web/src/features/marketing/interface/analytics/landing-analytics.tsx",
    ],
    rules: { "prefer-rest-params": "off" },
  },
  // Two sign-in modes per deployment behind one composition port. The Identity
  // adapter and the self-hosted native adapter never import each other; only
  // auth-deployment.ts selects between them.
  {
    files: ["apps/web/src/features/auth/application/central-*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["./native-*", "./auth-options", "./auth-env"],
              message:
                "The Identity adapter must not depend on the native adapter; share code through composition.ts or the auth package.",
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      "apps/web/src/features/auth/application/native-*.ts",
      "apps/web/src/features/auth/application/auth-options.ts",
      "apps/web/src/features/auth/application/auth-env.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["./central-*"],
              message:
                "The native adapter must not depend on the Identity adapter; share code through composition.ts or the auth package.",
            },
          ],
        },
      ],
    },
  },
  {
    // GitLab URLs come from a GitLabInstance, so no client can be pinned to
    // gitlab.com while holding another instance's credential.
    files: ["apps/*/src/**/*.{ts,tsx}", "packages/**/src/**/*.ts"],
    ignores: ["**/*.test.{ts,tsx}", "**/tests/**", "**/*fixture*"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...[
          "Literal[value=/gitlab\\.com.api/]",
          "TemplateElement[value.raw=/gitlab\\.com.api/]",
        ].map((selector) => ({
          selector,
          message: "Use the apiUrl of a GitLabInstance.",
        })),
      ],
    },
  },
  ...Object.entries(webMaxLinesCeilings).map(([file, max]) => ({
    files: [file],
    rules: { "max-lines": ["error", { max }] },
  })),
];
